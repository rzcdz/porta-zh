import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRpcAny = vi.fn();
const mockGetDesktopLastSelectedModel = vi.fn<() => Promise<string | undefined>>();

vi.mock("../routing.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    rpcAny: mockRpcAny,
  };
});

vi.mock("../metadata.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    getDesktopLastSelectedModel: mockGetDesktopLastSelectedModel,
  };
});

const { registerModelRoutes } = await import("../routes/models.js");

function app() {
  const hono = new Hono();
  registerModelRoutes(hono);
  return hono;
}

describe("GET /api/models", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exposes desktopDefaultModel when valid in clientModelConfigs", async () => {
    mockRpcAny.mockResolvedValue({
      clientModelConfigs: [
        { label: "Gemini Neon (High)", modelOrAlias: { model: "MODEL_PLACEHOLDER_M532" } },
        { label: "Orchestrator (Neon)", modelOrAlias: { model: "MODEL_PLACEHOLDER_M537" } },
      ],
      defaultOverrideModelConfig: { modelOrAlias: { model: "MODEL_PLACEHOLDER_M532" } },
    });
    mockGetDesktopLastSelectedModel.mockResolvedValue("MODEL_PLACEHOLDER_M537");

    const res = await app().request("/api/models");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.desktopDefaultModel).toBe("MODEL_PLACEHOLDER_M537");
    expect(body.defaultOverrideModelConfig).toEqual({
      modelOrAlias: { model: "MODEL_PLACEHOLDER_M532" },
    });
  });

  it("remaps deprecated desktopDefaultModel via deprecatedModelReplacements", async () => {
    mockRpcAny.mockResolvedValue({
      clientModelConfigs: [
        { label: "Orchestrator (Neon)", modelOrAlias: { model: "MODEL_PLACEHOLDER_M537" } },
      ],
      deprecatedModelReplacements: {
        "gemini-pro-orchestrator-g1-pro": {
          oldModelEnum: "MODEL_PLACEHOLDER_M668",
          newModelEnum: "MODEL_PLACEHOLDER_M537",
        },
      },
    });
    mockGetDesktopLastSelectedModel.mockResolvedValue("MODEL_PLACEHOLDER_M668");

    const res = await app().request("/api/models");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.desktopDefaultModel).toBe("MODEL_PLACEHOLDER_M537");
  });

  it("omits desktopDefaultModel when not present in clientModelConfigs", async () => {
    mockRpcAny.mockResolvedValue({
      clientModelConfigs: [
        { label: "Gemini Neon (High)", modelOrAlias: { model: "MODEL_PLACEHOLDER_M532" } },
      ],
    });
    mockGetDesktopLastSelectedModel.mockResolvedValue("MODEL_PLACEHOLDER_M999");

    const res = await app().request("/api/models");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.desktopDefaultModel).toBeUndefined();
  });
});
