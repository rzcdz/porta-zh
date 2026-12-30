/**
 * /api/automations routes — manage Antigravity scheduled automations
 * (local `builtin: "schedule"` sidecars and best-effort remote cron triggers).
 */

import { readFile, stat } from "node:fs/promises";
import type { Hono } from "hono";
import type { LSInstance } from "../discovery.js";
import { discovery, extractTargetAppDataDir, rpc } from "../routing.js";
import { handleRPCError } from "../errors.js";
import { computeNextCronRun, parseScheduleArgs } from "../cron.js";
import {
  findConversationDbPath,
  readConversationTokenStats,
  resolveConversationDirs,
} from "../token-stats.js";

export type AutomationKind = "sidecar" | "trigger";

export interface AutomationItem {
  id: string;
  kind: AutomationKind;
  displayName: string;
  description: string;
  enabled: boolean;
  status: string;
  lastError?: string;
  cronExpression: string | null;
  timeZone: string | null;
  isOnce?: boolean;
  reuseConversation?: boolean;
  nextRunAt: string | null;
  lastRunAt?: string | null;
  modelId?: string | null;
  modelLabel?: string | null;
  modelIsDefault?: boolean;
  canDelete: boolean;
  canToggle: boolean;
  isBundled?: boolean;
  pluginPath?: string;
}

interface RawSidecarConfig {
  builtin?: string;
  command?: string;
  args?: string[];
  description?: string;
  displayName?: string;
  disabled?: boolean;
}

interface RawSidecarUserConfig {
  enabled?: boolean;
  projectId?: string;
}

interface RawSidecarStatusInfo {
  sidecarId?: string;
  config?: RawSidecarConfig;
  status?: string;
  lastError?: string;
  startTimeMs?: string | number;
  userConfig?: RawSidecarUserConfig;
  isBundled?: boolean;
  pluginPath?: string;
}

interface RawSidecarEvent {
  timestampMs?: string | number;
  commandInvocationTimestampMs?: string | number;
  error?: string;
  payload?: {
    newConversation?: { conversationId?: string };
    sendMessage?: { recipientId?: string };
  };
}

interface RawModelConfig {
  label?: string;
  modelOrAlias?: { model?: string };
  modelId?: string;
}

interface DeprecatedModelReplacement {
  newModelId?: string;
  oldModelEnum?: string;
  newModelEnum?: string;
}

interface RawModelCatalog {
  clientModelConfigs?: RawModelConfig[];
  deprecatedModelReplacements?: Record<string, DeprecatedModelReplacement>;
}

interface RawRemoteTrigger {
  triggerId?: string;
  state?: string;
  displayName?: string;
  prompt?: string;
  summary?: string;
  deliveryPath?: string;
  lastFiredTime?: string;
  configOverrides?: {
    model?: string;
    executorModel?: string;
    modelTier?: string;
  };
  fields?: Record<string, { values?: string[] }>;
}

interface ResolvedModelInfo {
  modelId: string | null;
  modelLabel: string | null;
  modelIsDefault: boolean;
}

const SCRIPT_EXTENSIONS = new Set([
  ".mjs",
  ".js",
  ".cjs",
  ".ts",
  ".py",
  ".sh",
  ".ps1",
]);

const MAX_SCRIPT_SCAN_BYTES = 262_144;

const AGENTAPI_TIER_LABELS: Record<string, string> = {
  flash_lite: "Flash Lite",
  flash: "Flash",
  pro: "Pro",
  inherit: "Inherit",
};

function orderedInstances(instances: LSInstance[]): LSInstance[] {
  return [
    ...instances.filter((i) => !i.workspaceId),
    ...instances.filter((i) => i.workspaceId),
  ];
}

function normalizeModelEnum(
  raw: string,
  replacements?: Record<string, DeprecatedModelReplacement>,
): string {
  if (!replacements) return raw;
  for (const entry of Object.values(replacements)) {
    if (entry?.oldModelEnum === raw && entry.newModelEnum) {
      return entry.newModelEnum;
    }
  }
  return raw;
}

export function resolveModelDisplay(
  rawModel: string | null | undefined,
  catalog?: RawModelCatalog | null,
  isDefault = false,
): ResolvedModelInfo {
  const trimmed = rawModel?.trim();
  if (!trimmed) {
    return { modelId: null, modelLabel: null, modelIsDefault: false };
  }

  const normalized = normalizeModelEnum(
    trimmed,
    catalog?.deprecatedModelReplacements,
  );
  const lower = normalized.toLowerCase();
  const configs = catalog?.clientModelConfigs ?? [];

  for (const cfg of configs) {
    if (cfg.modelOrAlias?.model === normalized) {
      return {
        modelId: normalized,
        modelLabel: cfg.label ?? cfg.modelId ?? normalized,
        modelIsDefault: isDefault,
      };
    }
  }
  for (const cfg of configs) {
    if (cfg.modelId && cfg.modelId.toLowerCase() === lower) {
      return {
        modelId: cfg.modelOrAlias?.model ?? cfg.modelId,
        modelLabel: cfg.label ?? cfg.modelId,
        modelIsDefault: isDefault,
      };
    }
  }
  for (const cfg of configs) {
    if (cfg.label && cfg.label.toLowerCase() === lower) {
      return {
        modelId: cfg.modelOrAlias?.model ?? cfg.modelId ?? cfg.label,
        modelLabel: cfg.label,
        modelIsDefault: isDefault,
      };
    }
  }

  const tierLabel = AGENTAPI_TIER_LABELS[lower];
  if (tierLabel) {
    return {
      modelId: lower,
      modelLabel: tierLabel,
      modelIsDefault: isDefault,
    };
  }

  return {
    modelId: normalized,
    modelLabel: normalized,
    modelIsDefault: isDefault,
  };
}

function isKnownCatalogModel(
  rawModel: string | null | undefined,
  catalog?: RawModelCatalog | null,
): boolean {
  const trimmed = rawModel?.trim();
  if (!trimmed) return false;
  const configs = catalog?.clientModelConfigs ?? [];
  if (configs.length === 0) return false;
  const normalized = normalizeModelEnum(
    trimmed,
    catalog?.deprecatedModelReplacements,
  );
  const lower = normalized.toLowerCase();
  if (lower in AGENTAPI_TIER_LABELS) return true;
  return configs.some(
    (cfg) =>
      cfg.modelOrAlias?.model === normalized ||
      cfg.modelId?.toLowerCase() === lower ||
      cfg.label?.toLowerCase() === lower,
  );
}

function matchCatalogText(
  text: string,
  catalog?: RawModelCatalog | null,
): string | null {
  const configs = catalog?.clientModelConfigs ?? [];
  if (configs.length === 0) return null;

  const candidates: Array<{ token: string; model: string }> = [];
  for (const cfg of configs) {
    const model = cfg.modelOrAlias?.model ?? cfg.modelId ?? cfg.label;
    if (!model) continue;
    if (cfg.label) candidates.push({ token: cfg.label, model });
    if (cfg.modelId) candidates.push({ token: cfg.modelId, model });
    if (cfg.modelOrAlias?.model) {
      candidates.push({ token: cfg.modelOrAlias.model, model });
    }
  }
  candidates.sort((a, b) => b.token.length - a.token.length);

  const lowerText = text.toLowerCase();
  for (const cand of candidates) {
    if (cand.token.length >= 4 && lowerText.includes(cand.token.toLowerCase())) {
      return cand.model;
    }
  }
  return null;
}

export function extractModelFromScriptContent(
  content: string,
  catalog?: RawModelCatalog | null,
): string | null {
  const flagMatch = /--model(?:=|\s+)['"]?([A-Za-z0-9_.\-/]+)['"]?/.exec(content);
  if (flagMatch?.[1]) {
    const val = flagMatch[1].trim();
    if (val && !val.startsWith("$") && !val.startsWith("{")) {
      return val;
    }
  }

  const enumMatch = /\bMODEL_[A-Z0-9_]{3,}\b/.exec(content);
  if (enumMatch?.[0]) return enumMatch[0];

  const slugNearModel =
    /(?:model|agentapi)[^\n]{0,80}\b((?:gemini|claude)-[a-z0-9][a-z0-9.-]*)\b/i.exec(
      content,
    );
  if (slugNearModel?.[1]) return slugNearModel[1];

  const catalogMatch = matchCatalogText(content, catalog);
  if (catalogMatch) return catalogMatch;

  return null;
}

export function extractModelFromDescription(
  description: string,
  catalog?: RawModelCatalog | null,
): string | null {
  if (!description.trim()) return null;

  const catalogMatch = matchCatalogText(description, catalog);
  if (catalogMatch) return catalogMatch;

  const humanMatch =
    /\b(Gemini\s+[A-Za-z0-9][A-Za-z0-9.\s]*?(?:\((?:XHigh|High|Medium|Low)\))|Gemini\s+[0-9][A-Za-z0-9.\s]{1,24}|Claude\s+[A-Za-z0-9][A-Za-z0-9.\s]{1,24}|GPT-[A-Za-z0-9.-]+|Orchestrator\s*\([^)]+\))/i.exec(
      description,
    );
  if (humanMatch?.[1]) {
    return humanMatch[1].replace(/\s+/g, " ").trim();
  }
  return null;
}

function findScriptPath(commandArgs: string[]): string | null {
  for (const arg of commandArgs) {
    const cleaned = arg.replace(/^["']|["']$/g, "");
    const dotIdx = cleaned.lastIndexOf(".");
    if (dotIdx === -1) continue;
    const ext = cleaned.slice(dotIdx).toLowerCase();
    if (SCRIPT_EXTENSIONS.has(ext)) {
      return cleaned;
    }
  }
  return null;
}

async function scanScriptForModel(
  commandArgs: string[],
  catalog?: RawModelCatalog | null,
): Promise<string | null> {
  const scriptPath = findScriptPath(commandArgs);
  if (!scriptPath) return null;
  try {
    const s = await stat(scriptPath);
    if (!s.isFile() || s.size > MAX_SCRIPT_SCAN_BYTES) return null;
    const content = await readFile(scriptPath, "utf8");
    return extractModelFromScriptContent(content, catalog);
  } catch {
    return null;
  }
}

export function isScheduledTrigger(trigger: RawRemoteTrigger): boolean {
  if (trigger.deliveryPath === "TRIGGER_DELIVERY_PATH_RAP_CRON") return true;
  if (!trigger.fields) return false;
  for (const key of ["cron", "schedule", "cron_expression", "cronExpression"]) {
    const values = trigger.fields[key]?.values;
    if (Array.isArray(values) && values.some((v) => v.trim().length > 0)) {
      return true;
    }
  }
  return false;
}

export function extractTriggerSchedule(trigger: RawRemoteTrigger): string | null {
  if (!trigger.fields) return null;
  for (const key of ["cron", "schedule", "cron_expression", "cronExpression"]) {
    const val = trigger.fields[key]?.values?.find((v) => v.trim().length > 0);
    if (val) return val.trim();
  }
  return null;
}

function parseTimestampMs(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) {
    const num = Number(raw);
    if (Number.isFinite(num)) return num;
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

function extractModelFromSteps(steps: unknown[]): string | null {
  for (const raw of steps) {
    if (!raw || typeof raw !== "object") continue;
    const step = raw as {
      userInput?: {
        userConfig?: {
          plannerConfig?: {
            requestedModel?: { model?: string };
            planModel?: string;
          };
        };
      };
      metadata?: {
        generatorModel?: string;
        modelUsage?: { model?: string };
      };
    };
    const planner = step.userInput?.userConfig?.plannerConfig;
    const candidate =
      planner?.requestedModel?.model ??
      planner?.planModel ??
      step.metadata?.generatorModel ??
      step.metadata?.modelUsage?.model;
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }
  return null;
}

async function fetchLatestSidecarEvent(
  sidecarId: string,
  inst: LSInstance,
): Promise<{ lastRunAt: string | null; conversationId: string | null }> {
  try {
    const data = await rpc.call<{ events?: RawSidecarEvent[] }>(
      "GetSidecarEvents",
      { sidecarId },
      inst,
    );
    const events = [...(data.events ?? [])].sort(
      (a, b) => parseTimestampMs(b.timestampMs) - parseTimestampMs(a.timestampMs),
    );
    const newest = events[0];
    const newestMs = newest ? parseTimestampMs(newest.timestampMs) : 0;
    const lastRunAt = newestMs > 0 ? new Date(newestMs).toISOString() : null;

    let conversationId: string | null = null;
    for (const evt of events) {
      const convId =
        evt.payload?.newConversation?.conversationId?.trim() ||
        evt.payload?.sendMessage?.recipientId?.trim();
      if (convId) {
        conversationId = convId;
        break;
      }
    }

    return { lastRunAt, conversationId };
  } catch {
    return { lastRunAt: null, conversationId: null };
  }
}

async function resolveConversationModel(
  conversationId: string,
  inst: LSInstance,
  targetApp?: string,
): Promise<string | null> {
  try {
    const dirs = resolveConversationDirs(targetApp);
    const dbPath = findConversationDbPath(conversationId, dirs);
    if (dbPath) {
      const stats = readConversationTokenStats(dbPath, conversationId);
      const dbModel = stats.latestRequest?.model?.trim();
      if (dbModel) return dbModel;
    }
  } catch {
    // Fall back to trajectory steps RPC below
  }

  try {
    const data = await rpc.call<{ steps?: unknown[] }>(
      "GetCascadeTrajectorySteps",
      { cascadeId: conversationId, stepOffset: 0 },
      inst,
    );
    return extractModelFromSteps(data.steps ?? []);
  } catch {
    return null;
  }
}

function resolveSidecarEnabled(info: RawSidecarStatusInfo): boolean {
  // Proto3 omits `enabled: false` from JSON — treat presence of userConfig as authoritative.
  return info.userConfig !== undefined
    ? Boolean(info.userConfig.enabled)
    : info.status === "SIDECAR_STATUS_RUNNING" ||
        info.status === "SIDECAR_STATUS_STARTING";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForSidecarState(
  instances: LSInstance[],
  sidecarId: string,
  predicate: (info: RawSidecarStatusInfo | null) => boolean,
  options: { maxAttempts?: number; delayMs?: number } = {},
): Promise<RawSidecarStatusInfo | null> {
  const maxAttempts = options.maxAttempts ?? 10;
  const delayMs = options.delayMs ?? (process.env.VITEST ? 0 : 150);
  const ordered = orderedInstances(instances);
  let lastSeen: RawSidecarStatusInfo | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let found: RawSidecarStatusInfo | null = null;
    for (const inst of ordered) {
      try {
        const res = await rpc.call<{ sidecars?: RawSidecarStatusInfo[] }>(
          "GetSidecars",
          {},
          inst,
        );
        const match = (res.sidecars ?? []).find(
          (s) => s.sidecarId?.trim() === sidecarId,
        );
        if (match) {
          found = match;
          break;
        }
      } catch {
        // Ignore transient poll errors while waiting for LS state convergence
      }
    }

    lastSeen = found;
    if (predicate(found)) {
      return found;
    }

    if (attempt < maxAttempts - 1 && delayMs > 0) {
      await sleep(delayMs);
    }
  }

  return lastSeen;
}

async function callAcrossInstances<T>(
  instances: LSInstance[],
  method: string,
  body: Record<string, unknown>,
): Promise<T> {
  const ordered = orderedInstances(instances);
  let lastErr: unknown;
  for (const inst of ordered) {
    try {
      return await rpc.call<T>(method, body, inst);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error(`Failed to call ${method}`);
}

export function registerAutomationRoutes(app: Hono): void {
  app.get("/api/automations", async (c) => {
    const targetApp = extractTargetAppDataDir(c);
    try {
      const instances = await discovery.getInstances(false, targetApp);
      if (instances.length === 0) {
        return c.json(
          {
            error: targetApp
              ? `No running Language Server found for ${targetApp}.`
              : "No running Language Server found.",
          },
          503,
        );
      }

      const ordered = orderedInstances(instances);

      // Fetch sidecars, model catalog, and remote triggers concurrently.
      const sidecarMap = new Map<
        string,
        { info: RawSidecarStatusInfo; inst: LSInstance }
      >();

      const [catalogSettled, triggersSettled] = await Promise.all([
        (async (): Promise<RawModelCatalog | null> => {
          try {
            return await callAcrossInstances<RawModelCatalog>(
              ordered,
              "GetCascadeModelConfigData",
              {},
            );
          } catch {
            return null;
          }
        })(),
        (async (): Promise<RawRemoteTrigger[]> => {
          try {
            const res = await callAcrossInstances<{ triggers?: RawRemoteTrigger[] }>(
              ordered,
              "ListTriggers",
              { pageSize: 100 },
            );
            return res.triggers ?? [];
          } catch {
            return [];
          }
        })(),
        Promise.allSettled(
          ordered.map(async (inst) => {
            const res = await rpc.call<{ sidecars?: RawSidecarStatusInfo[] }>(
              "GetSidecars",
              {},
              inst,
            );
            for (const info of res.sidecars ?? []) {
              const id = info.sidecarId?.trim();
              if (!id || info.config?.builtin !== "schedule") continue;
              const existing = sidecarMap.get(id);
              const existingHasWs = Boolean(existing?.inst.workspaceId);
              const instHasWs = Boolean(inst.workspaceId);
              const isPreferred =
                !existing ||
                (existingHasWs && !instHasWs) ||
                (existingHasWs === instHasWs &&
                  existing.info.status !== "SIDECAR_STATUS_RUNNING" &&
                  info.status === "SIDECAR_STATUS_RUNNING");
              if (isPreferred) {
                sidecarMap.set(id, { info, inst });
              }
            }
          }),
        ),
      ]);

      const catalog = catalogSettled;
      const now = new Date();

      const sidecarItems = await Promise.all(
        Array.from(sidecarMap.values()).map(
          async ({ info, inst }): Promise<AutomationItem> => {
            const id = info.sidecarId!.trim();
            const config = info.config ?? {};
            const args = Array.isArray(config.args) ? config.args : [];
            const parsed = parseScheduleArgs(args);

            const enabled = resolveSidecarEnabled(info);

            const startTimeMs = parseTimestampMs(info.startTimeMs);
            const nextRun =
              parsed.rawSchedule
                ? computeNextCronRun(parsed.rawSchedule, now, startTimeMs || undefined)
                : { nextRunAt: null, cronExpression: null, timeZone: null };

            const eventInfo = await fetchLatestSidecarEvent(id, inst);

            // 5-tier model resolution:
            // 1. Explicit --model flag in args
            // 2. Latest run conversation (SQLite DB -> trajectory steps)
            // 3. Custom local script static scan
            // 4. Description text match
            // 5. agentapi new-conversation default (flash)
            let resolvedModel: ResolvedModelInfo = {
              modelId: null,
              modelLabel: null,
              modelIsDefault: false,
            };

            if (parsed.explicitModel) {
              resolvedModel = resolveModelDisplay(parsed.explicitModel, catalog);
            } else {
              const convRawModel = eventInfo.conversationId
                ? await resolveConversationModel(
                    eventInfo.conversationId,
                    inst,
                    targetApp,
                  )
                : null;
              const convResolved = convRawModel
                ? resolveModelDisplay(convRawModel, catalog)
                : null;
              const hasCatalog = Boolean(catalog?.clientModelConfigs?.length);
              const isConvModelKnown = Boolean(
                convRawModel &&
                  (!hasCatalog || isKnownCatalogModel(convRawModel, catalog)),
              );

              if (convResolved?.modelLabel && isConvModelKnown) {
                resolvedModel = convResolved;
              } else {
                const scriptRawModel = !parsed.isAgentApiNewConversation
                  ? await scanScriptForModel(parsed.commandArgs, catalog)
                  : null;
                if (scriptRawModel) {
                  resolvedModel = resolveModelDisplay(scriptRawModel, catalog);
                } else {
                  const descRawModel = config.description
                    ? extractModelFromDescription(config.description, catalog)
                    : null;
                  if (descRawModel) {
                    resolvedModel = resolveModelDisplay(descRawModel, catalog);
                  } else if (convResolved?.modelLabel) {
                    resolvedModel = convResolved;
                  } else if (parsed.isAgentApiNewConversation) {
                    resolvedModel = resolveModelDisplay("flash", catalog, true);
                  }
                }
              }
            }

            const pluginPath = info.pluginPath?.trim() || undefined;
            const isBundled = Boolean(info.isBundled);

            return {
              id,
              kind: "sidecar",
              displayName: config.displayName?.trim() || id,
              description: config.description?.trim() || "",
              enabled,
              status: info.status ?? (enabled ? "SIDECAR_STATUS_RUNNING" : "SIDECAR_STATUS_STOPPED"),
              ...(info.lastError?.trim() ? { lastError: info.lastError.trim() } : {}),
              cronExpression: parsed.cronExpression ?? nextRun.cronExpression,
              timeZone: parsed.timeZone ?? nextRun.timeZone,
              ...(parsed.isOnce ? { isOnce: true } : {}),
              ...(parsed.reuseConversation ? { reuseConversation: true } : {}),
              nextRunAt: enabled ? nextRun.nextRunAt : null,
              ...(eventInfo.lastRunAt ? { lastRunAt: eventInfo.lastRunAt } : {}),
              modelId: resolvedModel.modelId,
              modelLabel: resolvedModel.modelLabel,
              modelIsDefault: resolvedModel.modelIsDefault,
              canToggle: !pluginPath,
              canDelete: !pluginPath && !isBundled,
              ...(isBundled ? { isBundled: true } : {}),
              ...(pluginPath ? { pluginPath } : {}),
            };
          },
        ),
      );

      const triggerItems: AutomationItem[] = triggersSettled
        .filter((t) => Boolean(t.triggerId?.trim()) && isScheduledTrigger(t))
        .map((trigger) => {
          const id = trigger.triggerId!.trim();
          const enabled = trigger.state === "TRIGGER_STATE_ACTIVE";
          const rawSchedule = extractTriggerSchedule(trigger);
          const nextRun = rawSchedule
            ? computeNextCronRun(rawSchedule, now)
            : { nextRunAt: null, cronExpression: null, timeZone: null };
          const rawModel =
            trigger.configOverrides?.model ||
            trigger.configOverrides?.executorModel ||
            trigger.configOverrides?.modelTier ||
            null;
          const resolvedModel = resolveModelDisplay(rawModel, catalog);

          return {
            id,
            kind: "trigger",
            displayName: trigger.displayName?.trim() || id,
            description: trigger.summary?.trim() || trigger.prompt?.trim() || "",
            enabled,
            status: trigger.state ?? "TRIGGER_STATE_UNSPECIFIED",
            cronExpression: nextRun.cronExpression,
            timeZone: nextRun.timeZone,
            nextRunAt: enabled ? nextRun.nextRunAt : null,
            ...(trigger.lastFiredTime ? { lastRunAt: trigger.lastFiredTime } : {}),
            modelId: resolvedModel.modelId,
            modelLabel: resolvedModel.modelLabel,
            modelIsDefault: resolvedModel.modelIsDefault,
            canToggle: true,
            canDelete: true,
          };
        });

      const automations = [...sidecarItems, ...triggerItems].sort((a, b) => {
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
        if (a.nextRunAt && b.nextRunAt) {
          return a.nextRunAt.localeCompare(b.nextRunAt);
        }
        if (a.nextRunAt) return -1;
        if (b.nextRunAt) return 1;
        return a.displayName.localeCompare(b.displayName, undefined, {
          sensitivity: "base",
        });
      });

      c.header("Cache-Control", "no-store");
      return c.json({ automations });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.post("/api/automations/:id/run", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Automation ID is required." }, 400);
    }
    const targetApp = extractTargetAppDataDir(c);
    try {
      const body = ((await c.req.json().catch(() => ({}))) ?? {}) as {
        kind?: unknown;
      };
      const kind: AutomationKind = body.kind === "trigger" ? "trigger" : "sidecar";

      const instances = await discovery.getInstances(false, targetApp);
      if (instances.length === 0) {
        return c.json(
          {
            error: targetApp
              ? `No running Language Server found for ${targetApp}.`
              : "No running Language Server found.",
          },
          503,
        );
      }

      if (kind === "trigger") {
        await callAcrossInstances(instances, "RunTrigger", { triggerId: id });
      } else {
        await callAcrossInstances(instances, "ManageSidecar", {
          sidecarId: id,
          action: "SIDECAR_ACTION_RUN_NOW",
        });
      }

      return c.json({ ok: true, id, action: "run" });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.post("/api/automations/:id/toggle", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Automation ID is required." }, 400);
    }
    const targetApp = extractTargetAppDataDir(c);
    try {
      const body = ((await c.req.json().catch(() => ({}))) ?? {}) as {
        enabled?: unknown;
        kind?: unknown;
      };
      if (typeof body.enabled !== "boolean") {
        return c.json({ error: "enabled must be a boolean." }, 400);
      }
      const enabled = body.enabled;
      const kind: AutomationKind = body.kind === "trigger" ? "trigger" : "sidecar";

      const instances = await discovery.getInstances(false, targetApp);
      if (instances.length === 0) {
        return c.json(
          {
            error: targetApp
              ? `No running Language Server found for ${targetApp}.`
              : "No running Language Server found.",
          },
          503,
        );
      }

      if (kind === "trigger") {
        await callAcrossInstances(instances, "UpdateTrigger", {
          trigger: {
            triggerId: id,
            state: enabled ? "TRIGGER_STATE_ACTIVE" : "TRIGGER_STATE_PAUSED",
          },
          updateMask: ["state"],
        });
        return c.json({
          ok: true,
          id,
          enabled,
          status: enabled ? "TRIGGER_STATE_ACTIVE" : "TRIGGER_STATE_PAUSED",
        });
      }

      await callAcrossInstances(instances, "ManageSidecar", {
        sidecarId: id,
        action: enabled ? "SIDECAR_ACTION_ENABLE" : "SIDECAR_ACTION_DISABLE",
      });

      const matched = await waitForSidecarState(
        instances,
        id,
        (s) => s !== null && resolveSidecarEnabled(s) === enabled,
      );
      const confirmedStatus =
        matched?.status ??
        (enabled ? "SIDECAR_STATUS_RUNNING" : "SIDECAR_STATUS_STOPPED");
      let nextRunAt: string | null = null;
      if (enabled && Array.isArray(matched?.config?.args)) {
        const parsed = parseScheduleArgs(matched.config.args);
        if (parsed.rawSchedule) {
          const startTimeMs = parseTimestampMs(matched.startTimeMs);
          nextRunAt = computeNextCronRun(
            parsed.rawSchedule,
            new Date(),
            startTimeMs || undefined,
          ).nextRunAt;
        }
      }

      return c.json({ ok: true, id, enabled, status: confirmedStatus, nextRunAt });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.delete("/api/automations/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Automation ID is required." }, 400);
    }
    const targetApp = extractTargetAppDataDir(c);
    const kind: AutomationKind =
      c.req.query("kind") === "trigger" ? "trigger" : "sidecar";
    try {
      const instances = await discovery.getInstances(false, targetApp);
      if (instances.length === 0) {
        return c.json(
          {
            error: targetApp
              ? `No running Language Server found for ${targetApp}.`
              : "No running Language Server found.",
          },
          503,
        );
      }

      if (kind === "trigger") {
        await callAcrossInstances(instances, "DeleteTrigger", {
          triggerId: id,
          abortActiveRuns: false,
        });
      } else {
        await callAcrossInstances(instances, "ManageSidecar", {
          sidecarId: id,
          action: "SIDECAR_ACTION_DELETE",
        });
        await waitForSidecarState(instances, id, (s) => s === null, {
          maxAttempts: 8,
        });
      }

      return c.json({ deleted: true, id });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });
}
