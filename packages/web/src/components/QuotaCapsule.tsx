import { Fragment, useState, useEffect, useRef, useCallback } from "react";
import { api } from "../api/client";
import { useI18n, type Locale } from "../i18n";
import {
  formatResetTime,
  groupModelQuotas,
  localizeQuotaGroupName,
  localizeQuotaWindow,
} from "../utils/quota";
import type { QuotaBucketInfo, QuotaResponse, TargetApp } from "../types";

interface Props {
  isRunning?: boolean;
  targetApp?: TargetApp;
}

function quotaTone(pct: number): "token-normal" | "token-warn" | "token-danger" {
  if (pct >= 50) return "token-normal";
  if (pct >= 20) return "token-warn";
  return "token-danger";
}

function clampPct(fraction: number): number {
  const safe = Number.isFinite(fraction) ? fraction : 1;
  return Math.round(Math.max(0, Math.min(1, safe)) * 100);
}

function shortGroupLabel(displayName: string): string {
  if (/gemini/i.test(displayName)) return "Gemini";
  if (/claude/i.test(displayName)) return "Claude";
  return displayName.trim().slice(0, 12);
}

function shortWindowLabel(window: string, locale: Locale): string {
  if (window === "5h") return "5h";
  if (window === "weekly") return locale === "zh-CN" ? "周" : "Wk";
  return window;
}

function orderBuckets(buckets: QuotaBucketInfo[]): QuotaBucketInfo[] {
  const rank = (w: string) => (w === "5h" ? 0 : w === "weekly" ? 1 : 2);
  return [...buckets].sort((a, b) => rank(a.window) - rank(b.window));
}

export function QuotaCapsule({ isRunning, targetApp }: Props) {
  const { locale, t } = useI18n();
  const [quota, setQuota] = useState<QuotaResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const reqIdRef = useRef(0);
  const prevRunningRef = useRef(Boolean(isRunning));

  const apiSupported = typeof api.quota === "function";

  const fetchQuota = useCallback(() => {
    if (!apiSupported) return;
    const reqId = ++reqIdRef.current;
    setLoading(true);
    api
      .quota()
      .then((res) => {
        if (reqIdRef.current !== reqId) return;
        setQuota(res);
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

  // Immediate fetch on mount and when targetApp changes
  useEffect(() => {
    fetchQuota();
  }, [fetchQuota, targetApp]);

  // Refresh once a run transitions from running -> idle
  useEffect(() => {
    if (prevRunningRef.current && !isRunning) {
      fetchQuota();
    }
    prevRunningRef.current = Boolean(isRunning);
  }, [isRunning, fetchQuota]);

  // Gentle background refresh every 60s when visible
  useEffect(() => {
    if (!apiSupported) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchQuota();
    }, 60_000);
    return () => clearInterval(timer);
  }, [apiSupported, fetchQuota]);

  // Close popover on outside tap/click or Escape
  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside, { passive: true });
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  if (!apiSupported) return null;

  const groups = quota?.groups ?? [];
  const pools = groups.length === 0 && quota?.models?.length
    ? groupModelQuotas(quota.models)
    : [];
  const credits = (quota?.availableCredits ?? [])
    .map((c) => c.creditAmount?.trim())
    .filter((amount): amount is string => Boolean(amount));

  let minPct = 100;
  let hasData = false;
  if (groups.length > 0) {
    for (const g of groups) {
      for (const b of g.buckets) {
        hasData = true;
        minPct = Math.min(minPct, clampPct(b.remainingFraction));
      }
    }
  } else if (pools.length > 0) {
    hasData = true;
    for (const p of pools) {
      minPct = Math.min(minPct, p.percentage);
    }
  }
  const tone = hasData ? quotaTone(minPct) : "token-normal";

  return (
    <div className="quota-capsule-bar" ref={wrapRef}>
      <button
        type="button"
        className={`token-capsule-btn quota-capsule-btn ${tone}`}
        aria-expanded={open}
        aria-label={t.quotaSection}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) {
            fetchQuota();
          }
        }}
      >
        <span className={`token-dot ${tone}`} aria-hidden="true" />
        {groups.length > 0 ? (
          groups.map((group, idx) => {
            const ordered = orderBuckets(group.buckets);
            const bucketText = ordered
              .map(
                (b) =>
                  `${shortWindowLabel(b.window, locale)} ${clampPct(b.remainingFraction)}%`,
              )
              .join(" · ");
            return (
              <Fragment key={group.displayName}>
                {idx > 0 && (
                  <span className="token-capsule-sep" aria-hidden="true">
                    |
                  </span>
                )}
                <span className="token-capsule-text">
                  {shortGroupLabel(group.displayName)} {bucketText}
                </span>
              </Fragment>
            );
          })
        ) : pools.length > 0 ? (
          pools.map((pool, idx) => (
            <Fragment key={pool.id}>
              {idx > 0 && (
                <span className="token-capsule-sep" aria-hidden="true">
                  |
                </span>
              )}
              <span className="token-capsule-text">
                {pool.title} {pool.percentage}%
              </span>
            </Fragment>
          ))
        ) : loading ? (
          <span className="token-capsule-text">{t.quotaLoading}</span>
        ) : error ? (
          <span className="token-capsule-text">{t.quotaLoadError}</span>
        ) : (
          <span className="token-capsule-text">{t.quotaEmpty}</span>
        )}
      </button>

      {open && (
        <div
          className="token-popover quota-popover"
          role="dialog"
          aria-label={t.quotaSection}
        >
          <div className="token-popover-header">
            <span className="token-popover-title">{t.quotaSection}</span>
            {quota?.planName && (
              <span className="quota-popover-plan">{quota.planName}</span>
            )}
            <button
              type="button"
              className="quota-popover-refresh-btn"
              onClick={fetchQuota}
              disabled={loading}
            >
              {loading ? t.quotaRefreshing : `⟳ ${t.quotaRefresh}`}
            </button>
            <button
              type="button"
              className="token-popover-close"
              onClick={() => setOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
          </div>

          {loading && !quota ? (
            <div className="token-popover-empty">{t.quotaLoading}</div>
          ) : error && !quota ? (
            <div className="token-popover-empty">{t.quotaLoadError}</div>
          ) : groups.length > 0 ? (
            groups.map((group) => (
              <div key={group.displayName} className="token-popover-section">
                <div className="token-section-row">
                  <span className="token-section-label">
                    {localizeQuotaGroupName(group.displayName, locale)}
                  </span>
                </div>
                {orderBuckets(group.buckets).map((bucket) => {
                  const pct = clampPct(bucket.remainingFraction);
                  const bucketTone = quotaTone(pct);
                  const resetLabel = formatResetTime(bucket.resetTime, locale);
                  return (
                    <div
                      key={bucket.bucketId || bucket.window}
                      className="quota-popover-bucket"
                    >
                      <div className="token-section-row">
                        <span className="quota-popover-window">
                          {localizeQuotaWindow(
                            bucket.window,
                            bucket.displayName,
                            locale,
                          )}
                        </span>
                        <span className={`token-section-val ${bucketTone}`}>
                          {t.quotaRemaining} {pct}%
                        </span>
                      </div>
                      <div className="token-progress-track">
                        <div
                          className={`token-progress-fill ${bucketTone}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      {resetLabel && (
                        <div className="quota-popover-reset">{resetLabel}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))
          ) : pools.length > 0 ? (
            <div className="token-popover-section">
              {pools.map((pool) => {
                const poolTone = quotaTone(pool.percentage);
                const resetLabel = formatResetTime(pool.resetTime, locale);
                return (
                  <div key={pool.id} className="quota-popover-bucket">
                    <div className="token-section-row">
                      <span className="quota-popover-window">{pool.title}</span>
                      <span className={`token-section-val ${poolTone}`}>
                        {t.quotaRemaining} {pool.percentage}%
                      </span>
                    </div>
                    <div className="token-progress-track">
                      <div
                        className={`token-progress-fill ${poolTone}`}
                        style={{ width: `${pool.percentage}%` }}
                      />
                    </div>
                    {resetLabel && (
                      <div className="quota-popover-reset">{resetLabel}</div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="token-popover-empty">{t.quotaEmpty}</div>
          )}

          {credits.length > 0 && (
            <div className="quota-popover-credits">
              {t.quotaCredits}: {credits.join(" · ")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
