import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { TokenCapsule } from "../components/TokenCapsule";
import { TokenUsageSection } from "../components/TokenUsageSection";
import {
  buildRecentDaysSeries,
  calcCacheHitRate,
  contextUsageTone,
  formatTokens,
  formatTps,
} from "../utils/tokens";
import { api } from "../api/client";
import type { ConversationTokenStats, TokenUsageSummary } from "../types";

vi.mock("../api/client", () => ({
  api: {
    conversationTokens: vi.fn(),
    tokenUsage: vi.fn(),
  },
}));

const sampleConvStats: ConversationTokenStats = {
  cascadeId: "conv-1234",
  found: true,
  contextTokens: 165_000,
  maxContextTokens: 840_000,
  uncachedIn: 5_000,
  cachedIn: 160_000,
  latestRequest: {
    model: "Orchestrator (Neon)",
    output: 1200,
    reply: 900,
    thinking: 300,
    ttftSec: 1.2,
    streamingSec: 3.8,
    durationSec: 5.0,
    tps: 240,
  },
  compactionCount: 1,
  totals: {
    requests: 12,
    uncached: 40_000,
    cacheRead: 1_500_000,
    cacheWrite: 10_000,
    output: 20_000,
    thinking: 6_000,
    total: 1_570_000,
  },
  activeEpoch: {
    turn0Tokens: 20_000,
    outputTokens: 12_000,
    thinkingTokens: 4_000,
  },
  lastStepEpochMs: Date.now(),
};

const sampleUsage: TokenUsageSummary = {
  timezone: "Asia/Shanghai",
  generatedAt: "2026-12-19T06:00:00.000Z",
  scannedFiles: 3,
  periods: {
    today: {
      requests: 10,
      uncached: 20_000,
      cacheRead: 800_000,
      cacheWrite: 0,
      output: 15_000,
      thinking: 5_000,
      total: 835_000,
    },
    week: {
      requests: 25,
      uncached: 60_000,
      cacheRead: 2_000_000,
      cacheWrite: 5_000,
      output: 40_000,
      thinking: 12_000,
      total: 2_105_000,
    },
    month: {
      requests: 40,
      uncached: 100_000,
      cacheRead: 3_500_000,
      cacheWrite: 10_000,
      output: 70_000,
      thinking: 20_000,
      total: 3_680_000,
    },
    allTime: {
      requests: 60,
      uncached: 150_000,
      cacheRead: 5_000_000,
      cacheWrite: 20_000,
      output: 100_000,
      thinking: 30_000,
      total: 5_270_000,
    },
  },
  days: [
    {
      date: "2026-12-18",
      requests: 8,
      uncached: 10_000,
      cacheRead: 400_000,
      cacheWrite: 0,
      output: 8_000,
      thinking: 2_000,
      total: 418_000,
      models: [],
    },
    {
      date: "2026-12-19",
      requests: 10,
      uncached: 20_000,
      cacheRead: 800_000,
      cacheWrite: 0,
      output: 15_000,
      thinking: 5_000,
      total: 835_000,
      models: [],
    },
  ],
  models: {
    today: [
      {
        family: "Gemini 4 Neon",
        requests: 10,
        uncached: 20_000,
        cacheRead: 800_000,
        cacheWrite: 0,
        output: 15_000,
        thinking: 5_000,
        total: 835_000,
        variants: [],
      },
    ],
    week: [
      {
        family: "Gemini 4 Neon",
        requests: 18,
        uncached: 40_000,
        cacheRead: 1_500_000,
        cacheWrite: 5_000,
        output: 30_000,
        thinking: 10_000,
        total: 1_575_000,
        variants: [],
      },
      {
        family: "Claude Opus 5.5",
        requests: 7,
        uncached: 20_000,
        cacheRead: 500_000,
        cacheWrite: 0,
        output: 10_000,
        thinking: 2_000,
        total: 530_000,
        variants: [],
      },
    ],
    month: [],
    allTime: [],
  },
};

describe("token formatting utils", () => {
  it("formats compact tokens, speed, cache hit rate, and tones", () => {
    expect(formatTokens(420)).toBe("420");
    expect(formatTokens(15_400)).toBe("15.4K");
    expect(formatTokens(165_000)).toBe("165K");
    expect(formatTokens(1_570_000)).toBe("1.57M");
    expect(formatTps(240.3)).toBe("240 tok/s");
    expect(formatTps(18.46)).toBe("18.5 tok/s");
    expect(formatTps(null)).toBe("—");
    expect(calcCacheHitRate(5_000, 160_000)).toBe(97);
    expect(calcCacheHitRate(0, 0)).toBeNull();
    expect(contextUsageTone(50)).toBe("token-normal");
    expect(contextUsageTone(78)).toBe("token-warn");
    expect(contextUsageTone(92)).toBe("token-danger");
  });

  it("builds a zero-filled 14-day series", () => {
    const series = buildRecentDaysSeries(
      sampleUsage.days,
      14,
      new Date(2026, 11, 19),
    );
    expect(series).toHaveLength(14);
    expect(series[13].date).toBe("2026-12-19");
    expect(series[13].total).toBe(835_000);
    expect(series[12].date).toBe("2026-12-18");
    expect(series[12].total).toBe(418_000);
    expect(series[0].total).toBe(0);
  });
});

describe("TokenCapsule", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.conversationTokens).mockResolvedValue(sampleConvStats);
  });

  it("displays context summary and opens/closes detail popover", async () => {
    render(<TokenCapsule cascadeId="conv-1234" isRunning={false} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Token Telemetry" })).toHaveTextContent(
        "165K / 840K · 20% · Cache 97%",
      );
    });

    const capsule = screen.getByRole("button", { name: "Token Telemetry" });
    expect(capsule).toHaveTextContent("1.57M");
    expect(capsule).toHaveTextContent("240 tok/s");
    expect(capsule).toHaveTextContent("Compact×1");

    fireEvent.click(capsule);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Orchestrator (Neon)")).toBeInTheDocument();
    expect(screen.getByText("97%")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("TokenUsageSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.tokenUsage).mockResolvedValue(sampleUsage);
  });

  it("renders period cards, switches periods, and selects trend bar", async () => {
    render(<TokenUsageSection />);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /Today/i })).toBeInTheDocument();
    });

    expect(screen.getByText("Gemini 4 Neon")).toBeInTheDocument();
    expect(screen.queryByText("Claude Opus 5.5")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /This Week/i }));
    expect(screen.getByText("Claude Opus 5.5")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "2026-12-18: 418K" }));
    expect(screen.getByText(/2026-12-18 · 418K · 8 reqs/)).toBeInTheDocument();
  });
});
