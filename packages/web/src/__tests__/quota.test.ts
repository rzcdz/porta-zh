import { describe, it, expect } from "vitest";
import {
  formatResetTime,
  groupModelQuotas,
  localizeQuotaGroupName,
  localizeQuotaWindow,
} from "../utils/quota";

describe("quota helpers", () => {
  it("groups models by resetTime and remainingFraction into clean pools", () => {
    const pools = groupModelQuotas([
      {
        label: "Gemini 4 Neon (High)",
        model: "MODEL_PLACEHOLDER_M532",
        remainingFraction: 0.7276,
        resetTime: "2026-12-18T16:29:28Z",
      },
      {
        label: "Gemini 4 Neon (Low)",
        model: "MODEL_PLACEHOLDER_M534",
        remainingFraction: 0.7276,
        resetTime: "2026-12-18T16:29:28Z",
      },
      {
        label: "Orchestrator (Neon)",
        model: "MODEL_PLACEHOLDER_M537",
        remainingFraction: 0.7276,
        resetTime: "2026-12-18T16:29:28Z",
      },
      {
        label: "Claude Opus 5.5 (High)",
        model: "MODEL_PLACEHOLDER_M402",
        remainingFraction: 1,
        resetTime: "2026-12-18T17:36:57Z",
      },
      {
        label: "Claude Sonnet 5.5 (Medium)",
        model: "MODEL_PLACEHOLDER_M404",
        remainingFraction: 1,
        resetTime: "2026-12-18T17:36:57Z",
      },
    ]);

    expect(pools).toHaveLength(2);
    expect(pools[0]).toMatchObject({
      title: "Gemini / Orchestrator",
      families: ["Gemini 4 Neon", "Orchestrator (Neon)"],
      percentage: 73,
      resetTime: "2026-12-18T16:29:28Z",
    });
    expect(pools[1]).toMatchObject({
      title: "Claude",
      families: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
      percentage: 100,
      resetTime: "2026-12-18T17:36:57Z",
    });
  });

  it("localizes quota group names and window labels", () => {
    expect(localizeQuotaGroupName("Gemini Models", "zh-CN")).toBe(
      "Gemini 模型",
    );
    expect(localizeQuotaGroupName("Claude and GPT models", "zh-CN")).toBe(
      "Claude 和 GPT 模型",
    );
    expect(localizeQuotaGroupName("Gemini Models", "en")).toBe("Gemini Models");

    expect(localizeQuotaWindow("weekly", "Weekly Limit Remaining", "zh-CN")).toBe(
      "每周配额",
    );
    expect(localizeQuotaWindow("5h", "Five Hour Limit Remaining", "zh-CN")).toBe(
      "5 小时配额",
    );
    expect(localizeQuotaWindow("weekly", "Weekly Limit Remaining", "en")).toBe(
      "Weekly Limit",
    );
    expect(localizeQuotaWindow("5h", "Five Hour Limit Remaining", "en")).toBe(
      "5-Hour Limit",
    );
  });

  it("uses single family name or joins custom models cleanly", () => {
    const single = groupModelQuotas([
      {
        label: "Gemini 4 Carbon (Medium)",
        model: "MODEL_1",
        remainingFraction: 0.42,
      },
    ]);
    expect(single[0].title).toBe("Gemini 4 Carbon");
    expect(single[0].percentage).toBe(42);

    const mixed = groupModelQuotas([
      { label: "Alpha (High)", model: "M1", remainingFraction: 0.5 },
      { label: "Beta (Low)", model: "M2", remainingFraction: 0.5 },
      { label: "Gamma", model: "M3", remainingFraction: 0.5 },
    ]);
    expect(mixed[0].title).toBe("Alpha · Beta");
  });

  it("formats reset times in zh-CN and en across time scales", () => {
    const now = Date.parse("2026-12-18T12:00:00Z");
    const targetHours = Date.parse("2026-12-18T15:53:00Z");
    const targetMins = Date.parse("2026-12-18T12:45:00Z");
    const targetDays = Date.parse("2026-12-20T15:00:00Z");

    const fmtClock = (ms: number, includeDate = false) => {
      const d = new Date(ms);
      const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      if (!includeDate) return hhmm;
      return `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")} ${hhmm}`;
    };

    expect(
      formatResetTime("2026-12-18T15:53:00Z", "zh-CN", now),
    ).toBe(`将在 3 小时 53 分钟后重置（${fmtClock(targetHours)}）`);
    expect(
      formatResetTime("2026-12-18T15:53:00Z", "en", now),
    ).toBe(`Resets in 3h 53m (${fmtClock(targetHours)})`);

    expect(
      formatResetTime("2026-12-18T12:45:00Z", "zh-CN", now),
    ).toBe(`将在 45 分钟后重置（${fmtClock(targetMins)}）`);
    expect(
      formatResetTime("2026-12-20T15:00:00Z", "zh-CN", now),
    ).toBe(`将在 2 天 3 小时后重置（${fmtClock(targetDays, true)}）`);
    expect(
      formatResetTime("2026-12-20T15:00:00Z", "en", now),
    ).toBe(`Resets in 2d 3h (${fmtClock(targetDays, true)})`);

    expect(
      formatResetTime("2026-12-18T11:59:00Z", "zh-CN", now),
    ).toBe("即将重置");
    expect(
      formatResetTime("2026-12-18T11:59:00Z", "en", now),
    ).toBe("Resetting soon");
    expect(formatResetTime(undefined, "zh-CN", now)).toBeNull();
  });
});
