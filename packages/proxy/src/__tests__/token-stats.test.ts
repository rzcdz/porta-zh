import { Hono } from "hono";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  normalizeModelFamily,
  readConversationTokenStats,
  readTokenUsageSummary,
} from "../token-stats.js";
import { registerTokenRoutes } from "../routes/tokens.js";

// ── Minimal protobuf encoder for synthetic test rows ──

function encodeVarint(val: number): Buffer {
  const bytes: number[] = [];
  let n = BigInt(val);
  while (n >= 0x80n) {
    bytes.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  bytes.push(Number(n));
  return Buffer.from(bytes);
}

function fieldVarint(field: number, val: number): Buffer {
  return Buffer.concat([encodeVarint((field << 3) | 0), encodeVarint(val)]);
}

function fieldBytes(field: number, data: Buffer | string): Buffer {
  const buf = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  return Buffer.concat([
    encodeVarint((field << 3) | 2),
    encodeVarint(buf.length),
    buf,
  ]);
}

function makeDuration(sec: number, nanos = 0): Buffer {
  return Buffer.concat([
    fieldVarint(1, sec),
    ...(nanos > 0 ? [fieldVarint(2, nanos)] : []),
  ]);
}

function makeGenMetadata(opts: {
  uncached?: number;
  output?: number;
  cacheWrite?: number;
  cacheRead?: number;
  thinking?: number;
  reply?: number;
  provider?: number;
  responseId?: string;
  model?: string;
  maxContextTokens?: number;
  createdAtSec?: number;
  ttftSec?: number;
  streamingSec?: number;
  lastStepIndex?: number;
  stepIndices?: number[];
}): Buffer {
  const usage = Buffer.concat([
    ...(opts.uncached ? [fieldVarint(2, opts.uncached)] : []),
    ...(opts.output ? [fieldVarint(3, opts.output)] : []),
    ...(opts.cacheWrite ? [fieldVarint(4, opts.cacheWrite)] : []),
    ...(opts.cacheRead ? [fieldVarint(5, opts.cacheRead)] : []),
    ...(opts.provider ? [fieldVarint(6, opts.provider)] : []),
    ...(opts.thinking ? [fieldVarint(9, opts.thinking)] : []),
    ...(opts.reply ? [fieldVarint(10, opts.reply)] : []),
    ...(opts.responseId ? [fieldBytes(11, opts.responseId)] : []),
  ]);

  const m10 = opts.maxContextTokens
    ? fieldVarint(4, opts.maxContextTokens)
    : Buffer.alloc(0);
  const m9 = Buffer.concat([
    ...(opts.createdAtSec ? [fieldBytes(4, makeDuration(opts.createdAtSec))] : []),
    ...(m10.length > 0 ? [fieldBytes(10, m10)] : []),
  ]);

  const chat = Buffer.concat([
    fieldBytes(4, usage),
    ...(m9.length > 0 ? [fieldBytes(9, m9)] : []),
    ...(opts.ttftSec !== undefined
      ? [fieldBytes(11, makeDuration(Math.floor(opts.ttftSec), Math.round((opts.ttftSec % 1) * 1e9)))]
      : []),
    ...(opts.streamingSec !== undefined
      ? [fieldBytes(12, makeDuration(Math.floor(opts.streamingSec), Math.round((opts.streamingSec % 1) * 1e9)))]
      : []),
    ...(opts.lastStepIndex !== undefined
      ? [fieldBytes(20, Buffer.concat([fieldBytes(1, "last_step_index"), fieldBytes(2, String(opts.lastStepIndex))]))]
      : []),
    ...(opts.model ? [fieldBytes(21, opts.model)] : []),
  ]);

  const stepEntries = (opts.stepIndices ?? []).map((idx) => fieldVarint(2, idx));
  return Buffer.concat([fieldBytes(1, chat), ...stepEntries]);
}

function createConvDb(
  dbPath: string,
  rows: Buffer[],
  steps: Array<{ idx: number; stepType: number; createdAtSec?: number }> = [],
): void {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB)");
    db.exec(
      "CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, metadata BLOB)",
    );
    const insGen = db.prepare("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)");
    rows.forEach((buf, i) => insGen.run(i, buf));
    const insStep = db.prepare(
      "INSERT INTO steps (idx, step_type, metadata) VALUES (?, ?, ?)",
    );
    for (const s of steps) {
      const meta = s.createdAtSec
        ? fieldBytes(1, makeDuration(s.createdAtSec))
        : Buffer.alloc(0);
      insStep.run(s.idx, s.stepType, meta);
    }
  } finally {
    db.close();
  }
}

describe("token-stats", () => {
  let tempDir = "";
  const nowSec = Math.floor(new Date(2026, 11, 19, 14, 0, 0).getTime() / 1000);
  const nowMs = nowSec * 1000;
  const twoDaysAgoSec = Math.floor(
    new Date(2026, 11, 17, 10, 0, 0).getTime() / 1000,
  );
  const earlierMonthSec = Math.floor(
    new Date(2026, 11, 3, 9, 0, 0).getTime() / 1000,
  );
  const lastMonthSec = Math.floor(
    new Date(2026, 10, 20, 9, 0, 0).getTime() / 1000,
  );

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), "porta-tokens-"));

    createConvDb(
      join(tempDir, "conv-alpha.db"),
      [
        makeGenMetadata({
          uncached: 1000,
          cacheRead: 4000,
          cacheWrite: 200,
          output: 300,
          thinking: 100,
          reply: 200,
          provider: 1,
          responseId: "resp-1",
          model: "Gemini 4 Neon (High)",
          maxContextTokens: 840000,
          createdAtSec: nowSec,
          ttftSec: 1.5,
          streamingSec: 1.5,
          lastStepIndex: 1,
        }),
        makeGenMetadata({
          uncached: 2000,
          cacheRead: 8000,
          cacheWrite: 0,
          output: 600,
          thinking: 200,
          reply: 400,
          provider: 1,
          responseId: "resp-2",
          model: "Gemini 4 Neon (Medium)",
          maxContextTokens: 840000,
          createdAtSec: nowSec,
          ttftSec: 2,
          streamingSec: 4,
          lastStepIndex: 4,
        }),
      ],
      [
        { idx: 2, stepType: 23, createdAtSec: nowSec }, // compaction checkpoint
        { idx: 5, stepType: 15, createdAtSec: nowSec },
      ],
    );

    createConvDb(
      join(tempDir, "conv-beta.db"),
      [
        // Duplicate of resp-1 with SMALLER totals — must lose during global dedupe
        makeGenMetadata({
          uncached: 500,
          cacheRead: 0,
          output: 50,
          provider: 1,
          responseId: "resp-1",
          model: "Gemini 4 Neon (High)",
          createdAtSec: nowSec,
        }),
        makeGenMetadata({
          uncached: 3000,
          cacheRead: 1000,
          output: 500,
          thinking: 100,
          reply: 400,
          provider: 1,
          responseId: "resp-week",
          model: "Claude Opus 5.5 (Medium)",
          createdAtSec: twoDaysAgoSec,
          stepIndices: [0],
        }),
        makeGenMetadata({
          uncached: 4000,
          cacheRead: 0,
          output: 200,
          provider: 1,
          responseId: "resp-month",
          model: "Gemini 4 Hydrogen (Low)",
          createdAtSec: earlierMonthSec,
        }),
        makeGenMetadata({
          uncached: 9000,
          cacheRead: 0,
          output: 1000,
          provider: 1,
          responseId: "resp-old",
          model: "Gemini 4 Hydrogen (Low)",
          createdAtSec: lastMonthSec,
        }),
      ],
      [{ idx: 0, stepType: 14, createdAtSec: twoDaysAgoSec }],
    );
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("parses per-conversation stats without double-counting thinking tokens", () => {
    const stats = readConversationTokenStats(
      join(tempDir, "conv-alpha.db"),
      "conv-alpha",
    );
    expect(stats.found).toBe(true);
    expect(stats.contextTokens).toBe(10000); // latest: 2000 + 8000
    expect(stats.maxContextTokens).toBe(840000);
    expect(stats.uncachedIn).toBe(2000);
    expect(stats.cachedIn).toBe(8000);
    expect(stats.compactionCount).toBe(1);
    expect(stats.totals).toEqual({
      requests: 2,
      uncached: 3000,
      cacheRead: 12000,
      cacheWrite: 200,
      output: 900,
      thinking: 300,
      total: 16100, // 3000 + 12000 + 200 + 900 (thinking NOT added again)
    });
    expect(stats.latestRequest).toMatchObject({
      model: "Gemini 4 Neon (Medium)",
      output: 600,
      reply: 400,
      thinking: 200,
      ttftSec: 2,
      streamingSec: 4,
      durationSec: 6,
      tps: 100,
    });
  });

  it("deduplicates across DBs, buckets periods accurately, and groups model families", () => {
    const summary = readTokenUsageSummary([tempDir], nowMs);
    expect(summary.scannedFiles).toBe(2);
    // resp-1 kept fuller version from conv-alpha (5500), plus resp-2 (10600)
    expect(summary.periods.today.requests).toBe(2);
    expect(summary.periods.today.total).toBe(16100);
    // week = today (16100) + resp-week (4500, Dec 17 within Mon Dec 14..Sat Dec 19)
    expect(summary.periods.week.requests).toBe(3);
    expect(summary.periods.week.total).toBe(20600);
    // month = week (20600) + resp-month (4200, Dec 3)
    expect(summary.periods.month.requests).toBe(4);
    expect(summary.periods.month.total).toBe(24800);
    // allTime = month (24800) + resp-old (10000, Nov 20)
    expect(summary.periods.allTime.requests).toBe(5);
    expect(summary.periods.allTime.total).toBe(34800);

    // Model families strip effort tier suffixes
    expect(summary.models.today).toHaveLength(1);
    expect(summary.models.today[0].family).toBe("Gemini 4 Neon");
    expect(summary.models.today[0].variants).toHaveLength(2);
    expect(summary.models.allTime.map((m) => m.family)).toEqual([
      "Gemini 4 Neon",
      "Gemini 4 Hydrogen",
      "Claude Opus 5.5",
    ]);
  });

  it("normalizes model family suffixes cleanly", () => {
    expect(normalizeModelFamily("Gemini 4 Neon (High)")).toBe("Gemini 4 Neon");
    expect(normalizeModelFamily("Claude Opus 5.5 (Medium)")).toBe(
      "Claude Opus 5.5",
    );
    expect(normalizeModelFamily("Orchestrator (Neon)")).toBe(
      "Orchestrator (Neon)",
    );
    expect(normalizeModelFamily("")).toBe("Unknown");
  });

  it("validates cascade IDs and returns found: false for unknown IDs in routes", async () => {
    const app = new Hono();
    registerTokenRoutes(app);

    const bad = await app.request("/api/tokens/conversations/..%2Fsecret");
    expect(bad.status).toBe(400);

    const missing = await app.request(
      "/api/tokens/conversations/00000000-0000-0000-0000-000000000000",
    );
    expect(missing.status).toBe(200);
    const body = (await missing.json()) as { found: boolean };
    expect(body.found).toBe(false);
  });
});
