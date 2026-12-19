import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { api } from "../api/client";
import { useI18n } from "../i18n";
import {
  buildRecentDaysSeries,
  calcCacheHitRate,
  formatExactTokens,
  formatTokens,
} from "../utils/tokens";
import type { TargetApp, TokenUsageSummary } from "../types";

type UsagePeriod = "today" | "week" | "month" | "allTime";

interface Props {
  targetApp?: TargetApp;
}

const PERIOD_KEYS: UsagePeriod[] = ["today", "week", "month", "allTime"];

export function TokenUsageSection({ targetApp }: Props) {
  const { t } = useI18n();
  const [usage, setUsage] = useState<TokenUsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [period, setPeriod] = useState<UsagePeriod>("today");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const reqIdRef = useRef(0);

  const apiSupported = typeof api.tokenUsage === "function";

  const fetchUsage = useCallback(() => {
    if (!apiSupported) {
      setLoading(false);
      return;
    }
    const reqId = ++reqIdRef.current;
    setLoading(true);
    api
      .tokenUsage()
      .then((res) => {
        if (reqIdRef.current !== reqId) return;
        setUsage(res);
        setError(false);
      })
      .catch(() => {
        if (reqIdRef.current !== reqId) return;
        setError(true);
      })
      .finally(() => {
        if (reqIdRef.current === reqId) {
          setLoading(false);
        }
      });
  }, [apiSupported]);

  useEffect(() => {
    fetchUsage();
  }, [fetchUsage, targetApp]);

  const series = useMemo(() => {
    if (!usage) return [];
    const ref = usage.generatedAt ? new Date(usage.generatedAt) : new Date();
    return buildRecentDaysSeries(usage.days ?? [], 14, ref);
  }, [usage]);

  const maxDayTotal = useMemo(
    () => series.reduce((max, d) => Math.max(max, d.total), 0),
    [series],
  );

  const activeDayItem = useMemo(() => {
    if (series.length === 0) return null;
    if (selectedDay) {
      return series.find((d) => d.date === selectedDay) ?? series[series.length - 1];
    }
    for (let i = series.length - 1; i >= 0; i--) {
      if (series[i].total > 0) return series[i];
    }
    return series[series.length - 1];
  }, [series, selectedDay]);

  if (!apiSupported) return null;

  const periodLabels: Record<UsagePeriod, string> = {
    today: t.tokenPeriodToday,
    week: t.tokenPeriodWeek,
    month: t.tokenPeriodMonth,
    allTime: t.tokenPeriodAllTime,
  };

  const activeBucket = usage?.periods[period];
  const activeModels = usage?.models[period] ?? [];
  const totalForRatio = activeBucket?.total ?? 0;
  const pctOf = (value: number) =>
    totalForRatio > 0 ? Math.round((value / totalForRatio) * 1000) / 10 : 0;
  const cacheHit = activeBucket
    ? calcCacheHitRate(activeBucket.uncached, activeBucket.cacheRead)
    : null;

  return (
    <div className="settings-section token-usage-section">
      <div className="settings-section-header">
        <h2 className="settings-section-title">{t.tokenUsageSection}</h2>
        <button
          type="button"
          className="settings-refresh-btn"
          disabled={loading}
          onClick={fetchUsage}
        >
          {loading ? t.quotaRefreshing : `⟳ ${t.quotaRefresh}`}
        </button>
      </div>

      {loading && !usage ? (
        <div className="settings-row">
          <span className="settings-row-desc">{t.tokenUsageLoading}</span>
        </div>
      ) : error && !usage ? (
        <div className="settings-row">
          <span className="settings-row-desc">{t.tokenUsageLoadError}</span>
        </div>
      ) : !usage || usage.periods.allTime.requests === 0 ? (
        <div className="settings-row">
          <span className="settings-row-desc">{t.tokenUsageEmpty}</span>
        </div>
      ) : (
        <>
          {/* ── 4-period selector cards ── */}
          <div className="token-period-grid" role="tablist" aria-label={t.tokenUsageSection}>
            {PERIOD_KEYS.map((key) => {
              const bucket = usage.periods[key];
              const isActive = period === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`token-period-card${isActive ? " active" : ""}`}
                  onClick={() => setPeriod(key)}
                >
                  <span className="token-period-label">{periodLabels[key]}</span>
                  <span className="token-period-value">
                    {formatTokens(bucket.total)}
                  </span>
                  <span className="token-period-meta">
                    {t.tokenRequests(bucket.requests)}
                  </span>
                </button>
              );
            })}
          </div>

          {/* ── Active period breakdown ── */}
          {activeBucket && (
            <div className="settings-row token-breakdown-card">
              <div className="token-hero-row">
                <div className="token-hero-left">
                  <span className="token-hero-value">
                    {formatTokens(activeBucket.total)}
                  </span>
                  <span className="token-hero-exact">
                    {formatExactTokens(activeBucket.total)}
                  </span>
                </div>
                <div className="token-hero-right">
                  <span className="token-hero-badge">
                    {t.tokenRequests(activeBucket.requests)}
                  </span>
                  {cacheHit !== null && (
                    <span className="token-hero-badge token-hero-badge-cache">
                      {t.tokenCacheHit} {cacheHit}%
                    </span>
                  )}
                </div>
              </div>

              <div className="token-ratio-bar" aria-hidden="true">
                {totalForRatio > 0 && (
                  <>
                    <div
                      className="token-seg token-seg-uncached"
                      style={{ width: `${(activeBucket.uncached / totalForRatio) * 100}%` }}
                    />
                    <div
                      className="token-seg token-seg-cache-read"
                      style={{ width: `${(activeBucket.cacheRead / totalForRatio) * 100}%` }}
                    />
                    <div
                      className="token-seg token-seg-cache-write"
                      style={{ width: `${(activeBucket.cacheWrite / totalForRatio) * 100}%` }}
                    />
                    <div
                      className="token-seg token-seg-output"
                      style={{ width: `${(activeBucket.output / totalForRatio) * 100}%` }}
                    />
                  </>
                )}
              </div>

              <div className="token-breakdown-grid">
                <div className="token-breakdown-item">
                  <span className="token-breakdown-name">
                    <span className="token-swatch token-seg-uncached" />
                    {t.tokenUncached}
                  </span>
                  <span className="token-breakdown-val">
                    {formatTokens(activeBucket.uncached)}
                    <em>{pctOf(activeBucket.uncached)}%</em>
                  </span>
                </div>
                <div className="token-breakdown-item">
                  <span className="token-breakdown-name">
                    <span className="token-swatch token-seg-cache-read" />
                    {t.tokenCacheRead}
                  </span>
                  <span className="token-breakdown-val">
                    {formatTokens(activeBucket.cacheRead)}
                    <em>{pctOf(activeBucket.cacheRead)}%</em>
                  </span>
                </div>
                <div className="token-breakdown-item">
                  <span className="token-breakdown-name">
                    <span className="token-swatch token-seg-cache-write" />
                    {t.tokenCacheWrite}
                  </span>
                  <span className="token-breakdown-val">
                    {formatTokens(activeBucket.cacheWrite)}
                    <em>{pctOf(activeBucket.cacheWrite)}%</em>
                  </span>
                </div>
                <div className="token-breakdown-item">
                  <span className="token-breakdown-name">
                    <span className="token-swatch token-seg-output" />
                    {t.tokenOutput}
                    {activeBucket.thinking > 0
                      ? ` (${t.tokenThinking} ${formatTokens(activeBucket.thinking)})`
                      : ""}
                  </span>
                  <span className="token-breakdown-val">
                    {formatTokens(activeBucket.output)}
                    <em>{pctOf(activeBucket.output)}%</em>
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* ── 14-day trend ── */}
          {series.length > 0 && (
            <div className="settings-row token-trend-card">
              <div className="token-card-header">
                <span className="settings-row-label">{t.tokenDailyTrend}</span>
                {activeDayItem && (
                  <span className="token-trend-detail">
                    {activeDayItem.date} · {formatTokens(activeDayItem.total)} ·{" "}
                    {t.tokenRequests(activeDayItem.requests)}
                  </span>
                )}
              </div>
              <div className="token-trend-bars">
                {series.map((d) => {
                  const hPct =
                    maxDayTotal > 0 && d.total > 0
                      ? Math.max(6, Math.round((d.total / maxDayTotal) * 100))
                      : 0;
                  const isSelected = activeDayItem?.date === d.date;
                  return (
                    <button
                      key={d.date}
                      type="button"
                      className={`token-trend-bar-btn${isSelected ? " active" : ""}`}
                      aria-label={`${d.date}: ${formatTokens(d.total)}`}
                      title={`${d.date} · ${formatExactTokens(d.total)} (${t.tokenRequests(d.requests)})`}
                      onClick={() => setSelectedDay(d.date)}
                    >
                      <span
                        className={`token-trend-bar-fill${d.total === 0 ? " empty" : ""}`}
                        style={{ height: d.total > 0 ? `${hPct}%` : "2px" }}
                      />
                    </button>
                  );
                })}
              </div>
              <div className="token-trend-axis">
                <span>{series[0].label}</span>
                <span>{series[Math.floor((series.length - 1) / 2)].label}</span>
                <span>{series[series.length - 1].label}</span>
              </div>
            </div>
          )}

          {/* ── By model ── */}
          {activeModels.length > 0 && (
            <div className="settings-row token-models-card">
              <div className="token-card-header">
                <span className="settings-row-label">{t.tokenByModel}</span>
              </div>
              <div className="token-models-list">
                {activeModels.map((m) => {
                  const share =
                    totalForRatio > 0
                      ? Math.round((m.total / totalForRatio) * 100)
                      : 0;
                  return (
                    <div key={m.family} className="token-model-row">
                      <div className="token-model-top">
                        <span className="token-model-name">{m.family}</span>
                        <span className="token-model-val">
                          {formatTokens(m.total)}
                          <em>{share}%</em>
                        </span>
                      </div>
                      <div className="token-progress-track">
                        <div
                          className="token-progress-fill token-normal"
                          style={{ width: `${Math.max(2, share)}%` }}
                        />
                      </div>
                      <div className="token-model-meta">
                        {t.tokenRequests(m.requests)} · {t.tokenUncached}{" "}
                        {formatTokens(m.uncached)} · {t.tokenCacheRead}{" "}
                        {formatTokens(m.cacheRead)} · {t.tokenOutput}{" "}
                        {formatTokens(m.output)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <p className="token-usage-note">{t.tokenUsageNote}</p>
        </>
      )}
    </div>
  );
}
