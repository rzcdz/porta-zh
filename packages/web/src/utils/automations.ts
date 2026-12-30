import type { Locale, MessageCatalog } from "../i18n";

const ZH_WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const EN_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatClock24(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`;
}

/**
 * Format a cron expression into a brief human-readable label matching Antigravity Desktop.
 * Complex expressions (e.g. `*\/5 8-16 * * 1-5`) display as `自定义计划` / `Custom schedule`.
 */
export function formatScheduleSummary(
  cronExpression: string | null,
  locale: Locale,
  t: MessageCatalog,
): string {
  const trimmed = cronExpression?.trim();
  if (!trimmed) return t.scheduleCustom;

  const lower = trimmed.toLowerCase();
  if (lower === "@hourly") return t.scheduleHourly;
  if (lower === "@daily" || lower === "@midnight") {
    return t.scheduleDailyAt("00:00");
  }
  if (lower === "@weekly") {
    const day = locale === "zh-CN" ? ZH_WEEKDAYS[0] : EN_WEEKDAYS[0];
    return t.scheduleWeeklyAt(day, "00:00");
  }

  const everyMinMatch = /^@every\s+(\d+)m$/i.exec(trimmed);
  if (everyMinMatch) {
    const mins = Number(everyMinMatch[1]);
    if (mins > 0) return t.scheduleEveryMinutes(mins);
  }

  const fields = trimmed.split(/\s+/).filter(Boolean);
  if (fields.length !== 5) return t.scheduleCustom;

  const [min, hour, dom, month, dow] = fields;

  // Hourly / every N minutes
  if (hour === "*" && dom === "*" && month === "*" && dow === "*") {
    if (min === "0") return t.scheduleHourly;
    if (/^\d{1,2}$/.test(min)) {
      const m = Number(min);
      if (m >= 0 && m <= 59) return t.scheduleHourlyAt(pad2(m));
    }
    const stepMatch = /^\*\/(\d{1,2})$/.exec(min);
    if (stepMatch) {
      const step = Number(stepMatch[1]);
      if (step > 0 && step < 60) return t.scheduleEveryMinutes(step);
    }
    return t.scheduleCustom;
  }

  // Daily / Weekdays / Weekly at exact HH:MM
  if (
    /^\d{1,2}$/.test(min) &&
    /^\d{1,2}$/.test(hour) &&
    dom === "*" &&
    month === "*"
  ) {
    const m = Number(min);
    const h = Number(hour);
    if (m >= 0 && m <= 59 && h >= 0 && h <= 23) {
      const hhmm = formatClock24(h, m);
      if (dow === "*") return t.scheduleDailyAt(hhmm);
      if (dow === "1-5") return t.scheduleWeekdaysAt(hhmm);
      if (/^[0-7]$/.test(dow)) {
        const dayIndex = Number(dow) % 7;
        const dayLabel =
          locale === "zh-CN" ? ZH_WEEKDAYS[dayIndex] : EN_WEEKDAYS[dayIndex];
        return t.scheduleWeeklyAt(dayLabel, hhmm);
      }
    }
  }

  return t.scheduleCustom;
}

function formatDayTime(date: Date, locale: Locale): string {
  const intlLocale = locale === "zh-CN" ? "zh-CN" : "en-US";
  const raw = new Intl.DateTimeFormat(intlLocale, {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);

  if (locale === "zh-CN") {
    return raw.replace(/^(凌晨|上午|中午|下午|晚上)(\d)/, "$1 $2");
  }
  return raw;
}

/**
 * Format the next scheduled execution timestamp for display, matching Desktop
 * phrasing (e.g. `今天 下午 4:25`, `明天 上午 8:50`, `已停用`).
 */
export function formatNextRunTime(
  nextRunAt: string | null,
  enabled: boolean,
  locale: Locale,
  t: MessageCatalog,
  now: Date = new Date(),
): string {
  if (!enabled) return t.automationStatusPaused;
  if (!nextRunAt) return "—";

  const date = new Date(nextRunAt);
  if (Number.isNaN(date.getTime())) return "—";

  const timeStr = formatDayTime(date, locale);

  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfTarget = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
  const diffDays = Math.round((startOfTarget - startOfToday) / 86_400_000);

  if (diffDays === 0) {
    return locale === "zh-CN"
      ? `${t.scheduleToday} ${timeStr}`
      : `${t.scheduleToday}, ${timeStr}`;
  }
  if (diffDays === 1) {
    return locale === "zh-CN"
      ? `${t.scheduleTomorrow} ${timeStr}`
      : `${t.scheduleTomorrow}, ${timeStr}`;
  }
  if (diffDays > 1 && diffDays <= 6) {
    const dayLabel =
      locale === "zh-CN"
        ? ZH_WEEKDAYS[date.getDay()]
        : EN_WEEKDAYS[date.getDay()];
    return locale === "zh-CN"
      ? `${dayLabel} ${timeStr}`
      : `${dayLabel}, ${timeStr}`;
  }

  const dateLabel =
    locale === "zh-CN"
      ? `${date.getMonth() + 1}月${date.getDate()}日`
      : new Intl.DateTimeFormat("en-US", {
          month: "short",
          day: "numeric",
        }).format(date);

  return locale === "zh-CN"
    ? `${dateLabel} ${timeStr}`
    : `${dateLabel}, ${timeStr}`;
}
