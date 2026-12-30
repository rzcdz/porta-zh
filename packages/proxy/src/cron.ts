/**
 * Zero-dependency cron schedule & Antigravity `builtin: "schedule"` arg parser.
 */

export interface ParsedScheduleArgs {
  rawSchedule: string;
  cronExpression: string | null;
  timeZone: string | null;
  isOnce: boolean;
  reuseConversation: boolean;
  commandArgs: string[];
  explicitModel: string | null;
  isAgentApiNewConversation: boolean;
}

export interface NextCronRunResult {
  nextRunAt: string | null;
  cronExpression: string | null;
  timeZone: string | null;
}

const MONTH_NAMES: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

const DOW_NAMES: Record<string, number> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6,
};

const MACRO_EXPRESSIONS: Record<string, string> = {
  "@hourly": "0 * * * *",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@weekly": "0 0 * * 0",
  "@monthly": "0 0 1 * *",
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
};

const TZ_PREFIX_RE = /^(?:CRON_TZ|TZ)=([^\s]+)\s+([\s\S]+)$/;
const EVERY_RE = /^@every\s+(.+)$/i;
const DURATION_PART_RE = /(\d+(?:\.\d+)?)(ms|s|m|h)/gi;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getSystemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function getDateTimeFormatter(timeZone: string): {
  formatter: Intl.DateTimeFormat;
  resolvedZone: string;
} {
  const cached = formatterCache.get(timeZone);
  if (cached) return { formatter: cached, resolvedZone: timeZone };

  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    });
    formatterCache.set(timeZone, formatter);
    return { formatter, resolvedZone: timeZone };
  } catch {
    const fallback = getSystemTimeZone();
    const cachedFallback = formatterCache.get(fallback);
    if (cachedFallback) {
      return { formatter: cachedFallback, resolvedZone: fallback };
    }
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: fallback,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    });
    formatterCache.set(fallback, formatter);
    return { formatter, resolvedZone: fallback };
  }
}

function splitScheduleTimeZone(rawSchedule: string): {
  cronExpression: string | null;
  timeZone: string | null;
} {
  const trimmed = rawSchedule.trim();
  if (!trimmed) {
    return { cronExpression: null, timeZone: null };
  }
  const match = TZ_PREFIX_RE.exec(trimmed);
  if (match) {
    const expr = match[2].trim();
    return {
      timeZone: match[1].trim() || null,
      cronExpression: expr || null,
    };
  }
  return { cronExpression: trimmed, timeZone: null };
}

function commandBaseName(cmd: string): string {
  const parts = cmd.split(/[\\/]/);
  const base = (parts[parts.length - 1] ?? cmd).toLowerCase();
  return base.endsWith(".exe") ? base.slice(0, -4) : base;
}

function extractExplicitModel(commandArgs: string[]): string | null {
  for (let i = 0; i < commandArgs.length; i++) {
    const arg = commandArgs[i];
    if (arg === "--") break;
    if (arg.startsWith("--model=")) {
      const value = arg.slice("--model=".length).trim();
      return value || null;
    }
    if (arg === "--model" && i + 1 < commandArgs.length) {
      const value = commandArgs[i + 1].trim();
      return value && value !== "--" ? value : null;
    }
  }
  return null;
}

/**
 * Parse positional `args` of an Antigravity `builtin: "schedule"` sidecar:
 * `[--once|--tick] <schedule> [--reuse-conversation] <command> [args...]`
 */
export function parseScheduleArgs(args: string[]): ParsedScheduleArgs {
  let idx = 0;
  let isOnce = false;
  while (idx < args.length && (args[idx] === "--once" || args[idx] === "--tick")) {
    if (args[idx] === "--once") isOnce = true;
    idx++;
  }

  const rawSchedule = args[idx] ?? "";
  if (idx < args.length) idx++;

  let reuseConversation = false;
  if (idx < args.length && args[idx] === "--reuse-conversation") {
    reuseConversation = true;
    idx++;
  }

  const commandArgs = args.slice(idx);
  const isAgentApiNewConversation =
    commandArgs.length >= 2 &&
    commandBaseName(commandArgs[0]) === "agentapi" &&
    commandArgs[1] === "new-conversation";

  const { cronExpression, timeZone } = splitScheduleTimeZone(rawSchedule);
  const explicitModel = extractExplicitModel(commandArgs);

  return {
    rawSchedule,
    cronExpression,
    timeZone,
    isOnce,
    reuseConversation,
    commandArgs,
    explicitModel,
    isAgentApiNewConversation,
  };
}

function parseDurationMs(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let totalMs = 0;
  let matched = false;
  let consumed = "";
  DURATION_PART_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DURATION_PART_RE.exec(trimmed)) !== null) {
    matched = true;
    consumed += match[0];
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value < 0) return null;
    const unit = match[2].toLowerCase();
    if (unit === "ms") totalMs += value;
    else if (unit === "s") totalMs += value * 1_000;
    else if (unit === "m") totalMs += value * 60_000;
    else if (unit === "h") totalMs += value * 3_600_000;
  }
  if (!matched || consumed.toLowerCase() !== trimmed.toLowerCase()) {
    return null;
  }
  return totalMs > 0 ? totalMs : null;
}

function parseAtom(
  token: string,
  min: number,
  max: number,
  names?: Record<string, number>,
  normalizeValue?: (n: number) => number,
): number | null {
  const upper = token.trim().toUpperCase();
  let num: number;
  if (names && upper in names) {
    num = names[upper];
  } else if (/^\d+$/.test(upper)) {
    num = Number(upper);
  } else {
    return null;
  }
  if (normalizeValue) num = normalizeValue(num);
  if (num < min || num > max) return null;
  return num;
}

function parseCronField(
  raw: string,
  min: number,
  max: number,
  names?: Record<string, number>,
  isDow = false,
): Set<number> | null {
  const values = new Set<number>();
  const parts = raw.split(",");
  if (parts.length === 0) return null;

  const parseEndpoint = (token: string): number | null => {
    const upper = token.trim().toUpperCase();
    if (names && upper in names) return names[upper];
    if (!/^\d+$/.test(upper)) return null;
    const num = Number(upper);
    const upperBound = isDow ? 7 : max;
    if (num < min || num > upperBound) return null;
    return num;
  };

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) return null;

    const slashParts = part.split("/");
    if (slashParts.length > 2) return null;

    const rangeToken = slashParts[0];
    let step = 1;
    if (slashParts.length === 2) {
      if (!/^\d+$/.test(slashParts[1])) return null;
      step = Number(slashParts[1]);
      if (!Number.isInteger(step) || step <= 0) return null;
    }

    let start: number;
    let end: number;

    if (rangeToken === "*" || rangeToken === "?") {
      start = min;
      end = max;
    } else if (rangeToken.includes("-")) {
      const bounds = rangeToken.split("-");
      if (bounds.length !== 2) return null;
      const a = parseEndpoint(bounds[0]);
      const b = parseEndpoint(bounds[1]);
      if (a === null || b === null) return null;
      start = a;
      end = b;
      if (isDow && start === 7) start = 0;
      if (start > end) {
        if (isDow && end === 7) {
          for (let v = start; v <= 7; v += step) {
            values.add(v === 7 ? 0 : v);
          }
          continue;
        }
        return null;
      }
    } else {
      const single = parseAtom(
        rangeToken,
        min,
        isDow ? 7 : max,
        names,
        isDow ? (n) => (n === 7 ? 0 : n) : undefined,
      );
      if (single === null) return null;
      if (slashParts.length === 2) {
        start = single;
        end = max;
      } else {
        values.add(single);
        continue;
      }
    }

    for (let v = start; v <= end; v += step) {
      values.add(isDow && v === 7 ? 0 : v);
    }
  }

  return values.size > 0 ? values : null;
}

function isWildcardField(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed === "*" || trimmed === "?" || trimmed === "*/1";
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  dow: number;
  hour: number;
  minute: number;
}

function getZonedParts(ms: number, formatter: Intl.DateTimeFormat): ZonedParts {
  const parts = formatter.formatToParts(new Date(ms));
  let year = 0;
  let month = 0;
  let day = 0;
  let dow = 0;
  let hour = 0;
  let minute = 0;

  for (const part of parts) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
    else if (part.type === "weekday") {
      dow = DOW_NAMES[part.value.slice(0, 3).toUpperCase()] ?? 0;
    } else if (part.type === "hour") {
      hour = Number(part.value);
      if (hour === 24) hour = 0;
    } else if (part.type === "minute") {
      minute = Number(part.value);
    }
  }

  return { year, month, day, dow, hour, minute };
}

/**
 * Compute the next UTC ISO timestamp matching a cron schedule string
 * (with optional `CRON_TZ=<IANA>` / `TZ=<IANA>` prefix and `@macro` support).
 */
export function computeNextCronRun(
  rawSchedule: string,
  now: Date = new Date(),
  startTimeMs?: number,
): NextCronRunResult {
  const { cronExpression, timeZone } = splitScheduleTimeZone(rawSchedule);
  if (!cronExpression) {
    return { nextRunAt: null, cronExpression: null, timeZone };
  }

  const nowMs = now.getTime();
  const lowerExpr = cronExpression.toLowerCase();

  // Handle `@every <duration>`
  const everyMatch = EVERY_RE.exec(cronExpression);
  if (everyMatch) {
    const intervalMs = parseDurationMs(everyMatch[1]);
    if (!intervalMs) {
      return { nextRunAt: null, cronExpression, timeZone };
    }
    let nextMs: number;
    if (
      typeof startTimeMs === "number" &&
      Number.isFinite(startTimeMs) &&
      startTimeMs > 0 &&
      startTimeMs <= nowMs
    ) {
      const elapsed = nowMs - startTimeMs;
      const steps = Math.floor(elapsed / intervalMs) + 1;
      nextMs = startTimeMs + steps * intervalMs;
    } else {
      nextMs = nowMs + intervalMs;
    }
    return {
      nextRunAt: new Date(nextMs).toISOString(),
      cronExpression,
      timeZone,
    };
  }

  const expanded = MACRO_EXPRESSIONS[lowerExpr] ?? cronExpression;
  let fields = expanded.split(/\s+/).filter(Boolean);
  if (fields.length === 6) {
    fields = fields.slice(1);
  }
  if (fields.length !== 5) {
    return { nextRunAt: null, cronExpression, timeZone };
  }

  const [minRaw, hourRaw, domRaw, monthRaw, dowRaw] = fields;
  const minutes = parseCronField(minRaw, 0, 59);
  const hours = parseCronField(hourRaw, 0, 23);
  const doms = parseCronField(domRaw, 1, 31);
  const months = parseCronField(monthRaw, 1, 12, MONTH_NAMES);
  const dows = parseCronField(dowRaw, 0, 6, DOW_NAMES, true);

  if (!minutes || !hours || !doms || !months || !dows) {
    return { nextRunAt: null, cronExpression, timeZone };
  }

  const sortedMinutes = [...minutes].sort((a, b) => a - b);
  const domRestricted = !isWildcardField(domRaw);
  const dowRestricted = !isWildcardField(dowRaw);

  const requestedZone = timeZone || getSystemTimeZone();
  const { formatter, resolvedZone } = getDateTimeFormatter(requestedZone);

  const horizonMs = nowMs + 4 * 366 * 86_400_000;
  let candidate = Math.floor(nowMs / 60_000) * 60_000 + 60_000;

  for (let iter = 0; iter < 10_000 && candidate <= horizonMs; iter++) {
    const parts = getZonedParts(candidate, formatter);

    const monthMatches = months.has(parts.month);
    const domMatches = doms.has(parts.day);
    const dowMatches = dows.has(parts.dow);
    const dayMatches =
      domRestricted && dowRestricted
        ? domMatches || dowMatches
        : domMatches && dowMatches;

    if (!monthMatches || !dayMatches) {
      const minutesToNextDay = Math.max(60, (24 - parts.hour) * 60 - parts.minute);
      let nextCandidate = candidate + minutesToNextDay * 60_000;
      const nextParts = getZonedParts(nextCandidate, formatter);
      if (
        nextParts.year === parts.year &&
        nextParts.month === parts.month &&
        nextParts.day === parts.day
      ) {
        nextCandidate += 60 * 60_000;
      }
      candidate = nextCandidate;
      continue;
    }

    if (!hours.has(parts.hour)) {
      const minutesToNextHour = Math.max(1, 60 - parts.minute);
      candidate += minutesToNextHour * 60_000;
      continue;
    }

    if (!minutes.has(parts.minute)) {
      const nextMinute = sortedMinutes.find((m) => m > parts.minute);
      if (nextMinute !== undefined) {
        candidate += (nextMinute - parts.minute) * 60_000;
      } else {
        candidate += Math.max(1, 60 - parts.minute) * 60_000;
      }
      continue;
    }

    return {
      nextRunAt: new Date(candidate).toISOString(),
      cronExpression,
      timeZone: timeZone ?? resolvedZone,
    };
  }

  return { nextRunAt: null, cronExpression, timeZone: timeZone ?? resolvedZone };
}
