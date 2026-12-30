import { describe, expect, it } from "vitest";
import { computeNextCronRun, parseScheduleArgs } from "../cron.js";

describe("parseScheduleArgs", () => {
  it("parses standard agentapi new-conversation with --model=", () => {
    const parsed = parseScheduleArgs([
      "CRON_TZ=Asia/Shanghai 0 9 * * 1-5",
      "agentapi",
      "new-conversation",
      "--model=pro",
      "--",
      "Check status",
    ]);

    expect(parsed.rawSchedule).toBe("CRON_TZ=Asia/Shanghai 0 9 * * 1-5");
    expect(parsed.timeZone).toBe("Asia/Shanghai");
    expect(parsed.cronExpression).toBe("0 9 * * 1-5");
    expect(parsed.isOnce).toBe(false);
    expect(parsed.reuseConversation).toBe(false);
    expect(parsed.isAgentApiNewConversation).toBe(true);
    expect(parsed.explicitModel).toBe("pro");
  });

  it("parses --model flag as separate argument and --reuse-conversation", () => {
    const parsed = parseScheduleArgs([
      "CRON_TZ=UTC 30 10 * * *",
      "--reuse-conversation",
      "agentapi",
      "new-conversation",
      "--model",
      "flash_lite",
      "--",
      "Summarize inbox",
    ]);

    expect(parsed.reuseConversation).toBe(true);
    expect(parsed.explicitModel).toBe("flash_lite");
    expect(parsed.isAgentApiNewConversation).toBe(true);
    expect(parsed.timeZone).toBe("UTC");
    expect(parsed.cronExpression).toBe("30 10 * * *");
  });

  it("parses --once and custom gate script args", () => {
    const parsed = parseScheduleArgs([
      "--once",
      "CRON_TZ=Asia/Shanghai */5 8-16 * * 1-5",
      "C:\\Program Files\\nodejs\\node.exe",
      "d:\\geminihk\\scripts\\dispatch.mjs",
    ]);

    expect(parsed.isOnce).toBe(true);
    expect(parsed.isAgentApiNewConversation).toBe(false);
    expect(parsed.explicitModel).toBeNull();
    expect(parsed.timeZone).toBe("Asia/Shanghai");
    expect(parsed.cronExpression).toBe("*/5 8-16 * * 1-5");
    expect(parsed.commandArgs).toEqual([
      "C:\\Program Files\\nodejs\\node.exe",
      "d:\\geminihk\\scripts\\dispatch.mjs",
    ]);
  });

  it("stops scanning for --model after '--' separator", () => {
    const parsed = parseScheduleArgs([
      "CRON_TZ=UTC 0 8 * * *",
      "agentapi",
      "new-conversation",
      "--",
      "Mention --model=pro in text",
    ]);

    expect(parsed.explicitModel).toBeNull();
    expect(parsed.isAgentApiNewConversation).toBe(true);
  });
});

describe("computeNextCronRun", () => {
  it("computes next run in Asia/Shanghai for weekday 5-minute window", () => {
    // 2026-12-30 is Wednesday
    const wed = new Date("2026-12-30T16:21:00+08:00");
    const res1 = computeNextCronRun("CRON_TZ=Asia/Shanghai */5 8-16 * * 1-5", wed);
    expect(res1.timeZone).toBe("Asia/Shanghai");
    expect(res1.cronExpression).toBe("*/5 8-16 * * 1-5");
    expect(res1.nextRunAt).toBe(new Date("2026-12-30T16:25:00+08:00").toISOString());

    // Friday 2027-01-01 16:56+08:00 -> jumps weekend to Monday 2027-01-04 08:00+08:00
    const fri = new Date("2027-01-01T16:56:00+08:00");
    const res2 = computeNextCronRun("CRON_TZ=Asia/Shanghai */5 8-16 * * 1-5", fri);
    expect(res2.nextRunAt).toBe(new Date("2027-01-04T08:00:00+08:00").toISOString());
  });

  it("supports @hourly, @daily, @weekly, and @every macros", () => {
    const now = new Date("2026-12-30T10:15:00Z");

    expect(computeNextCronRun("CRON_TZ=UTC @hourly", now).nextRunAt).toBe(
      "2026-12-30T11:00:00.000Z",
    );
    expect(computeNextCronRun("CRON_TZ=UTC @daily", now).nextRunAt).toBe(
      "2026-12-31T00:00:00.000Z",
    );
    // 2026-12-30 is Wednesday -> next Sunday is 2027-01-03
    expect(computeNextCronRun("CRON_TZ=UTC @weekly", now).nextRunAt).toBe(
      "2027-01-03T00:00:00.000Z",
    );

    const startMs = new Date("2026-12-30T10:00:00Z").getTime();
    expect(computeNextCronRun("@every 30m", now, startMs).nextRunAt).toBe(
      "2026-12-30T10:30:00.000Z",
    );
  });

  it("uses Vixie OR semantics when both DOM and DOW are restricted", () => {
    // 2026-12-30 is Wednesday; 1st of Jan is Friday (DOM=1), Mon is 2027-01-04 (DOW=1)
    const now = new Date("2026-12-30T10:00:00Z");
    const res = computeNextCronRun("CRON_TZ=UTC 0 9 1 * 1", now);
    expect(res.nextRunAt).toBe("2027-01-01T09:00:00.000Z");
  });

  it("returns null nextRunAt for invalid cron expressions", () => {
    const now = new Date("2026-12-30T10:00:00Z");
    expect(computeNextCronRun("not a cron", now).nextRunAt).toBeNull();
    expect(computeNextCronRun("99 9 * * *", now).nextRunAt).toBeNull();
    expect(computeNextCronRun("@every invalid", now).nextRunAt).toBeNull();
  });
});
