import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LSInstance } from "../discovery.js";

const mockGetInstances = vi.fn<() => Promise<LSInstance[]>>();
const mockRpcCall = vi.fn();
const mockFindConversationDbPath = vi.fn<() => string | null>(() => null);
const mockReadConversationTokenStats = vi.fn();

vi.mock("../routing.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    discovery: {
      getInstances: mockGetInstances,
    },
    rpc: {
      call: mockRpcCall,
    },
  };
});

vi.mock("../token-stats.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    findConversationDbPath: mockFindConversationDbPath,
    readConversationTokenStats: mockReadConversationTokenStats,
  };
});

const { registerAutomationRoutes } = await import("../routes/automations.js");

function createApp() {
  const app = new Hono();
  registerAutomationRoutes(app);
  return app;
}

const HUB_INST: LSInstance = {
  pid: 1001,
  httpsPort: 40001,
  httpPort: 40001,
  lspPort: 0,
  csrfToken: "tok",
  appDataDir: "antigravity",
  source: "daemon",
};

describe("/api/automations routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetInstances.mockResolvedValue([HUB_INST]);
    mockFindConversationDbPath.mockReturnValue(null);
  });

  it("filters to schedule sidecars, respects proto3 omitted enabled, and resolves models across tiers", async () => {
    mockRpcCall.mockImplementation(async (method: string, body: Record<string, unknown>) => {
      if (method === "GetCascadeModelConfigData") {
        return {
          clientModelConfigs: [
            {
              label: "Gemini 4 Neon (XHigh)",
              modelId: "gemini-4-neon-xhigh",
              modelOrAlias: { model: "MODEL_PLACEHOLDER_M600" },
            },
            {
              label: "Gemini Pro",
              modelId: "gemini-pro",
              modelOrAlias: { model: "MODEL_PLACEHOLDER_M500" },
            },
          ],
          deprecatedModelReplacements: {
            old: {
              oldModelEnum: "MODEL_OLD_PRO",
              newModelEnum: "MODEL_PLACEHOLDER_M500",
            },
          },
        };
      }
      if (method === "GetSidecars") {
        return {
          sidecars: [
            {
              sidecarId: "ui-plugin",
              config: { command: "node", displayName: "UI Sidecar" },
              status: "SIDECAR_STATUS_RUNNING",
              userConfig: { enabled: true },
            },
            {
              sidecarId: "explicit-model",
              config: {
                builtin: "schedule",
                displayName: "Explicit Model Task",
                args: [
                  "CRON_TZ=UTC 0 9 * * *",
                  "agentapi",
                  "new-conversation",
                  "--model=gemini-pro",
                  "--",
                  "Daily check",
                ],
              },
              status: "SIDECAR_STATUS_RUNNING",
              userConfig: { enabled: true },
            },
            {
              sidecarId: "event-model",
              config: {
                builtin: "schedule",
                displayName: "Event Resolved Task",
                args: ["CRON_TZ=UTC 0 10 * * *", "node", "nonexistent-gate.mjs"],
              },
              status: "SIDECAR_STATUS_STOPPED",
              // proto3 omits enabled: false
              userConfig: {},
            },
            {
              sidecarId: "desc-model",
              config: {
                builtin: "schedule",
                displayName: "Description Model Task",
                description: "Uses Gemini 4 Neon (XHigh) model every weekday.",
                args: ["CRON_TZ=Asia/Shanghai */5 8-16 * * 1-5", "node", "missing.mjs"],
              },
              status: "SIDECAR_STATUS_RUNNING",
              userConfig: { enabled: true },
              pluginPath: "C:\\plugins\\sample",
            },
            {
              sidecarId: "default-flash",
              config: {
                builtin: "schedule",
                displayName: "Default Flash Task",
                args: [
                  "CRON_TZ=UTC 0 12 * * *",
                  "agentapi",
                  "new-conversation",
                  "--",
                  "Hello",
                ],
              },
              status: "SIDECAR_STATUS_RUNNING",
              userConfig: { enabled: true },
            },
          ],
        };
      }
      if (method === "GetSidecarEvents") {
        if (body.sidecarId === "event-model") {
          return {
            events: [
              {
                timestampMs: String(Date.parse("2026-12-29T09:00:00Z")),
                payload: { newConversation: { conversationId: "conv-123" } },
              },
            ],
          };
        }
        return { events: [] };
      }
      if (method === "GetCascadeTrajectorySteps" && body.cascadeId === "conv-123") {
        return {
          steps: [
            {
              userInput: {
                userConfig: {
                  plannerConfig: { requestedModel: { model: "MODEL_OLD_PRO" } },
                },
              },
            },
          ],
        };
      }
      if (method === "ListTriggers") {
        return {
          triggers: [
            {
              triggerId: "trig-cron",
              displayName: "Cloud Cron Trigger",
              state: "TRIGGER_STATE_ACTIVE",
              deliveryPath: "TRIGGER_DELIVERY_PATH_RAP_CRON",
              configOverrides: { model: "MODEL_PLACEHOLDER_M600" },
              fields: { cron: { values: ["CRON_TZ=UTC 0 15 * * *"] } },
            },
            {
              triggerId: "trig-webhook",
              displayName: "Non-cron Webhook",
              state: "TRIGGER_STATE_ACTIVE",
              deliveryPath: "TRIGGER_DELIVERY_PATH_RAP_DIRECT",
            },
          ],
        };
      }
      return {};
    });

    const res = await createApp().request("/api/automations");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = (await res.json()) as {
      automations: Array<Record<string, unknown>>;
    };

    const byId = new Map(body.automations.map((a) => [String(a.id), a]));
    expect(byId.has("ui-plugin")).toBe(false);
    expect(byId.has("trig-webhook")).toBe(false);

    expect(byId.get("explicit-model")).toMatchObject({
      kind: "sidecar",
      enabled: true,
      modelLabel: "Gemini Pro",
      modelIsDefault: false,
      canToggle: true,
      canDelete: true,
    });

    expect(byId.get("event-model")).toMatchObject({
      kind: "sidecar",
      enabled: false,
      nextRunAt: null,
      modelId: "MODEL_PLACEHOLDER_M500",
      modelLabel: "Gemini Pro",
      modelIsDefault: false,
    });

    expect(byId.get("desc-model")).toMatchObject({
      kind: "sidecar",
      enabled: true,
      modelLabel: "Gemini 4 Neon (XHigh)",
      canToggle: false,
      canDelete: false,
    });

    expect(byId.get("default-flash")).toMatchObject({
      kind: "sidecar",
      enabled: true,
      modelId: "flash",
      modelLabel: "Flash",
      modelIsDefault: true,
    });

    expect(byId.get("trig-cron")).toMatchObject({
      kind: "trigger",
      enabled: true,
      modelLabel: "Gemini 4 Neon (XHigh)",
      canToggle: true,
      canDelete: true,
    });
  });

  it("ignores ListTriggers failure gracefully", async () => {
    mockRpcCall.mockImplementation(async (method: string) => {
      if (method === "ListTriggers") throw new Error("not supported");
      if (method === "GetSidecars") return { sidecars: [] };
      if (method === "GetCascadeModelConfigData") return { clientModelConfigs: [] };
      return {};
    });

    const res = await createApp().request("/api/automations");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ automations: [] });
  });

  it("runs sidecars and triggers with desktop RPC actions", async () => {
    mockRpcCall.mockResolvedValue({});

    const res1 = await createApp().request("/api/automations/my-task/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "sidecar" }),
    });
    expect(res1.status).toBe(200);
    expect(mockRpcCall).toHaveBeenCalledWith(
      "ManageSidecar",
      { sidecarId: "my-task", action: "SIDECAR_ACTION_RUN_NOW" },
      HUB_INST,
    );

    const res2 = await createApp().request("/api/automations/trig-1/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "trigger" }),
    });
    expect(res2.status).toBe(200);
    expect(mockRpcCall).toHaveBeenCalledWith(
      "RunTrigger",
      { triggerId: "trig-1" },
      HUB_INST,
    );
  });

  it("toggles enable/disable for sidecars and triggers and validates enabled boolean", async () => {
    mockRpcCall.mockResolvedValue({});

    const badRes = await createApp().request("/api/automations/my-task/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: "yes" }),
    });
    expect(badRes.status).toBe(400);

    await createApp().request("/api/automations/my-task/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    expect(mockRpcCall).toHaveBeenCalledWith(
      "ManageSidecar",
      { sidecarId: "my-task", action: "SIDECAR_ACTION_DISABLE" },
      HUB_INST,
    );

    await createApp().request("/api/automations/my-task/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(mockRpcCall).toHaveBeenCalledWith(
      "ManageSidecar",
      { sidecarId: "my-task", action: "SIDECAR_ACTION_ENABLE" },
      HUB_INST,
    );

    await createApp().request("/api/automations/trig-1/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false, kind: "trigger" }),
    });
    expect(mockRpcCall).toHaveBeenCalledWith(
      "UpdateTrigger",
      {
        trigger: { triggerId: "trig-1", state: "TRIGGER_STATE_PAUSED" },
        updateMask: ["state"],
      },
      HUB_INST,
    );
  });

  it("deletes sidecars and triggers with desktop RPC actions", async () => {
    mockRpcCall.mockResolvedValue({});

    const res1 = await createApp().request("/api/automations/my-task", {
      method: "DELETE",
    });
    expect(res1.status).toBe(200);
    expect(mockRpcCall).toHaveBeenCalledWith(
      "ManageSidecar",
      { sidecarId: "my-task", action: "SIDECAR_ACTION_DELETE" },
      HUB_INST,
    );

    const res2 = await createApp().request("/api/automations/trig-1?kind=trigger", {
      method: "DELETE",
    });
    expect(res2.status).toBe(200);
    expect(mockRpcCall).toHaveBeenCalledWith(
      "DeleteTrigger",
      { triggerId: "trig-1", abortActiveRuns: false },
      HUB_INST,
    );
  });

  it("waits for GetSidecars state convergence after toggling a sidecar", async () => {
    let sidecarPolls = 0;
    mockRpcCall.mockImplementation(async (method: string) => {
      if (method === "ManageSidecar") return {};
      if (method === "GetSidecars") {
        sidecarPolls += 1;
        // First poll returns stale enabled: true; second poll converges to disabled.
        return {
          sidecars: [
            {
              sidecarId: "hk-ai-t0",
              config: {
                builtin: "schedule",
                args: ["CRON_TZ=Asia/Shanghai */5 8-16 * * 1-5", "node", "x.mjs"],
              },
              status: sidecarPolls === 1 ? "SIDECAR_STATUS_RUNNING" : "SIDECAR_STATUS_STOPPED",
              userConfig: sidecarPolls === 1 ? { enabled: true } : {},
            },
          ],
        };
      }
      return {};
    });

    const res = await createApp().request("/api/automations/hk-ai-t0/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    expect(res.status).toBe(200);
    expect(sidecarPolls).toBe(2);
    expect(await res.json()).toEqual({
      ok: true,
      id: "hk-ai-t0",
      enabled: false,
      status: "SIDECAR_STATUS_STOPPED",
      nextRunAt: null,
    });
  });

  it("prefers description/script catalog model over unknown internal offload model from conversation DB", async () => {
    mockFindConversationDbPath.mockReturnValue("C:\\fake\\conv.db");
    mockReadConversationTokenStats.mockReturnValue({
      latestRequest: { model: "Gemini Helium (Orchestrator)" },
    });
    mockRpcCall.mockImplementation(async (method: string) => {
      if (method === "GetCascadeModelConfigData") {
        return {
          clientModelConfigs: [
            {
              label: "Orchestrator (Neon)",
              modelId: "gemini-pro-orchestrator-neon",
              modelOrAlias: { model: "MODEL_PLACEHOLDER_M537" },
            },
          ],
        };
      }
      if (method === "GetSidecars") {
        return {
          sidecars: [
            {
              sidecarId: "orch-task",
              config: {
                builtin: "schedule",
                displayName: "Orchestrator Task",
                description: "Uses Orchestrator (Neon) on weekdays.",
                args: ["CRON_TZ=UTC 0 9 * * 1-5", "node", "nonexistent.mjs"],
              },
              status: "SIDECAR_STATUS_RUNNING",
              userConfig: { enabled: true },
            },
          ],
        };
      }
      if (method === "GetSidecarEvents") {
        return {
          events: [
            {
              timestampMs: String(Date.parse("2026-12-30T08:00:00Z")),
              payload: { newConversation: { conversationId: "conv-orch" } },
            },
          ],
        };
      }
      return {};
    });

    const res = await createApp().request("/api/automations");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = (await res.json()) as { automations: Array<Record<string, unknown>> };
    expect(body.automations[0]).toMatchObject({
      id: "orch-task",
      modelId: "MODEL_PLACEHOLDER_M537",
      modelLabel: "Orchestrator (Neon)",
      modelIsDefault: false,
    });
  });
});
