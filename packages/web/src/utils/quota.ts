import type { Locale } from "../i18n";
import type { QuotaModelInfo } from "../types";

export interface QuotaPool {
  id: string;
  title: string;
  families: string[];
  remainingFraction: number;
  percentage: number;
  resetTime?: string;
}

const THINKING_SUFFIX_RE = /\s*\((Low|Medium|High|XHigh|Extra High)\)\s*$/i;

function baseFamilyName(label: string): string {
  return label.replace(THINKING_SUFFIX_RE, "").trim() || label.trim();
}

function poolTitleForFamilies(families: string[]): string {
  if (families.length === 1) {
    return families[0];
  }
  if (families.every((f) => f.startsWith("Claude"))) {
    return "Claude";
  }
  if (
    families.every(
      (f) => f.startsWith("Gemini") || f.startsWith("Orchestrator"),
    )
  ) {
    return "Gemini / Orchestrator";
  }
  return families.slice(0, 2).join(" · ");
}

/**
 * Groups model configs sharing the same quota bucket (resetTime + remainingFraction)
 * into clean summary pools for display in Settings.
 */
export function groupModelQuotas(models: QuotaModelInfo[]): QuotaPool[] {
  const buckets = new Map<
    string,
    {
      remainingFraction: number;
      resetTime?: string;
      families: string[];
      seenFamilies: Set<string>;
    }
  >();

  for (const model of models) {
    const rawFraction =
      typeof model.remainingFraction === "number" &&
      Number.isFinite(model.remainingFraction)
        ? model.remainingFraction
        : 1;
    const clamped = Math.max(0, Math.min(1, rawFraction));
    const key = `${model.resetTime ?? ""}::${Math.round(clamped * 1000)}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        remainingFraction: clamped,
        resetTime: model.resetTime,
        families: [],
        seenFamilies: new Set(),
      };
      buckets.set(key, bucket);
    }

    const family = baseFamilyName(model.label);
    if (family && !bucket.seenFamilies.has(family)) {
      bucket.seenFamilies.add(family);
      bucket.families.push(family);
    }
  }

  return Array.from(buckets.entries()).map(([id, bucket]) => ({
    id,
    title: poolTitleForFamilies(bucket.families),
    families: bucket.families,
    remainingFraction: bucket.remainingFraction,
    percentage: Math.round(bucket.remainingFraction * 100),
    ...(bucket.resetTime ? { resetTime: bucket.resetTime } : {}),
  }));
}

export function localizeQuotaGroupName(
  displayName: string,
  locale: Locale,
): string {
  if (locale !== "zh-CN") return displayName;
  if (displayName === "Gemini Models") return "Gemini 模型";
  if (displayName === "Claude and GPT models") return "Claude 和 GPT 模型";
  return displayName;
}

export function localizeQuotaWindow(
  window: string,
  displayName: string,
  locale: Locale,
): string {
  if (window === "weekly") {
    return locale === "zh-CN" ? "每周配额" : "Weekly Limit";
  }
  if (window === "5h") {
    return locale === "zh-CN" ? "5 小时配额" : "5-Hour Limit";
  }
  return displayName;
}

/**
 * Formats an ISO reset timestamp into a concise relative + local clock label.
 */
export function formatResetTime(
  resetTime: string | undefined,
  locale: Locale,
  nowMs = Date.now(),
): string | null {
  if (!resetTime) return null;
  const targetMs = Date.parse(resetTime);
  if (Number.isNaN(targetMs)) return null;

  const date = new Date(targetMs);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const hhmm = `${hh}:${mm}`;

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return locale === "zh-CN" ? "即将重置" : "Resetting soon";
  }

  const totalMins = Math.max(1, Math.round(diffMs / 60_000));
  const days = Math.floor(totalMins / (24 * 60));
  const hours = Math.floor((totalMins % (24 * 60)) / 60);
  const mins = totalMins % 60;

  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const clock = days > 0 ? `${month}/${day} ${hhmm}` : hhmm;

  let duration: string;
  if (locale === "zh-CN") {
    if (days > 0) {
      duration = hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`;
    } else if (hours > 0) {
      duration = mins > 0 ? `${hours} 小时 ${mins} 分钟` : `${hours} 小时`;
    } else {
      duration = `${mins} 分钟`;
    }
    return `将在 ${duration}后重置（${clock}）`;
  }

  if (days > 0) {
    duration = hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  } else if (hours > 0) {
    duration = mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  } else {
    duration = `${mins}m`;
  }
  return `Resets in ${duration} (${clock})`;
}
