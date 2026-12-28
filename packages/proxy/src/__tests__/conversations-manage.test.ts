import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LSInstance } from "../discovery.js";
import { CONVERSATION_SERVICE_PREFIX } from "../rpc.js";

const mockGetInstances = vi.fn<() => Promise<LSInstance[]>>();
const mockRpcCall = vi.fn();
const mockRpcCallService = vi.fn();
const mockRpcForConversation = vi.fn();
const mockScanDiskConversations = vi.fn<
  () => Promise<{ id: string; mtime: string }[]>
>();

const conversationAffinity = new Map<string, string>();
const conversationInstanceAffinity = new Map<string, LSInstance>();

vi.mock("../routing.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    discovery: {
      getInstances: mockGetInstances,
      getInstance: async () => (await mockGetInstances())[0] ?? null,
    },
    rpc: {
      call: mockRpcCall,
      callService: mockRpcCallService,
    },
    rpcForConversation: mockRpcForConversation,
    getStepCount: vi.fn(),
    conversationAffinity,
    conversationInstanceAffinity,
  };
});

vi.mock("../metadata.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    scanDiskConversations: mockScanDiskConversations,
    getProjectNameMap: async () =>
      new Map([
        ["proj-1", "DemoProject"],
        ["proj-sidecar", "agy-capsule/agy_capsule"],
      ]),
    getProjects: async (opts?: { includeSidecars?: boolean }) => {
      const all = [
        {
          id: "proj-1",
          name: "DemoProject",
          folderUris: ["file:///d%3A/DemoProject"],
          isSidecar: false,
        },
        {
          id: "proj-sidecar",
          name: "agy-capsule/agy_capsule",
          folderUris: [],
          isSidecar: true,
        },
      ];
      return opts?.includeSidecars ? all : all.filter((p) => !p.isSidecar);
    },
  };
});

const { registerConversationRoutes } = await import(
  "../routes/conversations.js"
);

function makeApp() {
  const hono = new Hono();
  registerConversationRoutes(hono);
  return hono;
}

const ls: LSInstance = {
  pid: 42,
  httpsPort: 55247,
  httpPort: 0,
  lspPort: 0,
  csrfToken: "csrf",
  source: "daemon",
};

describe("conversation management routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    conversationAffinity.clear();
    conversationInstanceAffinity.clear();
    mockGetInstances.mockResolvedValue([ls]);
    mockScanDiskConversations.mockResolvedValue([]);
  });

  it("enriches GET /api/conversations with annotations, promptSummary, and archived-only entries", async () => {
    mockRpcCall.mockResolvedValue({
      trajectorySummaries: {
        "c-active": {
          summary: "Greeting and Hello",
          stepCount: 4,
          lastModifiedTime: "2026-12-19T08:00:00Z",
          status: "CASCADE_RUN_STATUS_IDLE",
          workspaces: [],
        },
      },
    });
    mockRpcCallService.mockResolvedValue({
      conversations: [
        {
          id: "c-active",
          annotations: { title: "Greeting and Hello", pinned: true, archived: false },
          state: { summary: "帮我查一下港股走势", runState: "RUN_STATE_IDLE" },
        },
        {
          id: "c-archived",
          metadata: { projectId: "proj-1", createTime: "2026-12-18T00:00:00Z" },
          annotations: { title: "Old Task", archived: true, pinned: false },
          state: {
            summary: "旧任务记录",
            runState: "RUN_STATE_IDLE",
            updateTime: "2026-12-18T02:00:00Z",
          },
        },
      ],
    });

    const res = await makeApp().request("/api/conversations");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      trajectorySummaries: Record<string, Record<string, unknown>>;
      projects: { id: string; name: string; folderUris: string[] }[];
    };

    expect(mockRpcCallService).toHaveBeenCalledWith(
      CONVERSATION_SERVICE_PREFIX,
      "ListConversations",
      { pageSize: 100, includeArchived: true },
      ls,
    );
    expect(body.trajectorySummaries["c-active"].pinned).toBe(true);
    expect(body.trajectorySummaries["c-active"].archived).toBe(false);
    expect(body.trajectorySummaries["c-active"].projectId).toBeUndefined();
    expect(body.trajectorySummaries["c-active"].projectName).toBeUndefined();
    expect(body.trajectorySummaries["c-active"].promptSummary).toBe(
      "帮我查一下港股走势",
    );
    expect(body.trajectorySummaries["c-archived"]).toMatchObject({
      summary: "Old Task",
      promptSummary: "旧任务记录",
      archived: true,
      pinned: false,
      projectId: "proj-1",
      projectName: "DemoProject",
    });
    expect(body.projects).toEqual([
      {
        id: "proj-1",
        name: "DemoProject",
        folderUris: ["file:///d%3A/DemoProject"],
      },
    ]);
  });

  it("clears stale projectId/projectName when ListConversations omits projectId", async () => {
    mockRpcCall.mockResolvedValue({
      trajectorySummaries: {
        "c-stale": {
          summary: "Stale Project",
          stepCount: 2,
          lastModifiedTime: "2026-12-19T08:00:00Z",
          status: "CASCADE_RUN_STATUS_IDLE",
          projectName: "DemoProject",
          trajectoryMetadata: { projectId: "proj-1" },
          workspaces: [{ workspaceFolderAbsoluteUri: "file:///d:/DemoProject" }],
        },
      },
    });
    mockRpcCallService.mockResolvedValue({
      conversations: [
        {
          id: "c-stale",
          metadata: {},
          annotations: {},
          state: { runState: "RUN_STATE_IDLE" },
        },
      ],
    });

    const res = await makeApp().request("/api/conversations");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      trajectorySummaries: Record<string, Record<string, unknown>>;
    };
    expect(body.trajectorySummaries["c-stale"].projectId).toBeUndefined();
    expect(body.trajectorySummaries["c-stale"].projectName).toBeUndefined();
  });

  it("creates conversation in a desktop project via CreateConversation when projectId is supplied", async () => {
    mockRpcCallService.mockResolvedValueOnce({
      conversation: { id: "c-new-proj" },
    });

    const res = await makeApp().request("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: "proj-1", fileAccessGranted: true }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toEqual({ cascadeId: "c-new-proj", projectId: "proj-1" });
    expect(mockRpcCallService).toHaveBeenCalledWith(
      CONVERSATION_SERVICE_PREFIX,
      "CreateConversation",
      { projectId: "proj-1" },
      ls,
    );
    expect(mockRpcCall).not.toHaveBeenCalled();
  });

  it("skips auto-injecting workspaceUri when noProject is true", async () => {
    mockRpcCall.mockResolvedValueOnce({ cascadeId: "c-standalone" });

    const res = await makeApp().request("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ noProject: true, fileAccessGranted: true }),
    });
    expect(res.status).toBe(201);
    expect(mockRpcCall).toHaveBeenCalledWith(
      "StartCascade",
      expect.not.objectContaining({
        workspaceFolderAbsoluteUri: expect.anything(),
      }),
      ls,
    );
  });

  it("updates annotations via PATCH /api/conversations/:id and rejects invalid payloads", async () => {
    mockRpcCallService.mockResolvedValue({ conversation: { id: "c-1" } });

    const badEmpty = await makeApp().request("/api/conversations/c-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(badEmpty.status).toBe(400);

    const badTitle = await makeApp().request("/api/conversations/c-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "   " }),
    });
    expect(badTitle.status).toBe(400);

    const ok = await makeApp().request("/api/conversations/c-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "  新标题  ",
        pinned: true,
        archived: false,
      }),
    });
    expect(ok.status).toBe(200);
    expect(mockRpcCallService).toHaveBeenCalledWith(
      CONVERSATION_SERVICE_PREFIX,
      "UpdateConversation",
      {
        conversationId: "c-1",
        annotations: { title: "新标题", pinned: true, archived: false },
      },
      ls,
    );
  });

  it("updates permissionPreset via UpdateConversationAnnotations with mergeAnnotations", async () => {
    mockRpcForConversation.mockResolvedValueOnce({});

    const bad = await makeApp().request("/api/conversations/c-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ permissionPreset: "INVALID_MODE" }),
    });
    expect(bad.status).toBe(400);

    const ok = await makeApp().request("/api/conversations/c-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        permissionPreset: "AGENT_PERMISSION_PRESET_TURBO",
      }),
    });
    expect(ok.status).toBe(200);
    expect(mockRpcForConversation).toHaveBeenCalledWith(
      "UpdateConversationAnnotations",
      "c-1",
      {
        cascadeIds: ["c-1"],
        annotations: { permissionPreset: "AGENT_PERMISSION_PRESET_TURBO" },
        mergeAnnotations: true,
      },
    );
  });

  it("falls back to ConversationService DeleteConversation when DeleteCascadeTrajectory fails", async () => {
    mockRpcForConversation.mockRejectedValueOnce(new Error("unsupported"));
    mockRpcCallService.mockResolvedValueOnce({});

    const res = await makeApp().request("/api/conversations/c-del", {
      method: "DELETE",
    });
    expect(res.status).toBe(200);
    expect(mockRpcCallService).toHaveBeenCalledWith(
      CONVERSATION_SERVICE_PREFIX,
      "DeleteConversation",
      { conversationId: "c-del" },
      ls,
    );
  });

  it("deletes a desktop project via DELETE /api/projects/:id using DeleteProject RPC", async () => {
    mockRpcCall.mockResolvedValueOnce({});

    const res = await makeApp().request("/api/projects/proj-1", {
      method: "DELETE",
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      deleted: true,
      id: "proj-1",
    });
    expect(mockRpcCall).toHaveBeenCalledWith(
      "DeleteProject",
      { id: "proj-1" },
      ls,
    );
  });

  it("returns 503 when deleting a project with no LS instance and prefers unscoped hub LS", async () => {
    mockGetInstances.mockResolvedValueOnce([]);
    const noLs = await makeApp().request("/api/projects/proj-1", {
      method: "DELETE",
    });
    expect(noLs.status).toBe(503);

    const scopedLs: LSInstance = {
      ...ls,
      pid: 100,
      httpsPort: 50001,
      workspaceId: "file_d_Googlework",
    };
    const hubLs: LSInstance = {
      ...ls,
      pid: 101,
      httpsPort: 50002,
      workspaceId: undefined,
    };
    mockGetInstances.mockResolvedValueOnce([scopedLs, hubLs]);
    mockRpcCall.mockResolvedValueOnce({});

    const ok = await makeApp().request("/api/projects/proj-1", {
      method: "DELETE",
    });
    expect(ok.status).toBe(200);
    expect(mockRpcCall).toHaveBeenCalledWith(
      "DeleteProject",
      { id: "proj-1" },
      hubLs,
    );
  });

  it("validates empty payloads and missing LS on POST /api/batch-delete", async () => {
    const emptyRes = await makeApp().request("/api/batch-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectIds: [], conversationIds: ["   "] }),
    });
    expect(emptyRes.status).toBe(400);

    mockGetInstances.mockResolvedValueOnce([]);
    const noLs = await makeApp().request("/api/batch-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectIds: ["proj-1"] }),
    });
    expect(noLs.status).toBe(503);
  });

  it("deletes conversations before projects and deduplicates IDs in POST /api/batch-delete", async () => {
    const callOrder: string[] = [];
    mockRpcForConversation.mockImplementation(async (method, id) => {
      callOrder.push(`${method}:${id}`);
      return {};
    });
    mockRpcCall.mockImplementation(async (method, body) => {
      callOrder.push(`${method}:${(body as { id: string }).id}`);
      return {};
    });

    const res = await makeApp().request("/api/batch-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectIds: ["proj-1", "proj-1"],
        conversationIds: ["c-1", "c-2", "c-1"],
      }),
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      deletedConversationIds: ["c-1", "c-2"],
      deletedProjectIds: ["proj-1"],
      failed: [],
    });
    expect(callOrder).toEqual([
      "DeleteCascadeTrajectory:c-1",
      "DeleteCascadeTrajectory:c-2",
      "DeleteProject:proj-1",
    ]);
  });

  it("reports partial failures cleanly in POST /api/batch-delete", async () => {
    mockRpcForConversation.mockImplementation(async (_method, id) => {
      if (id === "c-bad") throw new Error("conv failed");
      return {};
    });
    mockRpcCallService.mockRejectedValueOnce(new Error("fallback failed"));
    mockRpcCall.mockImplementation(async (_method, body) => {
      if ((body as { id: string }).id === "p-bad") {
        throw new Error("proj failed");
      }
      return {};
    });

    const res = await makeApp().request("/api/batch-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationIds: ["c-ok", "c-bad"],
        projectIds: ["p-ok", "p-bad"],
      }),
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      deletedConversationIds: ["c-ok"],
      deletedProjectIds: ["p-ok"],
      failed: [
        { kind: "conversation", id: "c-bad", error: "conv failed" },
        { kind: "project", id: "p-bad", error: "proj failed" },
      ],
    });
  });

  it("creates a desktop project via POST /api/projects using CreateProject RPC", async () => {
    mockRpcCall.mockResolvedValueOnce({});

    const bad = await makeApp().request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(bad.status).toBe(400);

    const res = await makeApp().request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "My Mobile Project",
        folderPath: "D:\\Projects\\my-app",
      }),
    });
    expect(res.status).toBe(201);
    const created = (await res.json()) as {
      id: string;
      name: string;
      folderUris: string[];
    };
    expect(created.id).toBeTruthy();
    expect(created.name).toBe("My Mobile Project");
    expect(created.folderUris).toEqual(["file:///d%3A/Projects/my-app"]);
    expect(mockRpcCall).toHaveBeenCalledWith(
      "CreateProject",
      {
        project: {
          id: created.id,
          name: "My Mobile Project",
          projectResources: {
            resources: [{ folderUri: "file:///d%3A/Projects/my-app" }],
          },
        },
      },
      ls,
    );
  });

  it("derives project name from folderPath when name is omitted in POST /api/projects", async () => {
    mockRpcCall.mockResolvedValueOnce({});

    const res = await makeApp().request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderPath: "D:\\Googlework\\porta" }),
    });
    expect(res.status).toBe(201);
    const created = (await res.json()) as { name: string; folderUris: string[] };
    expect(created.name).toBe("porta");
    expect(created.folderUris).toEqual(["file:///d%3A/Googlework/porta"]);
  });
});
