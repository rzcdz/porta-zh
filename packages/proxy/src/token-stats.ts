/**
 * Native Antigravity conversation SQLite token telemetry & usage aggregator.
 *
 * Reads Antigravity's local `conversations/*.db` files read-only via `node:sqlite`
 * and decodes `gen_metadata` protobuf payloads directly, matching agy-capsule's
 * exact field mapping and deduplication semantics.
 */

import { DatabaseSync } from "node:sqlite";
import { closeSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { conversationDirsForAppDataDirs } from "./metadata.js";

export interface TokenBucket {
  requests: number;
  uncached: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  thinking: number;
  /** uncached + cacheRead + cacheWrite + output (output already includes thinking). */
  total: number;
}

export interface LatestRequestStats {
  model: string;
  output: number | null;
  reply: number | null;
  thinking: number | null;
  ttftSec: number | null;
  streamingSec: number | null;
  durationSec: number | null;
  tps: number | null;
}

export interface ConversationTokenStats {
  cascadeId: string;
  found: boolean;
  contextTokens: number;
  maxContextTokens: number;
  uncachedIn: number;
  cachedIn: number;
  latestRequest: LatestRequestStats | null;
  compactionCount: number;
  totals: TokenBucket;
  activeEpoch: {
    turn0Tokens: number;
    outputTokens: number;
    thinkingTokens: number;
  };
  lastStepEpochMs: number;
}

export interface DailyModelUsage extends TokenBucket {
  name: string;
}

export interface DailyTokenUsage extends TokenBucket {
  date: string;
  models: DailyModelUsage[];
}

export interface ModelFamilyUsage extends TokenBucket {
  family: string;
  variants: Array<TokenBucket & { name: string }>;
}

export interface TokenUsageSummary {
  timezone: string;
  generatedAt: string;
  scannedFiles: number;
  periods: {
    today: TokenBucket;
    week: TokenBucket;
    month: TokenBucket;
    allTime: TokenBucket;
  };
  days: DailyTokenUsage[];
  models: {
    today: ModelFamilyUsage[];
    week: ModelFamilyUsage[];
    month: ModelFamilyUsage[];
    allTime: ModelFamilyUsage[];
  };
}

const KNOWN_APP_DATA_DIRS = [
  "antigravity",
  "antigravity-ide",
  "antigravity-cli",
] as const;

const CASCADE_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;
const SQLITE_MAGIC = Buffer.from("SQLite format 3\0");
const WAL_MAGIC_LE = 0x377f0682;
const WAL_MAGIC_BE = 0x377f0683;
const MIN_USAGE_EPOCH_S = 1577836800; // 2020-01-01T00:00:00Z
const MAX_USAGE_EPOCH_S = 4e9;
const RECENT_WRITE_MS = 60_000;
const CONVERSATION_CACHE_LIMIT = 12;

type PbValue = number | Uint8Array;
type PbMap = Map<number, PbValue[]>;

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

function emptyBucket(): TokenBucket {
  return {
    requests: 0,
    uncached: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    thinking: 0,
    total: 0,
  };
}

function addToBucket(
  bucket: TokenBucket,
  rec: {
    uncached: number;
    cacheRead: number;
    cacheWrite: number;
    output: number;
    thinking: number;
  },
): void {
  bucket.requests += 1;
  bucket.uncached += rec.uncached;
  bucket.cacheRead += rec.cacheRead;
  bucket.cacheWrite += rec.cacheWrite;
  bucket.output += rec.output;
  bucket.thinking += rec.thinking;
  bucket.total += rec.uncached + rec.cacheRead + rec.cacheWrite + rec.output;
}

export function isValidCascadeId(id: string): boolean {
  return CASCADE_ID_RE.test(id);
}

export function resolveConversationDirs(targetApp?: string): string[] {
  if (
    targetApp &&
    (KNOWN_APP_DATA_DIRS as readonly string[]).includes(targetApp)
  ) {
    return conversationDirsForAppDataDirs([targetApp]);
  }
  return conversationDirsForAppDataDirs(KNOWN_APP_DATA_DIRS);
}

export function findConversationDbPath(
  cascadeId: string,
  dirs: string[],
): string | null {
  if (!isValidCascadeId(cascadeId)) return null;
  let bestPath: string | null = null;
  let bestMtime = -1;

  for (const dir of dirs) {
    const candidate = join(dir, `${cascadeId}.db`);
    try {
      const s = statSync(candidate);
      if (!s.isFile()) continue;
      if (s.mtimeMs > bestMtime) {
        bestMtime = s.mtimeMs;
        bestPath = candidate;
      }
    } catch {
      // Missing or inaccessible
    }
  }
  return bestPath;
}

export function emptyConversationTokenStats(
  cascadeId: string,
): ConversationTokenStats {
  return {
    cascadeId,
    found: false,
    contextTokens: 0,
    maxContextTokens: 0,
    uncachedIn: 0,
    cachedIn: 0,
    latestRequest: null,
    compactionCount: 0,
    totals: emptyBucket(),
    activeEpoch: {
      turn0Tokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
    },
    lastStepEpochMs: 0,
  };
}

// ── Minimal Protobuf Wire Decoder ──

function readVarint(buf: Uint8Array, offset: number): [number, number] {
  let val = 0n;
  let shift = 0n;
  let i = offset;
  while (i < buf.length && i - offset < 10) {
    const b = buf[i++];
    if (i - offset === 10 && b > 1) {
      throw new RangeError("Invalid 64-bit protobuf varint");
    }
    val |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) {
      return [Number(val), i];
    }
    shift += 7n;
  }
  throw new RangeError("Truncated protobuf varint");
}

function parsePbMap(buf: Uint8Array): PbMap {
  const fields: PbMap = new Map();
  let i = 0;
  while (i < buf.length) {
    try {
      const [tag, nextI] = readVarint(buf, i);
      i = nextI;
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 0) break;
      let list = fields.get(fn);
      if (!list) {
        list = [];
        fields.set(fn, list);
      }
      if (wt === 0) {
        const [val, nI] = readVarint(buf, i);
        i = nI;
        list.push(val);
      } else if (wt === 2) {
        const [len, nI] = readVarint(buf, i);
        i = nI;
        if (len < 0 || i + len > buf.length) break;
        list.push(buf.subarray(i, i + len));
        i += len;
      } else if (wt === 5) {
        if (i + 4 > buf.length) break;
        list.push(buf.subarray(i, i + 4));
        i += 4;
      } else if (wt === 1) {
        if (i + 8 > buf.length) break;
        list.push(buf.subarray(i, i + 8));
        i += 8;
      } else {
        break;
      }
    } catch {
      break;
    }
  }
  return fields;
}

const EMPTY_BYTES = new Uint8Array(0);

function asBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  return EMPTY_BYTES;
}

function firstInt(map: PbMap, field: number): number {
  const v = map.get(field)?.[0];
  return typeof v === "number" && Number.isSafeInteger(v) ? v : 0;
}

function firstStr(map: PbMap, field: number): string {
  const v = map.get(field)?.[0];
  return v instanceof Uint8Array ? utf8Decoder.decode(v) : "";
}

function parseDurationSec(chat: PbMap, field: number): number | null {
  const raw = chat.get(field)?.[0];
  if (!(raw instanceof Uint8Array)) return null;
  const d = parsePbMap(raw);
  return firstInt(d, 1) + firstInt(d, 2) / 1e9;
}

function isValidEpochSec(value: number): boolean {
  return (
    Number.isSafeInteger(value) &&
    value >= MIN_USAGE_EPOCH_S &&
    value < MAX_USAGE_EPOCH_S
  );
}

// ── WAL-safe SQLite file stamping & read-only open ──

interface FileStamp {
  size: bigint;
  mtimeMs: number;
  key: string;
}

interface SqlitePairStamp {
  key: string;
  hasWal: boolean;
  mtimeMs: number;
}

function fileStamp(path: string): FileStamp | null {
  try {
    const s = statSync(path, { bigint: true });
    if (!s.isFile()) return null;
    return {
      size: s.size,
      mtimeMs: Number(s.mtimeNs / 1_000_000n),
      key: `${s.ino}:${s.size}:${s.mtimeNs}`,
    };
  } catch {
    return null;
  }
}

function readPrefix(path: string, length: number): Buffer | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const buf = Buffer.allocUnsafe(length);
    const bytesRead = readSync(fd, buf, 0, length, 0);
    return bytesRead < length ? null : buf;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close errors
      }
    }
  }
}

function dbHeaderToken(path: string, size: bigint): string {
  if (size < 28n) return "";
  const header = readPrefix(path, 28);
  if (!header || !header.subarray(0, 16).equals(SQLITE_MAGIC)) return "";
  return String(header.readUInt32BE(24));
}

function walHeaderToken(path: string, size: bigint): string {
  if (size < 32n) return "";
  const header = readPrefix(path, 32);
  if (!header) return "";
  const magic = header.readUInt32BE(0);
  if (magic !== WAL_MAGIC_LE && magic !== WAL_MAGIC_BE) return "";
  return header.subarray(12, 24).toString("hex");
}

function shmHeaderToken(path: string): string {
  const header = readPrefix(path, 96);
  return header ? header.toString("hex") : "";
}

function sqlitePairStamp(
  dbPath: string,
  ignoreEmptyWal = false,
): SqlitePairStamp | null {
  const db = fileStamp(dbPath);
  if (!db || db.size === 0n) return null;
  const wal = fileStamp(`${dbPath}-wal`);
  const activeWal = wal && (!ignoreEmptyWal || wal.size > 0n) ? wal : null;
  const dbToken = dbHeaderToken(dbPath, db.size);
  const walKey = activeWal
    ? `${activeWal.key}:${walHeaderToken(`${dbPath}-wal`, activeWal.size)}:${activeWal.size > 0n ? shmHeaderToken(`${dbPath}-shm`) : ""}`
    : "no-wal";
  return {
    key: `${db.key}:${dbToken}|${walKey}`,
    hasWal: Boolean(wal && wal.size > 0n),
    mtimeMs: Math.max(db.mtimeMs, activeWal?.mtimeMs ?? 0),
  };
}

function openReadOnlyDb(dbPath: string, preferImmutable: boolean): DatabaseSync {
  const walSize =
    statSync(`${dbPath}-wal`, { throwIfNoEntry: false })?.size ?? 0;
  const useImmutable = preferImmutable && walSize === 0;
  let location: string | URL = dbPath;
  if (useImmutable) {
    const url = pathToFileURL(dbPath);
    url.searchParams.set("immutable", "1");
    location = url;
  }
  const db = new DatabaseSync(location, { readOnly: true, timeout: 150 });
  if (!useImmutable) {
    db.exec("PRAGMA busy_timeout = 150");
  }
  return db;
}

// ── Row Parsing ──

interface ParsedRequestRow {
  idx: number;
  id: string;
  model: string;
  uncached: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  thinking: number;
  reply: number;
  contextTokens: number;
  maxContextTokens: number;
  lastStepIndex: number;
  hasOutput: boolean;
  ttftSec: number | null;
  streamingSec: number | null;
  durationSec: number | null;
  tps: number | null;
  at: number | null;
  source: string;
}

function extractTimestampSec(bytes: Uint8Array): number {
  const ts = parsePbMap(bytes);
  return firstInt(ts, 1);
}

function parseGenMetadataRow(
  idx: number,
  data: unknown,
  source: string,
  stepMetadata: (stepIndex: number) => unknown,
): ParsedRequestRow | null {
  const raw = asBytes(data);
  if (raw.length === 0) return null;
  const top = parsePbMap(raw);
  const chatRaw = top.get(1)?.[0];
  if (!(chatRaw instanceof Uint8Array)) return null;
  const chat = parsePbMap(chatRaw);

  const stepIndices: number[] = [];
  for (const entry of top.get(2) ?? []) {
    if (typeof entry === "number") {
      stepIndices.push(entry);
    } else if (entry instanceof Uint8Array) {
      let offset = 0;
      while (offset < entry.length) {
        try {
          const [stepIdx, next] = readVarint(entry, offset);
          stepIndices.push(stepIdx);
          offset = next;
        } catch {
          break;
        }
      }
    }
  }

  const usage = parsePbMap(asBytes(chat.get(4)?.[0]));
  const uncached = firstInt(usage, 2);
  const output = firstInt(usage, 3);
  const cacheWrite = firstInt(usage, 4);
  const cacheRead = firstInt(usage, 5);
  const apiProvider = firstInt(usage, 6);
  const messageId = firstStr(usage, 7);
  const thinking = firstInt(usage, 9);
  const reply = firstInt(usage, 10);
  const responseId = firstStr(usage, 11);

  const id = responseId
    ? `r${apiProvider}:${responseId}`
    : messageId
      ? `m${apiProvider}:${messageId}`
      : "";
  const model =
    firstStr(chat, 21).trim().slice(0, 80) ||
    firstStr(chat, 19).trim().slice(0, 80);

  const m9 = parsePbMap(asBytes(chat.get(9)?.[0]));
  const m10 = parsePbMap(asBytes(m9.get(10)?.[0]));
  const maxContextTokens = firstInt(m10, 4);

  const ttftSec = parseDurationSec(chat, 11);
  const streamingSec = parseDurationSec(chat, 12);
  const durationSec =
    ttftSec !== null && streamingSec !== null ? ttftSec + streamingSec : null;
  const hasOutput =
    chat.has(4) && (usage.has(3) || (ttftSec !== null && streamingSec !== null));
  const tps =
    hasOutput && output > 0 && durationSec !== null && durationSec > 0
      ? output / durationSec
      : null;

  let lastStepIndex = -1;
  for (const kvRaw of chat.get(20) ?? []) {
    if (!(kvRaw instanceof Uint8Array)) continue;
    const kv = parsePbMap(kvRaw);
    if (firstStr(kv, 1) === "last_step_index") {
      const n = Number(firstStr(kv, 2));
      if (Number.isFinite(n)) lastStepIndex = n;
      break;
    }
  }

  let startedAtSec = extractTimestampSec(asBytes(m9.get(4)?.[0]));
  if (!isValidEpochSec(startedAtSec)) {
    startedAtSec = 0;
    for (const stepIdx of stepIndices) {
      const meta = asBytes(stepMetadata(stepIdx));
      if (meta.length === 0) continue;
      const sm = parsePbMap(meta);
      const candidate = extractTimestampSec(asBytes(sm.get(1)?.[0]));
      if (isValidEpochSec(candidate)) {
        startedAtSec = candidate;
        break;
      }
    }
  }

  return {
    idx,
    id,
    model,
    uncached,
    cacheRead,
    cacheWrite,
    output,
    thinking,
    reply,
    contextTokens: uncached + cacheRead,
    maxContextTokens,
    lastStepIndex,
    hasOutput,
    ttftSec,
    streamingSec,
    durationSec,
    tps,
    at: isValidEpochSec(startedAtSec) ? startedAtSec * 1000 : null,
    source,
  };
}

function tokenSum(r: ParsedRequestRow): number {
  return r.uncached + r.cacheRead + r.cacheWrite + r.output;
}

function preferRequest(
  candidate: ParsedRequestRow,
  known: ParsedRequestRow,
): boolean {
  const diff = tokenSum(candidate) - tokenSum(known);
  if (diff !== 0) return diff > 0;
  const cDated = candidate.at !== null;
  const kDated = known.at !== null;
  if (cDated !== kDated) return cDated;
  if (cDated && kDated && candidate.at !== known.at) {
    return (candidate.at as number) < (known.at as number);
  }
  if (Boolean(candidate.model) !== Boolean(known.model)) {
    return Boolean(candidate.model);
  }
  if (candidate.model !== known.model) return candidate.model < known.model;
  return candidate.source !== known.source
    ? candidate.source < known.source
    : false;
}

function dedupeRequests(rows: ParsedRequestRow[]): ParsedRequestRow[] {
  const byId = new Map<string, ParsedRequestRow>();
  const result: ParsedRequestRow[] = [];

  for (const row of rows) {
    if (tokenSum(row) === 0) continue;
    if (!row.id) {
      result.push(row);
      continue;
    }
    const existing = byId.get(row.id);
    if (!existing || preferRequest(row, existing)) {
      byId.set(row.id, row);
    }
  }

  for (const row of byId.values()) {
    result.push(row);
  }
  return result;
}

// ── Per-Conversation Token Telemetry ──

const conversationCache = new Map<
  string,
  { key: string; stats: ConversationTokenStats }
>();

function rememberConversation(
  dbPath: string,
  key: string,
  stats: ConversationTokenStats,
): void {
  conversationCache.delete(dbPath);
  conversationCache.set(dbPath, { key, stats });
  if (conversationCache.size > CONVERSATION_CACHE_LIMIT) {
    const oldest = conversationCache.keys().next().value;
    if (oldest !== undefined) conversationCache.delete(oldest);
  }
}

export function readConversationTokenStats(
  dbPath: string,
  cascadeId: string,
): ConversationTokenStats {
  const before = sqlitePairStamp(dbPath);
  if (!before) return emptyConversationTokenStats(cascadeId);

  const cached = conversationCache.get(dbPath);
  if (cached && cached.key === before.key) {
    return cached.stats;
  }

  const preferImmutable =
    !before.hasWal && Date.now() - before.mtimeMs >= RECENT_WRITE_MS;
  const db = openReadOnlyDb(dbPath, preferImmutable);
  let rawRows: Array<{ idx: number; data: unknown }> = [];
  let cpRows: Array<{ idx: number }> = [];
  let lastStepEpochMs = 0;

  try {
    const hasGen = Boolean(
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='gen_metadata'",
        )
        .get(),
    );
    const hasSteps = Boolean(
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='steps'",
        )
        .get(),
    );

    if (hasGen) {
      rawRows = db
        .prepare("SELECT idx, data FROM gen_metadata ORDER BY idx ASC")
        .all() as Array<{ idx: number; data: unknown }>;
    }
    if (hasSteps) {
      cpRows = db
        .prepare("SELECT idx FROM steps WHERE step_type = 23 ORDER BY idx DESC")
        .all() as Array<{ idx: number }>;
      const stepRow = db
        .prepare("SELECT metadata FROM steps ORDER BY idx DESC LIMIT 1")
        .get() as { metadata?: unknown } | undefined;
      if (stepRow?.metadata) {
        const sm = parsePbMap(asBytes(stepRow.metadata));
        const sec = extractTimestampSec(asBytes(sm.get(1)?.[0]));
        if (sec > 0) lastStepEpochMs = sec * 1000;
      }
    }
  } finally {
    db.close();
  }

  if (!lastStepEpochMs) {
    lastStepEpochMs = before.mtimeMs;
  }

  const noopStep = () => undefined;
  const allParsed: ParsedRequestRow[] = [];
  const contextTurns: ParsedRequestRow[] = [];
  let maxContextTokens = 0;
  let latestRow: ParsedRequestRow | null = null;

  for (const row of rawRows) {
    const parsed = parseGenMetadataRow(row.idx, row.data, dbPath, noopStep);
    if (!parsed) continue;
    allParsed.push(parsed);
    if (parsed.maxContextTokens > 0) {
      maxContextTokens = parsed.maxContextTokens;
    }
    if (parsed.contextTokens > 0) {
      contextTurns.push(parsed);
    }
    if (
      parsed.hasOutput ||
      parsed.output > 0 ||
      parsed.uncached > 0 ||
      parsed.cacheRead > 0
    ) {
      latestRow = parsed;
    }
  }

  // Active compaction epoch breakdown (matching agy-capsule semantics)
  let epochStart = 0;
  const compactionIndices = new Set<number>();
  if (contextTurns.length > 0) {
    let foundLatestCp = false;
    for (const cp of cpRows) {
      const postIdx = contextTurns.findIndex((t) => t.lastStepIndex >= cp.idx);
      if (postIdx >= 0) {
        compactionIndices.add(postIdx);
        if (!foundLatestCp) {
          epochStart = postIdx;
          foundLatestCp = true;
        }
      }
    }
    for (let i = epochStart + 1; i < contextTurns.length; i++) {
      if (
        contextTurns[i].contextTokens <
        contextTurns[i - 1].contextTokens * 0.7
      ) {
        compactionIndices.add(i);
        epochStart = i;
      }
    }
  }
  const compactionCount = Math.max(cpRows.length, compactionIndices.size);

  const latestCtx = contextTurns[contextTurns.length - 1];
  const contextTokens = latestCtx?.contextTokens ?? 0;
  const uncachedIn = latestCtx?.uncached ?? 0;
  const cachedIn = latestCtx?.cacheRead ?? 0;

  let rawOut = 0;
  let rawThink = 0;
  for (let i = epochStart; i < contextTurns.length - 1; i++) {
    rawOut += contextTurns[i].reply;
    rawThink += contextTurns[i].thinking;
  }
  const turn0Tokens = Math.min(
    contextTurns[epochStart]?.contextTokens ?? 0,
    contextTokens,
  );
  const availGen = Math.max(0, contextTokens - turn0Tokens);
  const genSum = rawOut + rawThink;
  const genScale = genSum > availGen && genSum > 0 ? availGen / genSum : 1;

  const totals = emptyBucket();
  for (const req of dedupeRequests(allParsed)) {
    addToBucket(totals, req);
  }

  const latestRequest: LatestRequestStats | null = latestRow
    ? (() => {
        const splitMatches =
          latestRow.output === latestRow.reply + latestRow.thinking;
        return {
          model: latestRow.model,
          output: latestRow.hasOutput ? latestRow.output : null,
          reply: latestRow.hasOutput && splitMatches ? latestRow.reply : null,
          thinking:
            latestRow.hasOutput && splitMatches ? latestRow.thinking : null,
          ttftSec: latestRow.ttftSec,
          streamingSec: latestRow.streamingSec,
          durationSec: latestRow.durationSec,
          tps: latestRow.tps,
        };
      })()
    : null;

  const stats: ConversationTokenStats = {
    cascadeId,
    found: true,
    contextTokens,
    maxContextTokens,
    uncachedIn,
    cachedIn,
    latestRequest,
    compactionCount,
    totals,
    activeEpoch: {
      turn0Tokens,
      outputTokens: Math.round(rawOut * genScale),
      thinkingTokens: Math.round(rawThink * genScale),
    },
    lastStepEpochMs: contextTokens > 0 ? lastStepEpochMs : 0,
  };

  const after = sqlitePairStamp(dbPath);
  if (after && after.key === before.key) {
    rememberConversation(dbPath, before.key, stats);
  }
  return stats;
}

// ── Global Incremental Usage Aggregator ──

const usageFileCache = new Map<
  string,
  { key: string; requests: ParsedRequestRow[] }
>();

function readUsageRowsFromDb(
  dbPath: string,
  preferImmutable: boolean,
): ParsedRequestRow[] {
  const db = openReadOnlyDb(dbPath, preferImmutable);
  try {
    const hasGen = Boolean(
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='gen_metadata'",
        )
        .get(),
    );
    if (!hasGen) return [];

    const hasSteps = Boolean(
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='steps'",
        )
        .get(),
    );
    let stepStmt: ReturnType<DatabaseSync["prepare"]> | null = null;
    const stepMetadata = hasSteps
      ? (stepIdx: number) => {
          stepStmt ??= db.prepare("SELECT metadata FROM steps WHERE idx = ?");
          const row = stepStmt.get(stepIdx) as { metadata?: unknown } | undefined;
          return row?.metadata;
        }
      : () => undefined;

    const rawRows = db
      .prepare("SELECT idx, data FROM gen_metadata ORDER BY idx ASC")
      .all() as Array<{ idx: number; data: unknown }>;
    const parsed: ParsedRequestRow[] = [];
    for (const row of rawRows) {
      const rec = parseGenMetadataRow(row.idx, row.data, dbPath, stepMetadata);
      if (rec && tokenSum(rec) > 0) {
        parsed.push(rec);
      }
    }
    return parsed;
  } finally {
    db.close();
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatLocalDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function getLocalWeekStartKey(nowMs: number): string {
  const d = new Date(nowMs);
  const day = d.getDay();
  const offsetToMonday = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + offsetToMonday);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function normalizeModelFamily(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "Unknown";
  return (
    trimmed
      .replace(/\s*\((?:Low|Medium|High|XHigh|Fast|Thinking)\)\s*$/i, "")
      .trim() || trimmed
  );
}

function buildModelFamilies(
  variantMap: Map<string, TokenBucket>,
): ModelFamilyUsage[] {
  const families = new Map<
    string,
    { total: TokenBucket; variants: Map<string, TokenBucket> }
  >();

  for (const [name, bucket] of variantMap.entries()) {
    const familyName = normalizeModelFamily(name);
    let entry = families.get(familyName);
    if (!entry) {
      entry = { total: emptyBucket(), variants: new Map() };
      families.set(familyName, entry);
    }
    entry.total.requests += bucket.requests;
    entry.total.uncached += bucket.uncached;
    entry.total.cacheRead += bucket.cacheRead;
    entry.total.cacheWrite += bucket.cacheWrite;
    entry.total.output += bucket.output;
    entry.total.thinking += bucket.thinking;
    entry.total.total += bucket.total;
    entry.variants.set(name || "Unknown", bucket);
  }

  return Array.from(families.entries())
    .map(([family, entry]) => ({
      family,
      ...entry.total,
      variants: Array.from(entry.variants.entries())
        .map(([name, bucket]) => ({ name, ...bucket }))
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => b.total - a.total || a.family.localeCompare(b.family));
}

export function readTokenUsageSummary(
  dirs: string[],
  nowMs = Date.now(),
): TokenUsageSummary {
  const present = new Set<string>();
  const allRows: ParsedRequestRow[] = [];

  for (const dir of dirs) {
    let files: string[] = [];
    try {
      files = readdirSync(dir).sort();
    } catch {
      continue;
    }

    for (const file of files) {
      if (!file.endsWith(".db")) continue;
      const dbPath = join(dir, file);
      const before = sqlitePairStamp(dbPath, true);
      if (!before) continue;
      present.add(dbPath);

      const cached = usageFileCache.get(dbPath);
      if (cached && cached.key === before.key) {
        allRows.push(...cached.requests);
        continue;
      }

      const preferImmutable =
        !before.hasWal && nowMs - before.mtimeMs >= RECENT_WRITE_MS;
      try {
        const requests = readUsageRowsFromDb(dbPath, preferImmutable);
        const after = sqlitePairStamp(dbPath, true);
        if (after && after.key === before.key) {
          usageFileCache.set(dbPath, { key: before.key, requests });
          allRows.push(...requests);
        } else if (cached) {
          allRows.push(...cached.requests);
        }
      } catch {
        if (cached) allRows.push(...cached.requests);
      }
    }
  }

  // Only prune files inside dirs that were actually scanned in this call
  const scannedPrefixes = new Set(dirs.map((d) => d.toLowerCase()));
  for (const cachedPath of usageFileCache.keys()) {
    const dirPart = cachedPath.slice(
      0,
      Math.max(cachedPath.lastIndexOf("\\"), cachedPath.lastIndexOf("/")),
    );
    if (scannedPrefixes.has(dirPart.toLowerCase()) && !present.has(cachedPath)) {
      usageFileCache.delete(cachedPath);
    }
  }

  const deduped = dedupeRequests(allRows);
  const todayKey = formatLocalDay(nowMs);
  const weekStartKey = getLocalWeekStartKey(nowMs);
  const monthPrefix = todayKey.slice(0, 8); // "YYYY-MM-"

  const periods = {
    today: emptyBucket(),
    week: emptyBucket(),
    month: emptyBucket(),
    allTime: emptyBucket(),
  };
  const modelMaps = {
    today: new Map<string, TokenBucket>(),
    week: new Map<string, TokenBucket>(),
    month: new Map<string, TokenBucket>(),
    allTime: new Map<string, TokenBucket>(),
  };
  const dayMap = new Map<
    string,
    { total: TokenBucket; models: Map<string, TokenBucket> }
  >();

  const addModel = (
    map: Map<string, TokenBucket>,
    name: string,
    rec: ParsedRequestRow,
  ) => {
    const key = name || "Unknown";
    let b = map.get(key);
    if (!b) {
      b = emptyBucket();
      map.set(key, b);
    }
    addToBucket(b, rec);
  };

  for (const rec of deduped) {
    addToBucket(periods.allTime, rec);
    addModel(modelMaps.allTime, rec.model, rec);

    if (rec.at === null) continue;
    const date = formatLocalDay(rec.at);

    let day = dayMap.get(date);
    if (!day) {
      day = { total: emptyBucket(), models: new Map() };
      dayMap.set(date, day);
    }
    addToBucket(day.total, rec);
    addModel(day.models, rec.model, rec);

    if (date === todayKey) {
      addToBucket(periods.today, rec);
      addModel(modelMaps.today, rec.model, rec);
    }
    if (date >= weekStartKey && date <= todayKey) {
      addToBucket(periods.week, rec);
      addModel(modelMaps.week, rec.model, rec);
    }
    if (date.startsWith(monthPrefix)) {
      addToBucket(periods.month, rec);
      addModel(modelMaps.month, rec.model, rec);
    }
  }

  const days: DailyTokenUsage[] = Array.from(dayMap.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, day]) => ({
      date,
      ...day.total,
      models: Array.from(day.models.entries())
        .map(([name, bucket]) => ({ name, ...bucket }))
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    }));

  return {
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    generatedAt: new Date(nowMs).toISOString(),
    scannedFiles: present.size,
    periods,
    days,
    models: {
      today: buildModelFamilies(modelMaps.today),
      week: buildModelFamilies(modelMaps.week),
      month: buildModelFamilies(modelMaps.month),
      allTime: buildModelFamilies(modelMaps.allTime),
    },
  };
}
