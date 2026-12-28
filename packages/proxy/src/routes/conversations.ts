/**
 * /api/conversations/* routes
 */

import { randomUUID } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Hono } from "hono";
import type { LSInstance } from "../discovery.js";
import {
  discovery,
  rpc,
  conversationAffinity,
  conversationInstanceAffinity,
  uriToWorkspaceId,
  normalizeWorkspaceId,
  rpcForConversation,
  getStepCount,
  extractTargetAppDataDir,
} from "../routing.js";
import {
  extractConversationWorkspaces,
  conversationDirsForAppDataDirs,
  getMetadata,
  getPrimaryWorkspaceUri,
  scanDiskConversations,
  withNormalizedConversationWorkspaces,
  getProjectNameMap,
  getProjects,
  getDesktopDefaultPermissionPreset,
  type ProjectInfo,
} from "../metadata.js";
import { handleRPCError } from "../errors.js";
import { CONVERSATION_SERVICE_PREFIX } from "../rpc.js";
import { runConversationMutation } from "../conversation-mutations.js";
import {
  oversizedStepOffset,
  isRecoverableStepError,
  findNextValidOffset,
  placeholderStep,
  MAX_SKIP,
} from "../step-recovery.js";
import { messageTracker } from "../message-tracker.js";
import { conversationSignals } from "../signals.js";

const MAX_STEPS_LIMIT = 500;
const MAX_TOTAL_CONVERSATIONS = 100;

interface ConversationCandidate {
  id: string;
  modifiedAt: number;
  summary: Record<string, unknown>;
}

interface ProductConversation {
  id?: string;
  metadata?: {
    createTime?: string;
    projectId?: string;
  };
  annotations?: {
    title?: string;
    archived?: boolean;
    pinned?: boolean;
    starred?: boolean;
  };
  state?: {
    summary?: string;
    runState?: string;
    updateTime?: string;
  };
}

const ALLOWED_PERMISSION_PRESETS = new Set([
  "AGENT_PERMISSION_PRESET_REQUEST_REVIEW",
  "AGENT_PERMISSION_PRESET_AUTO",
  "AGENT_PERMISSION_PRESET_TURBO",
]);

function orderInstancesForConversation(
  id: string,
  instances: LSInstance[],
): LSInstance[] {
  const pinnedInst = conversationInstanceAffinity.get(id);
  const wsId = conversationAffinity.get(id);
  const normalizedWs = wsId ? normalizeWorkspaceId(wsId) : undefined;
  const preferred: LSInstance[] = [];
  const rest: LSInstance[] = [];
  for (const inst of instances) {
    const isMatch =
      (pinnedInst &&
        inst.pid === pinnedInst.pid &&
        inst.httpsPort === pinnedInst.httpsPort) ||
      (normalizedWs &&
        inst.workspaceId &&
        normalizeWorkspaceId(inst.workspaceId) === normalizedWs);
    if (isMatch) preferred.push(inst);
    else rest.push(inst);
  }
  return [...preferred, ...rest];
}

function parseConversationTime(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return 0;

  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function compareConversationCandidates(
  a: ConversationCandidate,
  b: ConversationCandidate,
): number {
  return b.modifiedAt - a.modifiedAt || a.id.localeCompare(b.id);
}

// ── Background warm-up for disk-only conversations ──

/** Warm-up cache: cascadeId → timestamp when the warm-up was initiated. */
const warmedAt = new Map<string, number>();
/** How long a warm-up result is considered valid (ms). After this, the
 *  conversation will be re-warmed on the next poll if still disk-only.
 *  This handles LS restarts (conversations fall out of memory) and
 *  transient failures without manual intervention. */
const WARM_TTL_MS = 60_000;

function requestedWorkspaceUris(body: Record<string, unknown>): string[] {
  if (!Array.isArray(body.workspaceUris)) return [];
  return body.workspaceUris.filter(
    (uri): uri is string => typeof uri === "string" && uri.length > 0,
  );
}

async function discoverSingleWorkspaceUri(
  instances: LSInstance[],
): Promise<string | undefined> {
  const byWorkspaceId = new Map<string, string>();
  const addUri = (uri: string | undefined) => {
    if (!uri) return;
    byWorkspaceId.set(normalizeWorkspaceId(uriToWorkspaceId(uri)), uri);
  };

  await Promise.allSettled(
    instances.map(async (inst) => {
      try {
        const data = (await rpc.call("GetWorkspaceInfos", {}, inst)) as {
          workspaceInfos?: { workspaceUri?: string }[];
        };
        for (const info of data.workspaceInfos ?? []) addUri(info.workspaceUri);
      } catch {
        // Fallback below can still recover workspace metadata from summaries.
      }
    }),
  );

  await Promise.allSettled(
    instances.map(async (inst) => {
      try {
        const data = await rpc.call<{
          trajectorySummaries?: Record<string, Record<string, unknown>>;
        }>("GetAllCascadeTrajectories", {}, inst);
        for (const summary of Object.values(data.trajectorySummaries ?? {})) {
          for (const workspace of extractConversationWorkspaces(summary)) {
            addUri(workspace.workspaceFolderAbsoluteUri);
          }
        }
      } catch {
        // If summaries are unavailable, keep whatever GetWorkspaceInfos found.
      }
    }),
  );

  return byWorkspaceId.size === 1 ? [...byWorkspaceId.values()][0] : undefined;
}

/**
 * Fire-and-forget: touch each disk-only conversation on every LS so the LS
 * loads its .pb file into memory. On the *next* GetAllCascadeTrajectories call
 * the LS will return it with proper workspace metadata and summary.
 *
 * Uses GetCascadeTrajectorySteps with a huge offset so the LS loads the .pb
 * but returns only `{steps:[]}` (~28 bytes) instead of the full trajectory.
 *
 * HACK: There is no dedicated "load conversation" RPC on the LS. We rely on
 * the side-effect of GetCascadeTrajectorySteps loading the .pb from disk.
 * If the LS changes its boundary-check or authorization behavior, this may
 * silently stop working — watch for "warm-up: failed" log lines.
 *
 * Concurrency is capped to avoid flooding the LS with reads.
 */
function warmUpDiskConversations(
  ids: string[],
  instances: LSInstance[],
): void {
  const now = Date.now();
  const pending = ids.filter((id) => {
    const t = warmedAt.get(id);
    return !t || now - t > WARM_TTL_MS;
  });
  if (pending.length === 0) return;
  for (const id of pending) warmedAt.set(id, now);

  console.log(
    `[warm-up] loading ${pending.length} disk-only conversation(s) across ${instances.length} LS(es)`,
  );

  const CONCURRENCY = 10;

  void (async () => {
    let loaded = 0;
    let failed = 0;

    for (let i = 0; i < pending.length; i += CONCURRENCY) {
      const batch = pending.slice(i, i + CONCURRENCY);
      await Promise.allSettled(
        batch.map(async (cascadeId) => {
          for (const inst of instances) {
            try {
              await rpc.call(
                "GetCascadeTrajectorySteps",
                { cascadeId, stepOffset: 999999 },
                inst,
              );
              loaded++;
              return;
            } catch {
              // This LS doesn't have it — try next
            }
          }
          failed++;
        }),
      );
    }

    if (failed > 0) {
      console.log(
        `[warm-up] done: ${loaded} loaded, ${failed} failed (no LS could load them)`,
      );
    } else {
      console.log(`[warm-up] done: ${loaded} loaded`);
    }
  })();
}


function localPathToFolderUri(input: string): string {
  const trimmed = input.trim();
  if (/^file:\/\//i.test(trimmed)) {
    return trimmed;
  }
  // Match desktop Antigravity's Windows folderUri format: file:///d%3A/foo/bar
  const winDrive = /^([A-Za-z]):[\\/](.*)$/.exec(trimmed);
  if (winDrive) {
    const drive = winDrive[1].toLowerCase();
    const rest = winDrive[2]
      .replace(/\\+/g, "/")
      .replace(/\/+$/, "")
      .split("/")
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    return rest ? `file:///${drive}%3A/${rest}` : `file:///${drive}%3A/`;
  }
  return pathToFileURL(resolve(trimmed)).href;
}

function folderNameFromInput(folderPath?: string, folderUri?: string): string {
  const raw = (folderPath ?? "").trim();
  if (raw) {
    const cleaned = raw.replace(/[\\/]+$/, "");
    const parts = cleaned.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] ?? "";
  }
  if (folderUri) {
    try {
      const url = new URL(folderUri);
      const pathname = decodeURIComponent(url.pathname).replace(/\/+$/, "");
      const parts = pathname.split("/").filter(Boolean);
      return parts[parts.length - 1] ?? "";
    } catch {
      return "";
    }
  }
  return "";
}

function folderUriToLocalPath(uri: string): string | null {
  try {
    const url = new URL(uri);
    if (url.protocol !== "file:") return null;
    const pathname = decodeURIComponent(url.pathname);
    if (process.platform === "win32" && /^\/[A-Za-z]:/.test(pathname)) {
      return pathname.slice(1).replace(/\//g, "\\");
    }
    return fileURLToPath(url);
  } catch {
    return null;
  }
}

export function registerConversationRoutes(app: Hono): void {
  app.get("/api/conversations", async (c) => {
    try {
      const targetApp = extractTargetAppDataDir(c);
      const [projectNameMap, rawProjects, defaultPermissionPreset] =
        await Promise.all([
          getProjectNameMap(),
          getProjects(),
          getDesktopDefaultPermissionPreset(),
        ]);
      const userProjects: Omit<ProjectInfo, "isSidecar">[] = rawProjects.map(
        ({ id, name, folderUris, permissionPreset }) => ({
          id,
          name,
          folderUris,
          ...(permissionPreset ? { permissionPreset } : {}),
        }),
      );
      const instances = await discovery.getInstances(false, targetApp);
      const merged: Record<string, Record<string, unknown>> = {};

      // Build normalized set of workspaceIds served by running LS instances.
      // Normalization handles format differences between CLI --workspace_id
      // (e.g. file_e_3A_Work_novels) and URI-derived IDs (e.g. file_E:_Work_novels).
      const knownWsIds = new Set(
        instances
          .map((i) => i.workspaceId)
          .filter(Boolean)
          .map((id) => normalizeWorkspaceId(id!)),
      );

      await Promise.allSettled(
        instances.map(async (inst) => {
          try {
            const data = await rpc.call<{
              trajectorySummaries: Record<string, Record<string, unknown>>;
            }>("GetAllCascadeTrajectories", {}, inst);
            const summaries = data.trajectorySummaries ?? {};
            for (const [id, summary] of Object.entries(summaries)) {
              const normalizedSummary =
                withNormalizedConversationWorkspaces(summary);

              const projectId =
                typeof (normalizedSummary.trajectoryMetadata as any)?.projectId ===
                "string"
                  ? ((normalizedSummary.trajectoryMetadata as any).projectId as string).trim() ||
                    undefined
                  : undefined;
              if (projectId) {
                (normalizedSummary as any).projectId = projectId;
                const projectName = projectNameMap.get(projectId);
                if (projectName) {
                  (normalizedSummary as any).projectName = projectName;
                }
              }

              const wsUri = getPrimaryWorkspaceUri(normalizedSummary);
              if (wsUri) {
                conversationAffinity.set(id, uriToWorkspaceId(wsUri));
              }

              // Skip conversations whose workspace isn't served by any scoped
              // running LS. Antigravity 2.x exposes a hub LS with no
              // workspaceId; in that mode GetWorkspaceInfos has no
              // workspaceInfos, but GetAllCascadeTrajectories still contains
              // conversation workspace metadata. Such unscoped LS results must
              // pass through.
              if (
                inst.workspaceId &&
                wsUri &&
                !knownWsIds.has(normalizeWorkspaceId(uriToWorkspaceId(wsUri)))
              )
                continue;

              // NOTE: We intentionally do NOT inject the LS's workspace URI
              // into conversations that lack one. With warm-up loading .pb
              // files onto all LSes, the loading LS is not necessarily the
              // owner. Instead, we rely on the .pb itself containing the
              // correct workspace metadata — once warm-up loads it, the LS
              // returns it with genuine metadata on the next poll cycle.

              const existing = merged[id];
              const newCount = (normalizedSummary.stepCount as number) ?? 0;
              const oldCount = (existing?.stepCount as number) ?? -1;
              if (!existing || newCount > oldCount) {
                merged[id] = normalizedSummary;
              }
            }
          } catch {
            // Skip unreachable instances
          }
        }),
      );

      // Enrich with Antigravity 2.x ConversationService annotations (title, archived, pinned)
      // and original prompt summaries, plus any archived conversations omitted from trajectories.
      if (typeof rpc.callService === "function") {
        await Promise.allSettled(
          instances.map(async (inst) => {
            try {
              const data = await rpc.callService<{
                conversations?: ProductConversation[];
              }>(
                CONVERSATION_SERVICE_PREFIX,
                "ListConversations",
                { pageSize: 100, includeArchived: true },
                inst,
              );
              for (const conv of data.conversations ?? []) {
                const id = conv.id?.trim();
                if (!id) continue;
                const archived = Boolean(conv.annotations?.archived);
                const pinned = Boolean(conv.annotations?.pinned);
                const title = conv.annotations?.title?.trim() || undefined;
                const promptSummary = conv.state?.summary?.trim() || undefined;
                const metaProjectId = conv.metadata?.projectId?.trim() || undefined;
                const resolvedProjectName = metaProjectId
                  ? projectNameMap.get(metaProjectId)
                  : undefined;

                const existing = merged[id];
                if (existing) {
                  const prevAnnotations =
                    typeof existing.annotations === "object" &&
                    existing.annotations !== null
                      ? (existing.annotations as Record<string, unknown>)
                      : {};
                  existing.annotations = {
                    ...prevAnnotations,
                    ...(conv.annotations ?? {}),
                  };
                  existing.archived = archived;
                  existing.pinned = pinned;
                  if (promptSummary) {
                    existing.promptSummary = promptSummary;
                  }
                  if (title) {
                    existing.summary = title;
                  }
                  // Desktop ListConversations metadata.projectId is the source of truth
                  // for project grouping — never retain a stale project if absent.
                  if (metaProjectId) {
                    existing.projectId = metaProjectId;
                    const prevMeta =
                      typeof existing.trajectoryMetadata === "object" &&
                      existing.trajectoryMetadata !== null
                        ? (existing.trajectoryMetadata as Record<string, unknown>)
                        : {};
                    existing.trajectoryMetadata = {
                      ...prevMeta,
                      projectId: metaProjectId,
                    };
                    if (resolvedProjectName) {
                      existing.projectName = resolvedProjectName;
                    } else {
                      delete existing.projectName;
                    }
                  } else {
                    delete existing.projectId;
                    delete existing.projectName;
                  }
                } else {
                  const fallbackTime =
                    conv.state?.updateTime ||
                    conv.metadata?.createTime ||
                    new Date().toISOString();
                  merged[id] = {
                    summary: title || promptSummary || `${id.slice(0, 8)}…`,
                    ...(promptSummary ? { promptSummary } : {}),
                    annotations: conv.annotations ?? {},
                    archived,
                    pinned,
                    stepCount: 0,
                    status:
                      conv.state?.runState === "RUN_STATE_RUNNING"
                        ? "CASCADE_RUN_STATUS_RUNNING"
                        : "CASCADE_RUN_STATUS_IDLE",
                    lastModifiedTime: fallbackTime,
                    createdTime: conv.metadata?.createTime || fallbackTime,
                    trajectoryId: "",
                    workspaces: [],
                    ...(metaProjectId ? { projectId: metaProjectId } : {}),
                    ...(resolvedProjectName
                      ? { projectName: resolvedProjectName }
                      : {}),
                  };
                }
              }
            } catch {
              // Legacy IDE LS instances may not expose product.v1.ConversationService.
            }
          }),
        );
      }

      // Normalize top-level archived/pinned booleans from annotations
      for (const summary of Object.values(merged)) {
        const ann =
          typeof summary.annotations === "object" && summary.annotations !== null
            ? (summary.annotations as Record<string, unknown>)
            : undefined;
        if (typeof summary.archived !== "boolean") {
          summary.archived = Boolean(ann?.archived);
        }
        if (typeof summary.pinned !== "boolean") {
          summary.pinned = Boolean(ann?.pinned);
        }
      }

      // Update affinity cache from merged results
      for (const [id, summary] of Object.entries(merged)) {
        const wsUri = getPrimaryWorkspaceUri(summary);
        if (wsUri) {
          conversationAffinity.set(id, uriToWorkspaceId(wsUri));
        }
        // NOTE: We intentionally do NOT learn affinity from the LS that returned
        // the summary when the conversation has no workspace metadata. With warm-up,
        // the owning LS is not necessarily the one that returned the summary.
        // Affinity is only learned from genuine workspace metadata in the
        // conversation itself — either from the .pb or from the LS that
        // originally created it.
      }

      // Also scan disk for conversations in the app-data tree used by the
      // running LS instances.
      const targetDirs = targetApp
        ? [targetApp]
        : instances.map((inst) => inst.appDataDir);
      const diskConversationDirs = conversationDirsForAppDataDirs(targetDirs);
      const diskIds = await scanDiskConversations(
        diskConversationDirs.length > 0 ? diskConversationDirs : undefined,
      );

      // Rank LS and disk-only conversations together before applying the cap.
      const candidates: ConversationCandidate[] = [];

      for (const [id, summary] of Object.entries(merged)) {
        candidates.push({
          id,
          modifiedAt: parseConversationTime(summary.lastModifiedTime),
          summary,
        });
      }

      for (const diskId of diskIds) {
        if (!merged[diskId.id]) {
          let injectedWorkspaces: { workspaceFolderAbsoluteUri: string }[] = [];
          const wsId = conversationAffinity.get(diskId.id);
          if (wsId && wsId.startsWith("file_")) {
            const uri = wsId.replace(/^file_/, "file:///").replace(/_/g, "/");
            injectedWorkspaces = [{ workspaceFolderAbsoluteUri: uri }];
          }

          candidates.push({
            id: diskId.id,
            modifiedAt: parseConversationTime(diskId.mtime),
            summary: {
              summary: diskId.id.slice(0, 8) + "…",
              stepCount: 0,
              status: "CASCADE_RUN_STATUS_UNLOADED",
              lastModifiedTime: diskId.mtime,
              createdTime: diskId.mtime,
              trajectoryId: "",
              workspaces: injectedWorkspaces,
              _diskOnly: true,
            },
          });
        }
      }

      candidates.sort(compareConversationCandidates);

      const finalMerged: Record<string, Record<string, unknown>> = {};
      const diskOnlyIds: string[] = [];

      for (const candidate of candidates.slice(0, MAX_TOTAL_CONVERSATIONS)) {
        finalMerged[candidate.id] = candidate.summary;
        if (candidate.summary._diskOnly) {
          diskOnlyIds.push(candidate.id);
        }
      }

      // Background warm-up: touch disk-only conversations so each LS loads
      // them from .pb files. Once loaded, GetAllCascadeTrajectories returns
      // them with proper workspace metadata on the next poll cycle.
      if (diskOnlyIds.length > 0 && instances.length > 0) {
        warmUpDiskConversations(diskOnlyIds, instances);
      }

      return c.json({
        trajectorySummaries: finalMerged,
        projects: userProjects,
        ...(defaultPermissionPreset ? { defaultPermissionPreset } : {}),
      });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.get("/api/conversations/:id", async (c) => {
    const id = c.req.param("id");
    const targetApp = extractTargetAppDataDir(c);
    try {
      const data = targetApp
        ? await rpcForConversation(
            "GetCascadeTrajectory",
            id,
            { cascadeId: id },
            undefined,
            true,
            targetApp,
          )
        : await rpcForConversation("GetCascadeTrajectory", id, {
            cascadeId: id,
          }, undefined, true);
      return c.json(data);
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.get("/api/conversations/:id/steps", async (c) => {
    const id = c.req.param("id");
    const targetApp = extractTargetAppDataDir(c);
    const offset = parseInt(c.req.query("offset") ?? "0", 10);
    const limitParam = c.req.query("limit");
    let limit = limitParam ? parseInt(limitParam, 10) : undefined;
    if (limit !== undefined && (isNaN(limit) || limit <= 0)) {
      limit = 100;
    }
    if (limit !== undefined) {
      limit = Math.min(limit, MAX_STEPS_LIMIT);
    }

    try {
      let resolvedOffset = offset;
      let stepCount: number | undefined;
      let pinnedInstance: LSInstance | undefined;
      let stepsArray: unknown[] = [];

      if (c.req.query("tail")) {
        // readOnly=true: this endpoint only reads steps; the pinned instance
        // is NOT reused for mutations, so try-all fallback is safe and
        // necessary for disk-only conversations that no LS has in memory yet.
        const sc = targetApp
          ? await getStepCount(id, undefined, true, targetApp)
          : await getStepCount(id, undefined, true);
        pinnedInstance = sc.instance;
        if (sc.count > 0) {
          stepCount = sc.count;
          let tailSize = parseInt(c.req.query("tail")!, 10);
          if (isNaN(tailSize) || tailSize <= 0) {
            tailSize = 100;
          }
          tailSize = Math.min(tailSize, MAX_STEPS_LIMIT);
          resolvedOffset = Math.max(0, stepCount - tailSize);
        }
      }

      // We need to fetch until we get what we came for, or we run out of steps.
      let currentOffset = resolvedOffset;
      let targetCount =
        limit ?? (stepCount ? stepCount - resolvedOffset : 100);
      targetCount = Math.min(targetCount, MAX_STEPS_LIMIT);
      let consecutiveSkips = 0;

      const pushPlaceholders = (count: number, reason: string) => {
        const remainingTarget = targetCount - stepsArray.length;
        const remainingSkips = MAX_SKIP - consecutiveSkips;
        const placeholderCount = Math.max(
          0,
          Math.min(count, remainingTarget, remainingSkips),
        );
        for (let s = 0; s < placeholderCount; s++) {
          stepsArray.push(placeholderStep(reason));
        }
      };

      while (stepsArray.length < targetCount) {
        try {
          const data = targetApp
            ? await rpcForConversation<{ steps?: unknown[] }>(
                "GetCascadeTrajectorySteps",
                id,
                {
                  cascadeId: id,
                  stepOffset: currentOffset,
                },
                pinnedInstance,
                true,
                targetApp,
              )
            : await rpcForConversation<{ steps?: unknown[] }>(
                "GetCascadeTrajectorySteps",
                id,
                {
                  cascadeId: id,
                  stepOffset: currentOffset,
                },
                pinnedInstance,
                true,
              );

          const chunk = data.steps ?? [];
          if (chunk.length === 0) break;

          stepsArray.push(...chunk);
          currentOffset += chunk.length;
          consecutiveSkips = 0;
        } catch (fetchErr) {
          const badOffset = oversizedStepOffset(fetchErr);
          if (badOffset >= 0) {
            // Known oversized step — skip directly
            const skipCount = badOffset - currentOffset + 1;
            pushPlaceholders(
              skipCount,
              "Language Server: step exceeds 4MB protobuf limit",
            );
            currentOffset = badOffset + 1;
            consecutiveSkips += skipCount;
            if (consecutiveSkips >= MAX_SKIP) break;
          } else if (isRecoverableStepError(fetchErr)) {
            // Corrupted batch (e.g. invalid UTF-8) — binary search forward
            if (stepCount === undefined) {
              const sc = await getStepCount(
                id,
                undefined,
                true,
                targetApp,
              );
              stepCount = sc.count;
              pinnedInstance ??= sc.instance;
            }
            const nextValid = await findNextValidOffset(
              id,
              currentOffset + 1,
              stepCount,
              pinnedInstance,
            );
            const skipCount = nextValid - currentOffset;
            pushPlaceholders(
              skipCount,
              "Language Server: invalid UTF-8 in step data",
            );
            console.log(
              `Skipping corrupted range [${currentOffset}, ${nextValid - 1}] (${skipCount} steps)`,
            );
            currentOffset = nextValid;
            consecutiveSkips += skipCount;
            if (consecutiveSkips >= MAX_SKIP) break;
          } else {
            throw fetchErr;
          }
        }
      }

      // If we overfetched because of chunks, slice it down to the exact limit requested
      if (stepsArray.length > targetCount) {
        stepsArray = stepsArray.slice(0, targetCount);
      }

      return c.json({
        steps: messageTracker.annotateSteps(id, resolvedOffset, stepsArray),
        offset: resolvedOffset,
        ...(stepCount !== undefined ? { stepCount } : {}),
      });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.post("/api/conversations", async (c) => {
    try {
      const body = ((await c.req.json().catch(() => ({}))) ?? {}) as Record<
        string,
        unknown
      >;
      const metadata = await getMetadata(!!body.fileAccessGranted);

      const bodyWorkspaceUris = requestedWorkspaceUris(body);
      const requestedProjectId =
        typeof body.projectId === "string" && body.projectId.trim()
          ? body.projectId.trim()
          : undefined;
      const explicitNoProject = body.noProject === true;
      let workspaceUri: string | undefined =
        typeof body.workspaceFolderAbsoluteUri === "string"
          ? body.workspaceFolderAbsoluteUri
          : bodyWorkspaceUris[0];
      const targetApp = extractTargetAppDataDir(c);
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

      // Resolve which LS instance to use based on workspace URI
      let targetInstance: LSInstance | undefined;
      if (workspaceUri && !requestedProjectId) {
        const wsId = normalizeWorkspaceId(uriToWorkspaceId(workspaceUri));
        targetInstance =
          instances.find(
            (i) => i.workspaceId && normalizeWorkspaceId(i.workspaceId) === wsId,
          ) ?? undefined;
        targetInstance ??=
          instances.filter((i) => !i.workspaceId).length === 1
            ? instances.find((i) => !i.workspaceId)
            : undefined;

        // Workspace was explicitly requested but no LS owns it — fail clearly
        if (!targetInstance) {
          return c.json(
            {
              error:
                "No Language Server found for this workspace. Open the project in Antigravity first.",
              detail: workspaceUri,
            },
            503,
          );
        }
      } else if (requestedProjectId) {
        if (workspaceUri) {
          const wsId = normalizeWorkspaceId(uriToWorkspaceId(workspaceUri));
          targetInstance = instances.find(
            (i) => i.workspaceId && normalizeWorkspaceId(i.workspaceId) === wsId,
          );
        }
        targetInstance ??=
          instances.find((i) => !i.workspaceId) ?? instances[0];
      } else {
        // No workspace specified — pick first available LS.
        // Only auto-inject a single workspace URI when the caller did NOT
        // explicitly request a standalone (no-project) conversation.
        targetInstance = instances[0];
        if (!explicitNoProject) {
          workspaceUri = await discoverSingleWorkspaceUri(instances);
        }
      }

      // When creating inside a specific desktop project, use ConversationService
      // CreateConversation so metadata.projectId is persisted just like desktop.
      if (requestedProjectId && typeof rpc.callService === "function") {
        try {
          const created = await rpc.callService<{
            conversation?: { id?: string };
          }>(
            CONVERSATION_SERVICE_PREFIX,
            "CreateConversation",
            { projectId: requestedProjectId },
            targetInstance,
          );
          const createdId = created?.conversation?.id?.trim();
          if (createdId) {
            const projects = await getProjects({ includeSidecars: true });
            const matchedProject = projects.find(
              (p) => p.id === requestedProjectId,
            );
            const affUri = workspaceUri ?? matchedProject?.folderUris?.[0];
            if (affUri) {
              conversationAffinity.set(createdId, uriToWorkspaceId(affUri));
            } else if (targetInstance?.workspaceId) {
              conversationAffinity.set(createdId, targetInstance.workspaceId);
            }
            if (targetInstance && !targetInstance.workspaceId) {
              conversationInstanceAffinity.set(createdId, targetInstance);
            }
            conversationSignals.emit("activate", createdId);
            return c.json(
              { cascadeId: createdId, projectId: requestedProjectId },
              201,
            );
          }
        } catch {
          // Legacy IDE LS instances may not expose CreateConversation; fall back to StartCascade.
        }
      }

      const startWorkspaceUris =
        bodyWorkspaceUris.length > 0
          ? bodyWorkspaceUris
          : workspaceUri
            ? [workspaceUri]
            : [];

      const {
        projectId: _ignoredProjectId,
        noProject: _ignoredNoProject,
        ...startBody
      } = body;

      const data = await rpc.call(
        "StartCascade",
        {
          ...startBody,
          metadata,
          source:
            typeof body.source === "string"
              ? body.source
              : "CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT",
          ...(workspaceUri ? { workspaceFolderAbsoluteUri: workspaceUri } : {}),
          ...(startWorkspaceUris.length > 0
            ? { workspaceUris: startWorkspaceUris }
            : {}),
        },
        targetInstance,
      );

      // Learn affinity immediately
      const newId = (data as Record<string, unknown>)?.cascadeId as
        | string
        | undefined;
      if (newId && workspaceUri) {
        conversationAffinity.set(newId, uriToWorkspaceId(workspaceUri));
      } else if (newId && targetInstance?.workspaceId) {
        conversationAffinity.set(newId, targetInstance.workspaceId);
      }
      if (newId && targetInstance && !targetInstance.workspaceId) {
        conversationInstanceAffinity.set(newId, targetInstance);
      }

        // Signal WS connections for this conversation to enter ACTIVE state
      if (newId) conversationSignals.emit("activate", newId);

      return c.json(data, 201);
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.post("/api/conversations/:id/messages", async (c) => {
    const id = c.req.param("id");
    const targetApp = extractTargetAppDataDir(c);
    try {
      return await runConversationMutation(id, async () => {
        const body = await c.req.json();
        const { items, model, media, plannerType, clientMessageId } = body;
        const metadata = await getMetadata(!!body.fileAccessGranted);
        const { count: preSendStepCount, instance } = await getStepCount(id, undefined, false, targetApp);

        const req: Record<string, unknown> = {
          metadata,
          cascadeId: id,
          items,
        };

        if (media && Array.isArray(media) && media.length > 0) {
          req.media = media;
        }

        const typeConfig =
          plannerType === "planning" ? { planning: {} } : { conversational: {} };

        if (model || plannerType) {
          req.cascadeConfig = {
            plannerConfig: {
              plannerTypeConfig: typeConfig,
              ...(model ? { requestedModel: { model } } : {}),
            },
          };
        }

        // Emit activate before the RPC to start 200ms polling immediately
        conversationSignals.emit("activate", id);

        const data = targetApp
          ? await rpcForConversation(
              "SendUserCascadeMessage",
              id,
              req,
              instance,
              false,
              targetApp,
            )
          : await rpcForConversation(
              "SendUserCascadeMessage",
              id,
              req,
              instance,
            );
        if (typeof clientMessageId === "string" && clientMessageId.length > 0) {
          messageTracker.trackPendingMessage(
            id,
            clientMessageId,
            preSendStepCount,
          );
        }
        return c.json(data);
      });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  // ── Stop ──

  app.post("/api/conversations/:id/stop", async (c) => {
    const id = c.req.param("id");
    const targetApp = extractTargetAppDataDir(c);
    try {
      const data = targetApp
        ? await rpcForConversation(
            "CancelCascadeInvocation",
            id,
            {
              cascadeId: id,
            },
            undefined,
            false,
            targetApp,
          )
        : await rpcForConversation("CancelCascadeInvocation", id, {
            cascadeId: id,
          });
      return c.json(data);
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  // ── Update annotations (rename / pin / archive) ──

  app.patch("/api/conversations/:id", async (c) => {
    const id = c.req.param("id");
    const targetApp = extractTargetAppDataDir(c);
    try {
      const body = ((await c.req.json().catch(() => ({}))) ?? {}) as Record<
        string,
        unknown
      >;
      const annotations: Record<string, unknown> = {};
      let permissionPreset: string | undefined;

      if (body.title !== undefined) {
        if (typeof body.title !== "string") {
          return c.json({ error: "title must be a string" }, 400);
        }
        const trimmed = body.title.trim();
        if (!trimmed || trimmed.length > 200) {
          return c.json(
            { error: "title must be between 1 and 200 characters" },
            400,
          );
        }
        annotations.title = trimmed;
      }

      if (body.archived !== undefined) {
        if (typeof body.archived !== "boolean") {
          return c.json({ error: "archived must be a boolean" }, 400);
        }
        annotations.archived = body.archived;
      }

      if (body.pinned !== undefined) {
        if (typeof body.pinned !== "boolean") {
          return c.json({ error: "pinned must be a boolean" }, 400);
        }
        annotations.pinned = body.pinned;
      }

      if (body.permissionPreset !== undefined) {
        if (
          typeof body.permissionPreset !== "string" ||
          !ALLOWED_PERMISSION_PRESETS.has(body.permissionPreset)
        ) {
          return c.json({ error: "Invalid permissionPreset value" }, 400);
        }
        permissionPreset = body.permissionPreset;
      }

      const hasServiceAnnotations = Object.keys(annotations).length > 0;
      if (!hasServiceAnnotations && !permissionPreset) {
        return c.json(
          {
            error:
              "Provide at least one of title, archived, pinned, or permissionPreset",
          },
          400,
        );
      }

      if (hasServiceAnnotations && typeof rpc.callService !== "function") {
        return c.json({ error: "ConversationService unavailable" }, 501);
      }

      return await runConversationMutation(id, async () => {
        let result: unknown = {};

        if (permissionPreset) {
          const payload = {
            cascadeIds: [id],
            annotations: { permissionPreset },
            mergeAnnotations: true,
          };
          result = targetApp
            ? await rpcForConversation(
                "UpdateConversationAnnotations",
                id,
                payload,
                undefined,
                false,
                targetApp,
              )
            : await rpcForConversation(
                "UpdateConversationAnnotations",
                id,
                payload,
              );
        }

        if (hasServiceAnnotations) {
          const instances = await discovery.getInstances(false, targetApp);
          if (instances.length === 0) {
            return c.json({ error: "No running Language Server found." }, 503);
          }

          const ordered = orderInstancesForConversation(id, instances);
          let lastErr: unknown;
          let updated = false;
          for (const inst of ordered) {
            try {
              result = await rpc.callService(
                CONVERSATION_SERVICE_PREFIX,
                "UpdateConversation",
                { conversationId: id, annotations },
                inst,
              );
              updated = true;
              break;
            } catch (err) {
              lastErr = err;
            }
          }
          if (!updated) {
            throw lastErr ?? new Error("Failed to update conversation");
          }
        }

        return c.json(result, 200);
      });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  // ── Delete ──

  const deleteConversationOnLS = async (
    id: string,
    targetApp?: string,
  ): Promise<unknown> =>
    runConversationMutation(id, async () => {
      const metadata = await getMetadata(true);
      try {
        const data = targetApp
          ? await rpcForConversation(
              "DeleteCascadeTrajectory",
              id,
              {
                metadata,
                cascadeId: id,
              },
              undefined,
              false,
              targetApp,
            )
          : await rpcForConversation("DeleteCascadeTrajectory", id, {
              metadata,
              cascadeId: id,
            });
        messageTracker.clearConversation(id);
        return data;
      } catch (primaryErr) {
        if (typeof rpc.callService !== "function") {
          throw primaryErr;
        }
        const instances = await discovery.getInstances(false, targetApp);
        const ordered = orderInstancesForConversation(id, instances);
        for (const inst of ordered) {
          try {
            const data = await rpc.callService(
              CONVERSATION_SERVICE_PREFIX,
              "DeleteConversation",
              { conversationId: id },
              inst,
            );
            messageTracker.clearConversation(id);
            return data;
          } catch {
            // Try next instance
          }
        }
        throw primaryErr;
      }
    });

  const createProjectOnLS = async (
    project: Record<string, unknown>,
    instances: LSInstance[],
  ): Promise<void> => {
    const ordered = [
      ...instances.filter((i) => !i.workspaceId),
      ...instances.filter((i) => i.workspaceId),
    ];

    let lastErr: unknown;
    for (const inst of ordered) {
      try {
        await rpc.call("CreateProject", { project }, inst);
        return;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr ?? new Error("Failed to create project");
  };

  const deleteProjectOnLS = async (
    id: string,
    instances: LSInstance[],
  ): Promise<void> => {
    const ordered = [
      ...instances.filter((i) => !i.workspaceId),
      ...instances.filter((i) => i.workspaceId),
    ];

    let lastErr: unknown;
    for (const inst of ordered) {
      try {
        await rpc.call("DeleteProject", { id }, inst);
        return;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr ?? new Error("Failed to delete project");
  };

  app.delete("/api/conversations/:id", async (c) => {
    const id = c.req.param("id");
    const targetApp = extractTargetAppDataDir(c);
    try {
      const data = await deleteConversationOnLS(id, targetApp);
      return c.json(data);
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.get("/api/projects/browse", async (c) => {
    const rawPath = c.req.query("path")?.trim();
    try {
      if (!rawPath) {
        const seen = new Set<string>();
        const entries: Array<{ name: string; path: string }> = [];
        const addRoot = async (dirPath: string, label?: string) => {
          const normalized = resolve(dirPath);
          const key =
            process.platform === "win32" ? normalized.toLowerCase() : normalized;
          if (seen.has(key)) return;
          try {
            const s = await stat(normalized);
            if (!s.isDirectory()) return;
            seen.add(key);
            entries.push({
              name: label ?? (basename(normalized) || normalized),
              path: normalized,
            });
          } catch {
            // Skip inaccessible directory
          }
        };

        // Start with parent folders of existing desktop projects, then home & drives
        const existingProjects = await getProjects();
        for (const proj of existingProjects) {
          for (const uri of proj.folderUris) {
            const local = folderUriToLocalPath(uri);
            if (local) {
              await addRoot(dirname(local));
            }
          }
        }
        await addRoot(homedir());
        if (process.platform === "win32") {
          for (const letter of ["C", "D", "E", "F"]) {
            await addRoot(`${letter}:\\`, `${letter}:\\`);
          }
        } else {
          await addRoot("/", "/");
        }
        return c.json({ path: null, parentPath: null, entries });
      }

      const targetDir = resolve(rawPath);
      const s = await stat(targetDir);
      if (!s.isDirectory()) {
        return c.json({ error: "Path is not a directory." }, 400);
      }

      const dirents = await readdir(targetDir, { withFileTypes: true });
      const entries = dirents
        .filter((d) => d.isDirectory() && !d.name.startsWith("."))
        .map((d) => ({
          name: d.name,
          path: join(targetDir, d.name),
        }))
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
        )
        .slice(0, 200);

      const parent = dirname(targetDir);
      const parentPath = parent !== targetDir ? parent : null;
      return c.json({ path: targetDir, parentPath, entries });
    } catch (err) {
      return c.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Failed to browse directories.",
        },
        400,
      );
    }
  });

  app.post("/api/projects", async (c) => {
    const targetApp = extractTargetAppDataDir(c);
    try {
      const body = ((await c.req.json().catch(() => ({}))) ?? {}) as {
        name?: unknown;
        folderPath?: unknown;
        folderUri?: unknown;
      };
      const rawFolderPath =
        typeof body.folderPath === "string" ? body.folderPath.trim() : "";
      const rawFolderUri =
        typeof body.folderUri === "string" ? body.folderUri.trim() : "";

      let folderUri: string | undefined;
      if (rawFolderUri) {
        if (!/^file:\/\//i.test(rawFolderUri)) {
          return c.json({ error: "folderUri must be a file:// URI." }, 400);
        }
        folderUri = rawFolderUri;
      } else if (rawFolderPath) {
        folderUri = localPathToFolderUri(rawFolderPath);
      }

      const explicitName =
        typeof body.name === "string" ? body.name.trim() : "";
      const derivedName =
        explicitName || folderNameFromInput(rawFolderPath, folderUri);

      if (!derivedName || derivedName.length > 120) {
        return c.json(
          { error: "Project name must be between 1 and 120 characters." },
          400,
        );
      }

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

      const id = randomUUID();
      const folderUris = folderUri ? [folderUri] : [];
      const project: Record<string, unknown> = {
        id,
        name: derivedName,
        ...(folderUris.length > 0
          ? {
              projectResources: {
                resources: folderUris.map((uri) => ({ folderUri: uri })),
              },
            }
          : {}),
      };

      await createProjectOnLS(project, instances);
      return c.json({ id, name: derivedName, folderUris }, 201);
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.delete("/api/projects/:id", async (c) => {
    const id = c.req.param("id")?.trim();
    if (!id) {
      return c.json({ error: "Project ID is required." }, 400);
    }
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

      await deleteProjectOnLS(id, instances);
      return c.json({ deleted: true, id });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.post("/api/batch-delete", async (c) => {
    const targetApp = extractTargetAppDataDir(c);
    try {
      const body = ((await c.req.json().catch(() => ({}))) ?? {}) as {
        projectIds?: unknown;
        conversationIds?: unknown;
      };
      const normalizeIds = (raw: unknown): string[] => {
        if (!Array.isArray(raw)) return [];
        const seen = new Set<string>();
        const out: string[] = [];
        for (const item of raw) {
          if (typeof item !== "string") continue;
          const trimmed = item.trim();
          if (!trimmed || seen.has(trimmed)) continue;
          seen.add(trimmed);
          out.push(trimmed);
        }
        return out;
      };

      const projectIds = normalizeIds(body.projectIds);
      const conversationIds = normalizeIds(body.conversationIds);
      if (projectIds.length === 0 && conversationIds.length === 0) {
        return c.json(
          { error: "At least one project or conversation ID is required." },
          400,
        );
      }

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

      const deletedConversationIds: string[] = [];
      const deletedProjectIds: string[] = [];
      const failed: Array<{
        kind: "project" | "conversation";
        id: string;
        error: string;
      }> = [];

      // Delete explicitly selected conversations first, then projects, so
      // selecting both a project and its child conversations behaves safely
      // regardless of how DeleteProject handles children.
      for (const id of conversationIds) {
        try {
          await deleteConversationOnLS(id, targetApp);
          deletedConversationIds.push(id);
        } catch (err) {
          failed.push({
            kind: "conversation",
            id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      for (const id of projectIds) {
        try {
          await deleteProjectOnLS(id, instances);
          deletedProjectIds.push(id);
        } catch (err) {
          failed.push({
            kind: "project",
            id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      return c.json({ deletedConversationIds, deletedProjectIds, failed });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  // ── Revert ──

  // ── File Permission ──

  app.post("/api/conversations/:id/file-permission", async (c) => {
    const id = c.req.param("id");
    const targetApp = extractTargetAppDataDir(c);
    try {
      const body = await c.req.json();
      const { trajectoryId, stepIndex, allow, scope, absolutePathUri } = body;

      if (
        !trajectoryId ||
        stepIndex === undefined ||
        absolutePathUri === undefined
      ) {
        return c.json(
          {
            error:
              "Missing required fields: trajectoryId, stepIndex, absolutePathUri",
          },
          400,
        );
      }

      // Build HandleCascadeUserInteraction request with exact protobuf structure.
      // CRITICAL: top-level field is "interaction" (not "userInteraction"),
      // and it MUST include trajectoryId + stepIndex alongside filePermission.
      const payload = {
        cascadeId: id,
        interaction: {
          trajectoryId,
          stepIndex: Number(stepIndex),
          filePermission: {
            allow: !!allow,
            scope: Number(scope) || 0,
            absolutePathUri,
          },
        },
      };
      const data = targetApp
        ? await rpcForConversation(
            "HandleCascadeUserInteraction",
            id,
            payload,
            undefined,
            false,
            targetApp,
          )
        : await rpcForConversation(
            "HandleCascadeUserInteraction",
            id,
            payload,
          );

      // Permission approval unblocks subsequent WAITING steps — wake WS polling
      conversationSignals.emit("activate", id);

      return c.json(data);
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  // ── Generic permission (commands, web access, and tools) ──

  app.post("/api/conversations/:id/command-action", async (c) => {
    const id = c.req.param("id");
    const targetApp = extractTargetAppDataDir(c);
    try {
      const body = await c.req.json();
      const { trajectoryId, stepIndex, approved } = body;

      if (!trajectoryId || stepIndex === undefined) {
        return c.json(
          {
            error:
              "Missing required fields: trajectoryId, stepIndex",
          },
          400,
        );
      }

      // requestedInteraction.permission always expects interaction.permission,
      // including web/tool access requests. Keep the existing endpoint name
      // for compatibility with command and file permission clients.
      const payload = {
        cascadeId: id,
        interaction: {
          trajectoryId,
          stepIndex: Number(stepIndex),
          permission: {
            allow: !!approved,
          },
        },
      };
      const data = targetApp
        ? await rpcForConversation(
            "HandleCascadeUserInteraction",
            id,
            payload,
            undefined,
            false,
            targetApp,
          )
        : await rpcForConversation(
            "HandleCascadeUserInteraction",
            id,
            payload,
          );

      // Command approval/rejection unblocks the agent — wake WS polling
      conversationSignals.emit("activate", id);

      return c.json(data);
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  // ── Ask Question (Antigravity choice prompts) ──

  app.post("/api/conversations/:id/ask-question", async (c) => {
    const id = c.req.param("id");
    const targetApp = extractTargetAppDataDir(c);
    try {
      const body = await c.req.json();
      const { trajectoryId, stepIndex, responses, cancelled } = body;

      if (!trajectoryId || stepIndex === undefined) {
        return c.json(
          {
            error: "Missing required fields: trajectoryId, stepIndex",
          },
          400,
        );
      }

      const payload = {
        cascadeId: id,
        interaction: {
          trajectoryId,
          stepIndex: Number(stepIndex),
          askQuestion: {
            responses: Array.isArray(responses) ? responses : [],
            cancelled: !!cancelled,
          },
        },
      };
      const data = targetApp
        ? await rpcForConversation(
            "HandleCascadeUserInteraction",
            id,
            payload,
            undefined,
            false,
            targetApp,
          )
        : await rpcForConversation(
            "HandleCascadeUserInteraction",
            id,
            payload,
          );

      conversationSignals.emit("activate", id);

      return c.json(data);
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.post("/api/conversations/:id/revert", async (c) => {
    const id = c.req.param("id");
    const targetApp = extractTargetAppDataDir(c);
    try {
      return await runConversationMutation(id, async () => {
        const body = await c.req.json();
        const metadata = await getMetadata(true);

        const req: Record<string, unknown> = {
          cascadeId: id,
          stepIndex: body.stepIndex,
          metadata,
          ...(typeof body.conversationOnly === "boolean"
            ? { conversationOnly: body.conversationOnly }
            : {}),
        };

        const data = targetApp
          ? await rpcForConversation(
              "RevertToCascadeStep",
              id,
              req,
              undefined,
              false,
              targetApp,
            )
          : await rpcForConversation("RevertToCascadeStep", id, req);
        messageTracker.clearConversation(id);
        conversationSignals.emit("activate", id);
        return c.json(data);
      });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });
}
