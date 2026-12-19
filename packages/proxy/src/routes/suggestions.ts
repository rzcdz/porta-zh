/**
 * /api/suggestions/* routes — slash commands/skills/workflows and @ mentions
 */

import type { Hono } from "hono";
import { readdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import {
  extractTargetAppDataDir,
  discovery,
  rpc,
  rpcAny,
  normalizeWorkspaceId,
  uriToWorkspaceId,
} from "../routing.js";
import { handleRPCError } from "../errors.js";
import { extractConversationWorkspaces } from "../metadata.js";

export type SlashCategory = "command" | "workflow" | "skill";

export interface SlashSuggestion {
  name: string;
  description: string;
  category: SlashCategory;
  isBuiltin?: boolean;
}

export type MentionType = "file" | "folder" | "rule" | "mcp" | "conversation";

export interface MentionSuggestion {
  type: MentionType;
  label: string;
  insertText: string;
  detail?: string;
}

const BUILTIN_SLASH_COMMANDS: SlashSuggestion[] = [
  {
    name: "plan",
    description: "Plan carefully step-by-step before execution",
    category: "command",
    isBuiltin: true,
  },
  {
    name: "goal",
    description: "Run a thorough long-running task until fully achieved",
    category: "command",
    isBuiltin: true,
  },
  {
    name: "boost",
    description: "Deep thinking, strategic planning, and rigorous verification",
    category: "command",
    isBuiltin: true,
  },
  {
    name: "grill-me",
    description: "Align on a plan through an interactive interview",
    category: "command",
    isBuiltin: true,
  },
  {
    name: "teamwork",
    description: "Coordinate autonomous agents on a large project",
    category: "command",
    isBuiltin: true,
  },
  {
    name: "browser",
    description: "Browse the web or interact with web applications",
    category: "command",
    isBuiltin: true,
  },
  {
    name: "schedule",
    description: "Create a recurring scheduled task or one-time timer",
    category: "command",
    isBuiltin: true,
  },
  {
    name: "compact",
    description: "Compact or summarize conversation context",
    category: "command",
    isBuiltin: true,
  },
  {
    name: "learn",
    description: "Persist corrections or complex setups for future tasks",
    category: "command",
    isBuiltin: true,
  },
];

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".cache",
  "out",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  ".turbo",
  "target",
  ".Trash",
]);

const WORKSPACE_CACHE_TTL_MS = 30_000;
const MAX_WALK_ENTRIES = 2500;
const MAX_WALK_DEPTH = 6;

interface CachedEntry {
  type: "file" | "folder";
  relPath: string;
  name: string;
  depth: number;
}

const workspaceFileCache = new Map<
  string,
  { timestamp: number; entries: CachedEntry[] }
>();

function fileUriToLocalPath(fileUri: string): string | null {
  try {
    const url = new URL(fileUri);
    if (url.protocol !== "file:") return null;
    const pathname = decodeURIComponent(url.pathname);
    if (/^\/[A-Za-z]:/.test(pathname)) {
      return resolve(pathname.slice(1));
    }
    return resolve(pathname);
  } catch {
    return null;
  }
}

async function listKnownWorkspaceUris(targetApp?: string): Promise<string[]> {
  const instances = await discovery.getInstances(false, targetApp);
  const uris = new Set<string>();

  await Promise.allSettled(
    instances.map(async (inst) => {
      try {
        const data = (await rpc.call("GetWorkspaceInfos", {}, inst)) as {
          workspaceInfos?: { workspaceUri?: string }[];
        };
        for (const info of data.workspaceInfos ?? []) {
          if (info.workspaceUri) uris.add(info.workspaceUri);
        }
      } catch {
        // Fallback below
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
          for (const ws of extractConversationWorkspaces(summary)) {
            if (ws.workspaceFolderAbsoluteUri) {
              uris.add(ws.workspaceFolderAbsoluteUri);
            }
          }
        }
      } catch {
        // Ignore
      }
    }),
  );

  return Array.from(uris);
}

function normalizeUriKey(uri: string): string {
  return normalizeWorkspaceId(uriToWorkspaceId(uri)).replace(/\/+$/, "");
}

async function walkWorkspaceEntries(rootPath: string): Promise<CachedEntry[]> {
  const cached = workspaceFileCache.get(rootPath);
  const now = Date.now();
  if (cached && now - cached.timestamp < WORKSPACE_CACHE_TTL_MS) {
    return cached.entries;
  }

  const entries: CachedEntry[] = [];
  const queue: Array<{ dir: string; depth: number }> = [{ dir: rootPath, depth: 0 }];

  while (queue.length > 0 && entries.length < MAX_WALK_ENTRIES) {
    const { dir, depth } = queue.shift()!;
    let dirents;
    try {
      dirents = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    // Sort folders first, then alphabetically
    dirents.sort((a, b) => {
      const aDir = a.isDirectory() ? 0 : 1;
      const bDir = b.isDirectory() ? 0 : 1;
      return aDir - bDir || a.name.localeCompare(b.name);
    });

    for (const dirent of dirents) {
      if (entries.length >= MAX_WALK_ENTRIES) break;
      if (dirent.isDirectory() && IGNORED_DIRS.has(dirent.name)) continue;

      const fullPath = join(dir, dirent.name);
      const relPath = relative(rootPath, fullPath).replaceAll("\\", "/");
      if (!relPath || relPath.startsWith("..")) continue;

      if (dirent.isDirectory()) {
        entries.push({ type: "folder", relPath, name: dirent.name, depth });
        if (depth + 1 < MAX_WALK_DEPTH) {
          queue.push({ dir: fullPath, depth: depth + 1 });
        }
      } else if (dirent.isFile()) {
        entries.push({ type: "file", relPath, name: dirent.name, depth });
      }
    }
  }

  workspaceFileCache.set(rootPath, { timestamp: now, entries });
  return entries;
}

function scoreMatch(query: string, label: string, secondary = ""): number {
  const q = query.toLowerCase();
  const l = label.toLowerCase();
  const s = secondary.toLowerCase();

  if (l === q) return 100;
  if (l.startsWith(q)) return 85;
  if (l.includes(q)) return 70;
  if (s.includes(q)) return 50;
  return 0;
}

function quoteIfSpaces(value: string): string {
  return /\s/.test(value) ? `"${value}"` : value;
}

interface RawSkill {
  name?: string;
  description?: string;
  isBuiltin?: boolean;
}

interface RawWorkflow {
  name?: string;
  description?: string;
  title?: string;
  path?: string;
}

interface RawRule {
  title?: string;
  memoryId?: string;
  scope?: {
    projectScope?: {
      description?: string;
      filePath?: string;
    };
  };
}

interface RawMcpState {
  spec?: {
    serverName?: string;
  };
}

export function registerSuggestionRoutes(app: Hono): void {
  app.get("/api/suggestions/slash", async (c) => {
    try {
      const targetApp = extractTargetAppDataDir(c);
      const workspaceUri = c.req.query("workspaceUri")?.trim();
      const wsBody = workspaceUri ? { workspaceUris: [workspaceUri] } : {};

      const [skillsRes, workflowsRes] = await Promise.allSettled([
        rpcAny<{ skills?: RawSkill[] }>("GetAllSkills", wsBody, targetApp),
        rpcAny<{ workflows?: RawWorkflow[] }>("GetAllWorkflows", wsBody, targetApp),
      ]);

      const seen = new Set<string>();
      const items: SlashSuggestion[] = [];

      const push = (item: SlashSuggestion) => {
        const key = item.name.trim().toLowerCase();
        if (!key || seen.has(key)) return;
        seen.add(key);
        items.push(item);
      };

      for (const cmd of BUILTIN_SLASH_COMMANDS) {
        push(cmd);
      }

      if (workflowsRes.status === "fulfilled") {
        for (const wf of workflowsRes.value.workflows ?? []) {
          const name = wf.name?.trim() || wf.title?.trim() || "";
          if (!name) continue;
          push({
            name,
            description: wf.description?.trim() || "",
            category: "workflow",
          });
        }
      }

      if (skillsRes.status === "fulfilled") {
        for (const skill of skillsRes.value.skills ?? []) {
          const name = skill.name?.trim() || "";
          if (!name) continue;
          push({
            name,
            description: skill.description?.trim() || "",
            category: "skill",
            ...(skill.isBuiltin ? { isBuiltin: true } : {}),
          });
        }
      }

      return c.json({ items });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.get("/api/suggestions/mentions", async (c) => {
    try {
      const targetApp = extractTargetAppDataDir(c);
      const workspaceUri = c.req.query("workspaceUri")?.trim();
      const query = (c.req.query("q") ?? "").trim();
      const rawLimit = Number(c.req.query("limit") ?? 30);
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(50, Math.floor(rawLimit)))
        : 30;

      const wsBody = workspaceUri ? { workspaceUris: [workspaceUri] } : {};

      const [knownUrisRes, rulesRes, mcpRes, convsRes] = await Promise.allSettled([
        workspaceUri ? listKnownWorkspaceUris(targetApp) : Promise.resolve([]),
        rpcAny<{ memories?: RawRule[] }>("GetAllRules", wsBody, targetApp),
        rpcAny<{ states?: RawMcpState[] }>("GetMcpServerStates", {}, targetApp),
        rpcAny<{ trajectorySummaries?: Record<string, Record<string, unknown>> }>(
          "GetAllCascadeTrajectories",
          {},
          targetApp,
        ),
      ]);

      let fsEntries: CachedEntry[] = [];
      if (workspaceUri && knownUrisRes.status === "fulfilled") {
        const requestedKey = normalizeUriKey(workspaceUri);
        const matchedUri = knownUrisRes.value.find(
          (uri) => normalizeUriKey(uri) === requestedKey,
        );
        if (matchedUri) {
          const localRoot = fileUriToLocalPath(matchedUri);
          if (localRoot) {
            fsEntries = await walkWorkspaceEntries(localRoot);
          }
        }
      }

      const ruleItems: MentionSuggestion[] = [];
      if (rulesRes.status === "fulfilled") {
        for (const rule of rulesRes.value.memories ?? []) {
          const title =
            rule.title?.trim() ||
            rule.scope?.projectScope?.filePath?.trim() ||
            "";
          if (!title) continue;
          ruleItems.push({
            type: "rule",
            label: title,
            insertText: `@${quoteIfSpaces(title)} `,
            ...(rule.scope?.projectScope?.description
              ? { detail: rule.scope.projectScope.description }
              : {}),
          });
        }
      }

      const mcpItems: MentionSuggestion[] = [];
      if (mcpRes.status === "fulfilled") {
        for (const state of mcpRes.value.states ?? []) {
          const serverName = state.spec?.serverName?.trim();
          if (!serverName) continue;
          mcpItems.push({
            type: "mcp",
            label: serverName,
            insertText: `@${quoteIfSpaces(serverName)} `,
          });
        }
      }

      const convItems: MentionSuggestion[] = [];
      if (convsRes.status === "fulfilled") {
        const entries = Object.entries(convsRes.value.trajectorySummaries ?? {});
        entries.sort(([, a], [, b]) => {
          const aTime =
            typeof a.lastModifiedTime === "string"
              ? Date.parse(a.lastModifiedTime) || 0
              : 0;
          const bTime =
            typeof b.lastModifiedTime === "string"
              ? Date.parse(b.lastModifiedTime) || 0
              : 0;
          return bTime - aTime;
        });
        for (const [id, summary] of entries.slice(0, 20)) {
          const title =
            typeof summary.summary === "string" && summary.summary.trim()
              ? summary.summary.trim()
              : id.slice(0, 8);
          convItems.push({
            type: "conversation",
            label: title,
            insertText: `@${quoteIfSpaces(title)} `,
            detail: id.slice(0, 8),
          });
        }
      }

      if (!query) {
        const topFs = fsEntries
          .filter((e) => e.depth <= 1)
          .slice(0, 12)
          .map<MentionSuggestion>((e) => ({
            type: e.type,
            label: e.name,
            insertText: `@${quoteIfSpaces(e.relPath)} `,
            detail: e.relPath,
          }));
        const items = [
          ...topFs,
          ...ruleItems.slice(0, 5),
          ...mcpItems.slice(0, 5),
          ...convItems.slice(0, 6),
        ].slice(0, limit);
        return c.json({ items });
      }

      const scored: Array<{ score: number; item: MentionSuggestion }> = [];

      for (const e of fsEntries) {
        const s = scoreMatch(query, e.name, e.relPath);
        if (s > 0) {
          scored.push({
            score: s + (e.depth === 0 ? 5 : 0),
            item: {
              type: e.type,
              label: e.name,
              insertText: `@${quoteIfSpaces(e.relPath)} `,
              detail: e.relPath,
            },
          });
        }
      }

      for (const item of [...ruleItems, ...mcpItems, ...convItems]) {
        const s = scoreMatch(query, item.label, item.detail ?? "");
        if (s > 0) {
          scored.push({ score: s, item });
        }
      }

      scored.sort(
        (a, b) =>
          b.score - a.score || a.item.label.localeCompare(b.item.label),
      );

      return c.json({ items: scored.slice(0, limit).map((x) => x.item) });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });
}
