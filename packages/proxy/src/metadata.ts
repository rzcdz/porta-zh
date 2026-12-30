/**
 * Shared metadata and disk-scanning utilities for the proxy.
 */

import { readdir, stat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

export interface ConversationWorkspaceMetadata {
  workspaceFolderAbsoluteUri?: string;
  gitRootAbsoluteUri?: string;
  repository?: {
    computedName?: string;
    gitOriginUrl?: string;
  };
  branchName?: string;
}

const KNOWN_APP_DATA_DIRS = ["antigravity", "antigravity-ide", "antigravity-cli"] as const;

function conversationDirForAppDataDir(appDataDir: string): string {
  return join(homedir(), ".gemini", appDataDir, "conversations");
}

const CONVERSATIONS_DIRS = KNOWN_APP_DATA_DIRS.map(conversationDirForAppDataDir);

const CONVERSATION_EXTENSIONS = [".pb", ".db"] as const;

function conversationIdFromFilename(file: string): string | undefined {
  const extension = CONVERSATION_EXTENSIONS.find((ext) => file.endsWith(ext));
  return extension ? file.slice(0, -extension.length) : undefined;
}

/**
 * Build the metadata object that the LS requires on write RPCs.
 * Mirrors what the VS Code extension sends via MetadataProvider.
 */
export async function getMetadata(
  fileAccessGranted = false,
): Promise<Record<string, unknown>> {
  const meta: Record<string, unknown> = {
    ideName: "porta",
    ideVersion: "0.1.0",
    extensionVersion: "0.1.0",
  };
  if (fileAccessGranted) {
    meta.allowFileAccess = true;
    meta.allWorkspaceTrustGranted = true;
  }
  return meta;
}

/** Scan disk for conversation files not loaded in memory */
export async function scanDiskConversations(
  conversationsDirs: string | string[] = CONVERSATIONS_DIRS,
): Promise<
  { id: string; mtime: string }[]
> {
  const dirs = Array.isArray(conversationsDirs)
    ? conversationsDirs
    : [conversationsDirs];
  const results = new Map<string, { id: string; mtime: string }>();

  for (const conversationsDir of dirs) {
    try {
      const files = await readdir(conversationsDir);
      for (const file of files) {
        const id = conversationIdFromFilename(file);
        if (!id) continue;
        try {
          const s = await stat(join(conversationsDir, file));
          const mtime = s.mtime.toISOString();
          const existing = results.get(id);
          if (!existing || existing.mtime < mtime) {
            results.set(id, { id, mtime });
          }
        } catch {
          results.set(id, { id, mtime: new Date().toISOString() });
        }
      }
    } catch {
      // Conversation dir missing or unreadable
    }
  }

  return [...results.values()];
}

export function conversationDirsForAppDataDirs(
  appDataDirs: Iterable<string | undefined>,
): string[] {
  const known = new Set<string>(KNOWN_APP_DATA_DIRS);
  const dirs = new Set<string>();

  for (const appDataDir of appDataDirs) {
    if (appDataDir && known.has(appDataDir)) {
      dirs.add(conversationDirForAppDataDir(appDataDir));
    }
  }

  return [...dirs];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function workspaceArray(value: unknown): ConversationWorkspaceMetadata[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((workspace) => ({
    ...(typeof workspace.workspaceFolderAbsoluteUri === "string"
      ? { workspaceFolderAbsoluteUri: workspace.workspaceFolderAbsoluteUri }
      : {}),
    ...(typeof workspace.gitRootAbsoluteUri === "string"
      ? { gitRootAbsoluteUri: workspace.gitRootAbsoluteUri }
      : {}),
    ...(isRecord(workspace.repository)
      ? {
          repository: {
            ...(typeof workspace.repository.computedName === "string"
              ? { computedName: workspace.repository.computedName }
              : {}),
            ...(typeof workspace.repository.gitOriginUrl === "string"
              ? { gitOriginUrl: workspace.repository.gitOriginUrl }
              : {}),
          },
        }
      : {}),
    ...(typeof workspace.branchName === "string"
      ? { branchName: workspace.branchName }
      : {}),
  }));
}

/**
 * Extract workspace metadata from a conversation summary.
 *
 * Antigravity 1.x exposed this at `summary.workspaces`. Antigravity 2.x still
 * exposes that for loaded conversations, but also mirrors it under
 * `summary.trajectoryMetadata.workspaces` and may only expose URI strings in
 * `summary.trajectoryMetadata.workspaceUris`.
 */
export function extractConversationWorkspaces(
  summary: unknown,
): ConversationWorkspaceMetadata[] {
  if (!isRecord(summary)) return [];

  const topLevel = workspaceArray(summary.workspaces);
  if (topLevel.length > 0) return topLevel;

  const trajectoryMetadata = summary.trajectoryMetadata;
  if (!isRecord(trajectoryMetadata)) return [];

  const metadataWorkspaces = workspaceArray(trajectoryMetadata.workspaces);
  if (metadataWorkspaces.length > 0) return metadataWorkspaces;

  if (!Array.isArray(trajectoryMetadata.workspaceUris)) return [];
  return trajectoryMetadata.workspaceUris
    .filter((uri): uri is string => typeof uri === "string")
    .map((uri) => ({ workspaceFolderAbsoluteUri: uri }));
}

export function getPrimaryWorkspaceUri(summary: unknown): string | undefined {
  return extractConversationWorkspaces(summary)[0]?.workspaceFolderAbsoluteUri;
}

export function withNormalizedConversationWorkspaces<T extends Record<string, unknown>>(
  summary: T,
): T {
  if (Array.isArray(summary.workspaces) && summary.workspaces.length > 0) {
    return summary;
  }

  const workspaces = extractConversationWorkspaces(summary);
  if (workspaces.length === 0) return summary;
  return { ...summary, workspaces };
}

function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export interface ProjectInfo {
  id: string;
  name: string;
  folderUris: string[];
  isSidecar: boolean;
  permissionPreset?: string;
}

const VALID_PERMISSION_PRESETS = new Set([
  "AGENT_PERMISSION_PRESET_REQUEST_REVIEW",
  "AGENT_PERMISSION_PRESET_AUTO",
  "AGENT_PERMISSION_PRESET_TURBO",
]);

function normalizePermissionPreset(value: unknown): string | undefined {
  if (typeof value === "string" && VALID_PERMISSION_PRESETS.has(value)) {
    return value;
  }
  return undefined;
}

const LAST_SELECTED_MODEL_RE =
  /^\s*last_selected_agent_model:\s*"?([A-Za-z0-9_.-]+)"?\s*$/m;

export function parseLastSelectedAgentModel(pbtxt: string): string | undefined {
  const match = LAST_SELECTED_MODEL_RE.exec(pbtxt);
  const value = match?.[1]?.trim();
  return value ? value : undefined;
}

export async function getDesktopLastSelectedModel(
  targetApp?: string,
  baseGeminiDir?: string,
): Promise<string | undefined> {
  const known = new Set<string>(KNOWN_APP_DATA_DIRS);
  const candidateDirs =
    targetApp && known.has(targetApp)
      ? [targetApp]
      : ["antigravity", "antigravity-ide"];
  const geminiDir = baseGeminiDir ?? join(homedir(), ".gemini");

  for (const dir of candidateDirs) {
    const statePath = join(geminiDir, dir, "antigravity_state.pbtxt");
    try {
      const content = await readFile(statePath, "utf8");
      const model = parseLastSelectedAgentModel(content);
      if (model) return model;
    } catch {
      // State file missing or unreadable
    }
  }
  return undefined;
}

export async function getDesktopDefaultPermissionPreset(): Promise<
  string | undefined
> {
  const configPath = join(homedir(), ".gemini", "config", "config.json");
  try {
    const content = await readFile(configPath, "utf8");
    const data = JSON.parse(content) as Record<string, unknown>;
    const userSettings = isRecord(data.userSettings)
      ? data.userSettings
      : undefined;
    return normalizePermissionPreset(userSettings?.permissionPreset);
  } catch {
    return undefined;
  }
}

export async function getProjects(
  options: { includeSidecars?: boolean } = {},
): Promise<ProjectInfo[]> {
  const { includeSidecars = false } = options;
  const projects: ProjectInfo[] = [];
  const projectsDir = join(homedir(), ".gemini", "config", "projects");
  try {
    const files = await readdir(projectsDir);
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try {
        const content = await readFile(join(projectsDir, file), "utf8");
        const data = JSON.parse(content) as Record<string, unknown>;
        const id = typeof data.id === "string" ? data.id.trim() : "";
        const name =
          typeof data.name === "string" ? safeDecodeUriComponent(data.name) : "";
        if (!id || !name) continue;
        const isSidecar = Boolean(data.sidecar);
        if (isSidecar && !includeSidecars) continue;
        const resources = (data.projectResources as Record<string, unknown> | undefined)
          ?.resources;
        const folderUris = Array.isArray(resources)
          ? resources
              .filter(isRecord)
              .map((r) => r.folderUri)
              .filter((uri): uri is string => typeof uri === "string" && uri.length > 0)
          : [];
        const settings = isRecord(data.settings) ? data.settings : undefined;
        const permissionPreset = normalizePermissionPreset(
          settings?.permissionPreset,
        );
        projects.push({
          id,
          name,
          folderUris,
          isSidecar,
          ...(permissionPreset ? { permissionPreset } : {}),
        });
      } catch {
        // ignore invalid json
      }
    }
  } catch {
    // projects dir missing or unreadable
  }
  projects.sort((a, b) => a.name.localeCompare(b.name));
  return projects;
}

export async function getProjectNameMap(): Promise<Map<string, string>> {
  const projects = await getProjects({ includeSidecars: true });
  const map = new Map<string, string>();
  for (const project of projects) {
    map.set(project.id, project.name);
  }
  return map;
}
