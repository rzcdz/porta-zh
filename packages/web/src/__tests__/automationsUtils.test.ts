import { afterEach, describe, expect, it } from "vitest";
import { getLocale, setLocale, useI18n } from "../i18n";
import { renderHook } from "@testing-library/react";
import {
  formatNextRunTime,
  formatScheduleSummary,
} from "../utils/automations";

function getCatalog(locale: "en" | "zh-CN") {
  setLocale(locale);
  const { result } = renderHook(() => useI18n());
  return result.current.t;
}

describe("automations formatting utils", () => {
  const originalLocale = getLocale();

  afterEach(() => {
    setLocale(originalLocale);
  });

  it("formats cron schedule summaries in zh-CN and en", () => {
    const zh = getCatalog("zh-CN");
    expect(formatScheduleSummary("*/5 8-16 * * 1-5", "zh-CN", zh)).toBe("自定义计划");
    expect(formatScheduleSummary("0 * * * *", "zh-CN", zh)).toBe("每小时");
    expect(formatScheduleSummary("*/15 * * * *", "zh-CN", zh)).toBe("每 15 分钟");
    expect(formatScheduleSummary("0 9 * * *", "zh-CN", zh)).toBe("每天 09:00");
    expect(formatScheduleSummary("30 8 * * 1-5", "zh-CN", zh)).toBe("工作日 08:30");
    expect(formatScheduleSummary("0 10 * * 1", "zh-CN", zh)).toBe("每周周一 10:00");

    const en = getCatalog("en");
    expect(formatScheduleSummary("*/5 8-16 * * 1-5", "en", en)).toBe("Custom schedule");
    expect(formatScheduleSummary("0 9 * * *", "en", en)).toBe("Daily at 09:00");
    expect(formatScheduleSummary("30 8 * * 1-5", "en", en)).toBe("Weekdays at 08:30");
  });

  it("formats next run time for today, tomorrow, paused, and null", () => {
    const now = new Date(2026, 11, 30, 14, 0, 0);
    const todayRun = new Date(2026, 11, 30, 16, 25, 0).toISOString();
    const tomorrowRun = new Date(2026, 11, 31, 8, 50, 0).toISOString();

    const zh = getCatalog("zh-CN");
    expect(formatNextRunTime(todayRun, true, "zh-CN", zh, now)).toBe("今天 下午 4:25");
    expect(formatNextRunTime(tomorrowRun, true, "zh-CN", zh, now)).toBe("明天 上午 8:50");
    expect(formatNextRunTime(todayRun, false, "zh-CN", zh, now)).toBe("已停用");
    expect(formatNextRunTime(null, true, "zh-CN", zh, now)).toBe("—");

    const en = getCatalog("en");
    expect(formatNextRunTime(todayRun, true, "en", en, now)).toMatch(/^Today, 4:25 PM$/i);
    expect(formatNextRunTime(tomorrowRun, true, "en", en, now)).toMatch(/^Tomorrow, 8:50 AM$/i);
    expect(formatNextRunTime(todayRun, false, "en", en, now)).toBe("Paused");
    expect(formatNextRunTime(null, true, "en", en, now)).toBe("—");
  });
});
