import type { DailyTokenUsage, TokenBucket } from "../types";

export function formatTokens(n: number): string {
  const safe = Number.isFinite(n) && n > 0 ? n : 0;
  if (safe < 1000) return String(Math.round(safe));
  if (safe < 1_000_000) {
    return `${(safe / 1000)
      .toFixed(safe >= 100_000 ? 0 : 1)
      .replace(/\.0$/, "")}K`;
  }
  if (safe < 1_000_000_000) {
    return `${(safe / 1_000_000)
      .toFixed(safe >= 100_000_000 ? 0 : 2)
      .replace(/\.?0+$/, "")}M`;
  }
  return `${(safe / 1_000_000_000).toFixed(2).replace(/\.?0+$/, "")}B`;
}

export function formatExactTokens(n: number): string {
  const safe = Number.isFinite(n) && n > 0 ? n : 0;
  return Math.round(safe).toLocaleString("en-US");
}

export function formatTps(tps: number | null | undefined): string {
  if (typeof tps !== "number" || !Number.isFinite(tps) || tps <= 0) return "—";
  return `${tps >= 100 ? Math.round(tps) : tps.toFixed(1)} tok/s`;
}

export function formatDurationSec(sec: number | null | undefined): string {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec < 0) return "—";
  return `${sec >= 10 ? sec.toFixed(1) : sec.toFixed(2)}s`;
}

export function calcCacheHitRate(
  uncached: number,
  cacheRead: number,
): number | null {
  const denom = uncached + cacheRead;
  if (!Number.isFinite(denom) || denom <= 0) return null;
  return Math.round((cacheRead / denom) * 1000) / 10;
}

export function contextUsageTone(
  pct: number,
): "token-normal" | "token-warn" | "token-danger" {
  if (pct >= 90) return "token-danger";
  if (pct >= 75) return "token-warn";
  return "token-normal";
}

export interface DailySeriesItem extends TokenBucket {
  date: string;
  label: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function buildRecentDaysSeries(
  days: DailyTokenUsage[],
  count = 14,
  referenceDate = new Date(),
): DailySeriesItem[] {
  const byDate = new Map<string, DailyTokenUsage>();
  for (const d of days) {
    byDate.set(d.date, d);
  }

  const series: DailySeriesItem[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate() - i,
    );
    const date = `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
    const label = `${pad2(dt.getMonth() + 1)}/${pad2(dt.getDate())}`;
    const existing = byDate.get(date);
    series.push({
      date,
      label,
      requests: existing?.requests ?? 0,
      uncached: existing?.uncached ?? 0,
      cacheRead: existing?.cacheRead ?? 0,
      cacheWrite: existing?.cacheWrite ?? 0,
      output: existing?.output ?? 0,
      thinking: existing?.thinking ?? 0,
      total: existing?.total ?? 0,
    });
  }
  return series;
}
