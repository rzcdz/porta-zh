import { Hono } from "hono";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LSInstance } from "../discovery.js";

const mockGetInstances = vi.fn<() => Promise<LSInstance[]>>();
const mockRpcCall = vi.fn<
  (method: string, body: unknown, inst: LSInstance) => Promise<unknown>
>();
const mockRpcAny = vi.fn<
  (method: string, body: unknown, targetApp?: string) => Promise<unknown>
>();

vi.mock("../routing.js", () => ({
  discovery: { getInstances: mockGetInstances },
  rpc: { call: mockRpcCall },
  rpcAny: mockRpcAny,
  extractTargetAppDataDir: () => undefined,
  uriToWorkspaceId: (uri: string) => uri,
  normalizeWorkspaceId: (id: string) => id.toLowerCase(),
}));

const { registerSuggestionRoutes } = await import("../routes/suggestions.js");

function makeApp() {
  const hono = new Hono();
  registerSuggestionRoutes(hono);
  return hono;
}

describe("suggestion routes", () => {
  let wsDir = "";
  let wsUri = "";

  beforeAll(() => {
    wsDir = mkdtempSync(join(tmpdir(), "porta-suggest-"));
    mkdirSync(join(wsDir, "src"));
    mkdirSync(join(wsDir, "node_modules"));
    writeFileSync(join(wsDir, "README.md"), "hi");
    writeFileSync(join(wsDir, "src", "App.tsx"), "export {}");
    writeFileSync(join(wsDir, "node_modules", "ignored.js"), "");
    wsUri = pathToFileURL(wsDir).href;
  });

  afterAll(() => {
    rmSync(wsDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetInstances.mockResolvedValue([
      {
        pid: 1,
        httpsPort: 1234,
        httpPort: 0,
        lspPort: 0,
        csrfToken: "csrf",
        source: "daemon",
      },
    ]);
  });

  it("returns built-in slash commands merged with workflows and skills (deduped, without content)", async () => {
    mockRpcAny.mockImplementation(async (method: string) => {
      if (method === "GetAllSkills") {
        return {
          skills: [
            { name: "plan", description: "dup skill", content: "SECRET" },
            {
              name: "custom-skill",
              description: "Run custom check",
              content: "VERY_LONG_CONTENT",
            },
          ],
        };
      }
      if (method === "GetAllWorkflows") {
        return {
          workflows: [{ name: "deploy-app", description: "Deploy service" }],
        };
      }
      return {};
    });

    const res = await makeApp().request(
      `/api/suggestions/slash?workspaceUri=${encodeURIComponent(wsUri)}`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{ name: string; category: string; content?: string }>;
    };

    const names = body.items.map((i) => i.name);
    expect(names).toContain("plan");
    expect(names).toContain("goal");
    expect(names).toContain("deploy-app");
    expect(names).toContain("custom-skill");
    // Built-in command wins over duplicate skill
    const planItems = body.items.filter((i) => i.name === "plan");
    expect(planItems).toHaveLength(1);
    expect(planItems[0].category).toBe("command");
    // Content must be stripped
    expect(body.items.every((i) => i.content === undefined)).toBe(true);
  });

  it("returns filtered workspace files, rules, mcp, and conversations for @ mentions", async () => {
    mockRpcCall.mockImplementation(async (method: string) => {
      if (method === "GetWorkspaceInfos") {
        return { workspaceInfos: [{ workspaceUri: wsUri }] };
      }
      return {};
    });
    mockRpcAny.mockImplementation(async (method: string) => {
      if (method === "GetAllRules") {
        return {
          memories: [
            {
              title: "coding-style.md",
              scope: { projectScope: { description: "Style rules" } },
            },
          ],
        };
      }
      if (method === "GetMcpServerStates") {
        return { states: [{ spec: { serverName: "github-mcp" } }] };
      }
      if (method === "GetAllCascadeTrajectories") {
        return {
          trajectorySummaries: {
            "abcdef12-3456": {
              summary: "App refactor",
              lastModifiedTime: "2026-12-19T00:00:00Z",
            },
          },
        };
      }
      return {};
    });

    const res = await makeApp().request(
      `/api/suggestions/mentions?workspaceUri=${encodeURIComponent(wsUri)}&q=app`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{ type: string; label: string; insertText: string }>;
    };

    expect(body.items.some((i) => i.type === "file" && i.label === "App.tsx")).toBe(true);
    expect(body.items.some((i) => i.type === "conversation" && i.label === "App refactor")).toBe(true);
    // node_modules must be skipped
    expect(body.items.some((i) => i.insertText.includes("ignored.js"))).toBe(false);
  });

  it("does not walk arbitrary directories outside registered workspaces", async () => {
    mockRpcCall.mockResolvedValue({ workspaceInfos: [] });
    mockRpcAny.mockResolvedValue({});

    const res = await makeApp().request(
      `/api/suggestions/mentions?workspaceUri=${encodeURIComponent(wsUri)}&q=README`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[] };
    expect(body.items).toEqual([]);
  });
});
