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
    getProjectNameMap: async () => new Map([["proj-1", "DemoProject"]]),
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
    };

    expect(mockRpcCallService).toHaveBeenCalledWith(
      CONVERSATION_SERVICE_PREFIX,
      "ListConversations",
      { pageSize: 100, includeArchived: true },
      ls,
    );
    expect(body.trajectorySummaries["c-active"].pinned).toBe(true);
    expect(body.trajectorySummaries["c-active"].archived).toBe(false);
    expect(body.trajectorySummaries["c-active"].promptSummary).toBe(
      "帮我查一下港股走势",
    );
    expect(body.trajectorySummaries["c-archived"]).toMatchObject({
      summary: "Old Task",
      promptSummary: "旧任务记录",
      archived: true,
      pinned: false,
      projectName: "DemoProject",
    });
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
});
