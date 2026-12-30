const API_BASE = import.meta.env.VITE_API_BASE ?? "";

function previewBody(text: string): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= 120) return singleLine;
  return `${singleLine.slice(0, 117)}...`;
}

function getTargetAppHeader(): string | undefined {
  try {
    const raw = localStorage.getItem("porta:settings");
    if (!raw) return undefined;
    const settings = JSON.parse(raw);
    if (settings.targetApp && settings.targetApp !== "all") {
      return settings.targetApp;
    }
  } catch {
    // Ignore error
  }
  return undefined;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const targetApp = getTargetAppHeader();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(targetApp ? { "x-porta-target-app": targetApp } : {}),
    ...((options.headers as Record<string, string>) ?? {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    cache: "no-store",
    ...options,
    headers,
  });

  if (!res.ok) {
    const body = await res.text();
    let msg: string;
    try {
      msg = JSON.parse(body).error ?? body;
    } catch {
      msg = body;
    }
    throw new Error(`API ${res.status}: ${msg}`);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("json")) {
    const body = previewBody(await res.text());
    throw new Error(
      `API returned non-JSON for ${path}: ${body || "<empty response>"}`,
    );
  }

  return res.json();
}

export const api = {
  health: () => request<import("../types").HealthResponse>("/api/health"),

  conversations: () =>
    request<import("../types").ConversationsResponse>("/api/conversations"),

  getConversation: (cascadeId: string) =>
    request<import("../types").ConversationDetail>(
      `/api/conversations/${cascadeId}`,
    ),

  /** Fetch steps with optional limit or tail. Returns { steps, offset, stepCount? }. */
  getSteps: (cascadeId: string, offset?: number, limit?: number, tail?: number) => {
    const params = new URLSearchParams();
    if (offset !== undefined) params.set("offset", String(offset));
    if (limit !== undefined) params.set("limit", String(limit));
    if (tail !== undefined) params.set("tail", String(tail));
    return request<import("../types").StepsPageResponse>(
      `/api/conversations/${cascadeId}/steps?${params}`,
    );
  },

  getWorkspaces: () =>
    request<{
      workspaceInfos?: { workspaceUri: string; gitRootUri?: string }[];
    }>("/api/workspaces"),

  startConversation: (
    workspaceUri?: string,
    fileAccessGranted = false,
    options?: { projectId?: string; noProject?: boolean },
  ) =>
    request<{ cascadeId: string; projectId?: string }>("/api/conversations", {
      method: "POST",
      body: JSON.stringify({
        ...(workspaceUri ? { workspaceFolderAbsoluteUri: workspaceUri } : {}),
        ...(options?.projectId ? { projectId: options.projectId } : {}),
        ...(options?.noProject ? { noProject: true } : {}),
        fileAccessGranted,
      }),
    }),

  sendMessage: (
    cascadeId: string,
    items: unknown[],
    clientMessageId?: string,
    model?: string,
    media?: Array<{ mimeType: string; inlineData: string }>,
    plannerType?: string,
    fileAccessGranted = false,
  ) =>
    request(`/api/conversations/${cascadeId}/messages`, {
      method: "POST",
      body: JSON.stringify({
        items,
        clientMessageId,
        model,
        media,
        plannerType,
        fileAccessGranted,
      }),
    }),

  stop: (cascadeId: string) =>
    request(`/api/conversations/${cascadeId}/stop`, { method: "POST" }),

  filePermission: (
    cascadeId: string,
    trajectoryId: string,
    stepIndex: number,
    allow: boolean,
    scope: number,
    absolutePathUri: string,
  ) =>
    request(`/api/conversations/${cascadeId}/file-permission`, {
      method: "POST",
      body: JSON.stringify({
        trajectoryId,
        stepIndex,
        allow,
        scope,
        absolutePathUri,
      }),
    }),

  commandAction: (
    cascadeId: string,
    trajectoryId: string,
    stepIndex: number,
    approved: boolean,
  ) =>
    request(`/api/conversations/${cascadeId}/command-action`, {
      method: "POST",
      body: JSON.stringify({
        trajectoryId,
        stepIndex,
        approved,
      }),
    }),

  askQuestion: (
    cascadeId: string,
    trajectoryId: string,
    stepIndex: number,
    responses: import("../types").AskQuestionEntry[],
    cancelled = false,
  ) =>
    request(`/api/conversations/${cascadeId}/ask-question`, {
      method: "POST",
      body: JSON.stringify({
        trajectoryId,
        stepIndex,
        responses,
        cancelled,
      }),
    }),

  revert: (
    cascadeId: string,
    stepIndex: number,
    model?: string,
    conversationOnly?: boolean,
  ) =>
    request(`/api/conversations/${cascadeId}/revert`, {
      method: "POST",
      body: JSON.stringify({
        stepIndex,
        model,
        ...(typeof conversationOnly === "boolean" ? { conversationOnly } : {}),
      }),
    }),

  deleteConversation: (cascadeId: string) =>
    request(`/api/conversations/${cascadeId}`, { method: "DELETE" }),

  createProject: (payload: {
    name?: string;
    folderPath?: string;
    folderUri?: string;
  }) =>
    request<import("../types").ProjectInfo>("/api/projects", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  browseProjectDirs: (path?: string) => {
    const params = new URLSearchParams();
    if (path) params.set("path", path);
    const qs = params.toString();
    return request<{
      path: string | null;
      parentPath: string | null;
      entries: Array<{ name: string; path: string }>;
    }>(`/api/projects/browse${qs ? `?${qs}` : ""}`);
  },

  deleteProject: (projectId: string) =>
    request<{ deleted: boolean; id: string }>(
      `/api/projects/${encodeURIComponent(projectId)}`,
      { method: "DELETE" },
    ),

  batchDelete: (payload: {
    projectIds?: string[];
    conversationIds?: string[];
  }) =>
    request<import("../types").BatchDeleteResult>("/api/batch-delete", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateConversation: (
    cascadeId: string,
    patch: {
      title?: string;
      archived?: boolean;
      pinned?: boolean;
      permissionPreset?: import("../types").PermissionPreset;
    },
  ) =>
    request(`/api/conversations/${encodeURIComponent(cascadeId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  models: () =>
    request<{
      clientModelConfigs: Array<{
        label: string;
        modelOrAlias: { model: string };
        modelId?: string;
        supportsImages: boolean;
        isRecommended: boolean;
        quotaInfo?: { remainingFraction: number; resetTime?: string };
      }>;
      defaultOverrideModelConfig?: { modelOrAlias: { model: string } };
      desktopDefaultModel?: string;
      deprecatedModelReplacements?: Record<
        string,
        import("../types").DeprecatedModelReplacement
      >;
    }>("/api/models"),

  quota: () => request<import("../types").QuotaResponse>("/api/quota"),

  rpc: (method: string, body: Record<string, unknown> = {}) =>
    request(`/api/rpc/${method}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  search: (query: string) =>
    request<{
      query: string;
      results: {
        id: string;
        title: string;
        snippets: string[];
        matchCount: number;
      }[];
      totalConversations: number;
      elapsedMs: number;
    }>(`/api/search?q=${encodeURIComponent(query)}`),

  slashSuggestions: (workspaceUri?: string) => {
    const params = new URLSearchParams();
    if (workspaceUri) params.set("workspaceUri", workspaceUri);
    const qs = params.toString();
    return request<{ items: import("../types").SlashSuggestion[] }>(
      `/api/suggestions/slash${qs ? `?${qs}` : ""}`,
    );
  },

  mentionSuggestions: (workspaceUri?: string, query = "", limit = 30) => {
    const params = new URLSearchParams();
    if (workspaceUri) params.set("workspaceUri", workspaceUri);
    if (query) params.set("q", query);
    params.set("limit", String(limit));
    return request<{ items: import("../types").MentionSuggestion[] }>(
      `/api/suggestions/mentions?${params}`,
    );
  },

  conversationTokens: (cascadeId: string) =>
    request<import("../types").ConversationTokenStats>(
      `/api/tokens/conversations/${encodeURIComponent(cascadeId)}`,
    ),

  tokenUsage: () =>
    request<import("../types").TokenUsageSummary>("/api/tokens/usage"),

  translate: (text: string, targetLang = "zh-CN") =>
    request<{
      translated: string;
      cached?: boolean;
      skipped?: boolean;
      provider?: string;
    }>("/api/translate", {
      method: "POST",
      body: JSON.stringify({ text, targetLang }),
    }),

  automations: () =>
    request<import("../types").AutomationsResponse>("/api/automations"),

  runAutomation: (
    id: string,
    kind: import("../types").AutomationKind = "sidecar",
  ) =>
    request<{ ok: boolean; id: string; action: string }>(
      `/api/automations/${encodeURIComponent(id)}/run`,
      {
        method: "POST",
        body: JSON.stringify({ kind }),
      },
    ),

  toggleAutomation: (
    id: string,
    enabled: boolean,
    kind: import("../types").AutomationKind = "sidecar",
  ) =>
    request<{
      ok: boolean;
      id: string;
      enabled: boolean;
      status?: string;
      nextRunAt?: string | null;
    }>(
      `/api/automations/${encodeURIComponent(id)}/toggle`,
      {
        method: "POST",
        body: JSON.stringify({ enabled, kind }),
      },
    ),

  deleteAutomation: (
    id: string,
    kind: import("../types").AutomationKind = "sidecar",
  ) =>
    request<{ deleted: boolean; id: string }>(
      `/api/automations/${encodeURIComponent(id)}?kind=${encodeURIComponent(kind)}`,
      {
        method: "DELETE",
      },
    ),
};
