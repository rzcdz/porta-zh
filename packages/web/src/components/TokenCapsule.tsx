import { useState, useEffect, useRef, useCallback } from "react";
import { api } from "../api/client";
import { useI18n } from "../i18n";
import {
  calcCacheHitRate,
  contextUsageTone,
  formatDurationSec,
  formatExactTokens,
  formatTokens,
  formatTps,
} from "../utils/tokens";
import type { ConversationTokenStats, TargetApp } from "../types";

interface Props {
  cascadeId: string;
  isRunning: boolean;
  refreshKey?: number;
  targetApp?: TargetApp;
}

export function TokenCapsule({
  cascadeId,
  isRunning,
  refreshKey,
  targetApp,
}: Props) {
  const { t } = useI18n();
  const [stats, setStats] = useState<ConversationTokenStats | null>(null);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const reqIdRef = useRef(0);
  const prevRunningRef = useRef(isRunning);

  const apiSupported = typeof api.conversationTokens === "function";

  const fetchStats = useCallback(() => {
    if (!apiSupported || !cascadeId) return;
    const reqId = ++reqIdRef.current;
    api
      .conversationTokens(cascadeId)
      .then((res) => {
        if (reqIdRef.current === reqId) {
          setStats(res);
        }
      })
      .catch(() => {
        // Keep last good snapshot on transient poll errors
      });
  }, [apiSupported, cascadeId]);

  // Reset stats when switching conversation
  useEffect(() => {
    setStats(null);
    setOpen(false);
  }, [cascadeId, targetApp]);

  // Immediate fetch on mount, conversation change, refreshKey, or targetApp change
  useEffect(() => {
    fetchStats();
  }, [fetchStats, refreshKey, targetApp]);

  // Immediate fetch when a run transitions from running -> idle
  useEffect(() => {
    if (prevRunningRef.current && !isRunning) {
      fetchStats();
    }
    prevRunningRef.current = isRunning;
  }, [isRunning, fetchStats]);

  // Poll faster while running, gently while idle
  useEffect(() => {
    if (!apiSupported || !cascadeId) return;
    const intervalMs = isRunning ? 3000 : 15_000;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchStats();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [apiSupported, cascadeId, isRunning, fetchStats]);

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

  const contextTokens = stats?.contextTokens ?? 0;
  const maxContextTokens = stats?.maxContextTokens ?? 0;
  const pct =
    maxContextTokens > 0
      ? Math.round((contextTokens / maxContextTokens) * 100)
      : 0;
  const tone = maxContextTokens > 0 ? contextUsageTone(pct) : "token-normal";
  const cacheHit = stats
    ? calcCacheHitRate(stats.uncachedIn, stats.cachedIn)
    : null;
  const sessionTotal = stats?.totals.total ?? 0;
  const latestTps = stats?.latestRequest?.tps ?? null;
  const compactionCount = stats?.compactionCount ?? 0;

  return (
    <div className="token-capsule-bar" ref={wrapRef}>
      <button
        type="button"
        className={`token-capsule-btn ${tone}`}
        aria-expanded={open}
        aria-label={t.tokenDetailsTitle}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`token-dot ${tone}`} aria-hidden="true" />
        <span className="token-capsule-text">
          {contextTokens > 0 ? (
            <>
              {formatTokens(contextTokens)}
              {maxContextTokens > 0 && (
                <>
                  {" / "}
                  {formatTokens(maxContextTokens)} · {pct}%
                </>
              )}
              {cacheHit !== null && (
                <>
                  {" · "}
                  {t.tokenCacheShort} {Math.round(cacheHit)}%
                </>
              )}
            </>
          ) : (
            "0 / --"
          )}
        </span>
        {sessionTotal > 0 && (
          <>
            <span className="token-capsule-sep" aria-hidden="true">
              |
            </span>
            <span className="token-capsule-meta">
              {t.tokenSessionTotal} {formatTokens(sessionTotal)}
            </span>
          </>
        )}
        {latestTps !== null && latestTps > 0 && (
          <span className="token-capsule-badge">{formatTps(latestTps)}</span>
        )}
        {compactionCount > 0 && (
          <span className="token-capsule-badge token-badge-warn">
            {t.tokenCompactions(compactionCount)}
          </span>
        )}
      </button>

      {open && (
        <div
          className="token-popover"
          role="dialog"
          aria-label={t.tokenDetailsTitle}
        >
          <div className="token-popover-header">
            <span className="token-popover-title">{t.tokenDetailsTitle}</span>
            {stats?.latestRequest?.model && (
              <span className="token-popover-model">
                {stats.latestRequest.model}
              </span>
            )}
            <button
              type="button"
              className="token-popover-close"
              onClick={() => setOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
          </div>

          {!stats || (!stats.found && stats.totals.requests === 0) ? (
            <div className="token-popover-empty">{t.tokenNoData}</div>
          ) : (
            <>
              <div className="token-popover-section">
                <div className="token-section-row">
                  <span className="token-section-label">
                    {t.tokenContextWindow}
                  </span>
                  <span className={`token-section-val ${tone}`}>
                    {formatExactTokens(contextTokens)}
                    {maxContextTokens > 0
                      ? ` / ${formatExactTokens(maxContextTokens)} (${pct}%)`
                      : ""}
                  </span>
                </div>
                {maxContextTokens > 0 && (
                  <div className="token-progress-track">
                    <div
                      className={`token-progress-fill ${tone}`}
                      style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                    />
                  </div>
                )}
                <div className="token-kv-grid">
                  <div className="token-kv-item">
                    <span>{t.tokenUncached}</span>
                    <strong>{formatTokens(stats.uncachedIn)}</strong>
                  </div>
                  <div className="token-kv-item">
                    <span>{t.tokenCacheRead}</span>
                    <strong>{formatTokens(stats.cachedIn)}</strong>
                  </div>
                  {cacheHit !== null && (
                    <div className="token-kv-item">
                      <span>{t.tokenCacheHit}</span>
                      <strong>{cacheHit}%</strong>
                    </div>
                  )}
                  {compactionCount > 0 && (
                    <div className="token-kv-item">
                      <span>{t.tokenCompactions(compactionCount)}</span>
                      <strong>{compactionCount}</strong>
                    </div>
                  )}
                </div>
              </div>

              {stats.latestRequest && (
                <div className="token-popover-section">
                  <div className="token-section-row">
                    <span className="token-section-label">
                      {t.tokenLatestRequest}
                    </span>
                    <span className="token-section-val">
                      {formatTps(stats.latestRequest.tps)}
                    </span>
                  </div>
                  <div className="token-kv-grid">
                    <div className="token-kv-item">
                      <span>{t.tokenOutput}</span>
                      <strong>
                        {stats.latestRequest.output !== null
                          ? formatTokens(stats.latestRequest.output)
                          : "—"}
                      </strong>
                    </div>
                    <div className="token-kv-item">
                      <span>{t.tokenLatency}</span>
                      <strong>
                        {formatDurationSec(stats.latestRequest.ttftSec)} /{" "}
                        {formatDurationSec(stats.latestRequest.durationSec)}
                      </strong>
                    </div>
                    {stats.latestRequest.reply !== null && (
                      <div className="token-kv-item">
                        <span>{t.tokenReply}</span>
                        <strong>
                          {formatTokens(stats.latestRequest.reply)}
                        </strong>
                      </div>
                    )}
                    {stats.latestRequest.thinking !== null && (
                      <div className="token-kv-item">
                        <span>{t.tokenThinking}</span>
                        <strong>
                          {formatTokens(stats.latestRequest.thinking)}
                        </strong>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="token-popover-section">
                <div className="token-section-row">
                  <span className="token-section-label">
                    {t.tokenSessionTotals}
                  </span>
                  <span className="token-section-val">
                    {formatTokens(stats.totals.total)} ·{" "}
                    {t.tokenRequests(stats.totals.requests)}
                  </span>
                </div>
                <div className="token-kv-grid">
                  <div className="token-kv-item">
                    <span>{t.tokenUncached}</span>
                    <strong>{formatTokens(stats.totals.uncached)}</strong>
                  </div>
                  <div className="token-kv-item">
                    <span>{t.tokenCacheRead}</span>
                    <strong>{formatTokens(stats.totals.cacheRead)}</strong>
                  </div>
                  <div className="token-kv-item">
                    <span>{t.tokenCacheWrite}</span>
                    <strong>{formatTokens(stats.totals.cacheWrite)}</strong>
                  </div>
                  <div className="token-kv-item">
                    <span>
                      {t.tokenOutput}
                      {stats.totals.thinking > 0
                        ? ` (${t.tokenThinking} ${formatTokens(stats.totals.thinking)})`
                        : ""}
                    </span>
                    <strong>{formatTokens(stats.totals.output)}</strong>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
