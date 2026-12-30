import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  IconCheck,
  IconChevronLeft,
  IconClock,
  IconCpu,
  IconPause,
  IconPlay,
  IconSpinner,
  IconTrash,
  IconX,
} from "./Icons";
import { api } from "../api/client";
import { useI18n } from "../i18n";
import {
  formatNextRunTime,
  formatScheduleSummary,
} from "../utils/automations";
import type { AutomationItem, TargetApp } from "../types";

interface Props {
  onBack: () => void;
  targetApp?: TargetApp;
}

type BusyAction = "run" | "toggle" | "delete";

const REFRESH_INTERVAL_MS = 30_000;

function DeleteAutomationModal({
  item,
  deleting,
  onCancel,
  onConfirm,
}: {
  item: AutomationItem;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deleting) onCancel();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [onCancel, deleting]);

  return (
    <div
      className="modal-overlay"
      onClick={() => {
        if (!deleting) onCancel();
      }}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-automation-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-icon-circle" aria-hidden="true">
          <IconTrash size={20} />
        </div>
        <h2 id="delete-automation-modal-title" className="modal-title">
          {t.automationDeleteConfirmTitle}
        </h2>
        <p className="modal-body">{t.automationDeleteConfirmBody}</p>
        <div className="modal-preview">{item.displayName}</div>
        <div className="modal-actions">
          <button
            type="button"
            className="modal-btn modal-btn-secondary"
            onClick={onCancel}
            disabled={deleting}
          >
            {t.cancel}
          </button>
          <button
            type="button"
            className="modal-btn modal-btn-danger"
            onClick={onConfirm}
            disabled={deleting}
          >
            {deleting ? t.deleting : t.deleteConfirmAction}
          </button>
        </div>
      </div>
    </div>
  );
}

export function AutomationsPanel({ onBack, targetApp }: Props) {
  const { locale, t } = useI18n();
  const [items, setItems] = useState<AutomationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyMap, setBusyMap] = useState<Record<string, BusyAction | undefined>>(
    {},
  );
  const [triggeredIds, setTriggeredIds] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AutomationItem | null>(
    null,
  );
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>(
    {},
  );
  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const pendingToggleRef = useRef<
    Map<
      string,
      {
        enabled: boolean;
        status: string;
        nextRunAt: string | null;
        expiresAt: number;
      }
    >
  >(new Map());

  useEffect(() => {
    mountedRef.current = true;
    const triggerTimers = triggerTimersRef.current;
    return () => {
      mountedRef.current = false;
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      for (const timer of Object.values(triggerTimers)) {
        clearTimeout(timer);
      }
    };
  }, []);

  const showFeedback = useCallback(
    (tone: "success" | "error", message: string) => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      setFeedback({ tone, message });
      feedbackTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setFeedback(null);
      }, 4000);
    },
    [],
  );

  const loadAutomations = useCallback(
    async (options: { initial?: boolean } = {}) => {
      const seq = ++loadSeqRef.current;
      if (options.initial) setLoading(true);
      else setRefreshing(true);
      try {
        const res = await api.automations();
        if (!mountedRef.current || seq !== loadSeqRef.current) return;
        const now = Date.now();
        const pendingMap = pendingToggleRef.current;
        for (const [key, entry] of pendingMap.entries()) {
          if (now >= entry.expiresAt) {
            pendingMap.delete(key);
          }
        }
        const reconciled = (res.automations ?? []).map((item) => {
          const pending = pendingMap.get(item.id);
          if (!pending) return item;
          if (item.enabled === pending.enabled) {
            pendingMap.delete(item.id);
            return item;
          }
          return {
            ...item,
            enabled: pending.enabled,
            status: pending.status,
            nextRunAt: pending.enabled
              ? (pending.nextRunAt ?? item.nextRunAt)
              : null,
          };
        });
        setItems(reconciled);
        setError(null);
      } catch (err) {
        if (!mountedRef.current || seq !== loadSeqRef.current) return;
        setError(
          err instanceof Error && err.message
            ? err.message
            : t.automationLoadError,
        );
      } finally {
        if (mountedRef.current && seq === loadSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [t.automationLoadError],
  );

  useEffect(() => {
    void loadAutomations({ initial: true });
  }, [loadAutomations, targetApp]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState !== "hidden") {
        void loadAutomations();
      }
    }, REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [loadAutomations]);

  const setItemBusy = useCallback((id: string, action?: BusyAction) => {
    setBusyMap((prev) => {
      if (!action) {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: action };
    });
  }, []);

  const handleRun = useCallback(
    async (item: AutomationItem) => {
      if (!item.enabled || busyMap[item.id]) return;
      setItemBusy(item.id, "run");
      try {
        await api.runAutomation(item.id, item.kind);
        if (!mountedRef.current) return;
        setTriggeredIds((prev) => ({ ...prev, [item.id]: true }));
        if (triggerTimersRef.current[item.id]) {
          clearTimeout(triggerTimersRef.current[item.id]);
        }
        triggerTimersRef.current[item.id] = setTimeout(() => {
          if (!mountedRef.current) return;
          setTriggeredIds((prev) => {
            const next = { ...prev };
            delete next[item.id];
            return next;
          });
        }, 2000);
        showFeedback("success", t.automationRunSuccess(item.displayName));
        void loadAutomations();
      } catch (err) {
        if (!mountedRef.current) return;
        const detail = err instanceof Error ? err.message : String(err);
        showFeedback("error", `${t.automationActionFailed}: ${detail}`);
      } finally {
        if (mountedRef.current) setItemBusy(item.id, undefined);
      }
    },
    [busyMap, loadAutomations, setItemBusy, showFeedback, t],
  );

  const handleToggle = useCallback(
    async (item: AutomationItem) => {
      if (!item.canToggle || busyMap[item.id]) return;
      const nextEnabled = !item.enabled;
      setItemBusy(item.id, "toggle");
      try {
        const res = await api.toggleAutomation(item.id, nextEnabled, item.kind);
        if (!mountedRef.current) return;
        loadSeqRef.current += 1;
        const nextStatus =
          res?.status ??
          (nextEnabled
            ? item.kind === "trigger"
              ? "TRIGGER_STATE_ACTIVE"
              : "SIDECAR_STATUS_RUNNING"
            : item.kind === "trigger"
              ? "TRIGGER_STATE_PAUSED"
              : "SIDECAR_STATUS_STOPPED");
        const nextRunAt = nextEnabled
          ? (res?.nextRunAt ?? item.nextRunAt)
          : null;
        pendingToggleRef.current.set(item.id, {
          enabled: nextEnabled,
          status: nextStatus,
          nextRunAt,
          expiresAt: Date.now() + 5_000,
        });
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id && it.kind === item.kind
              ? { ...it, enabled: nextEnabled, status: nextStatus, nextRunAt }
              : it,
          ),
        );
        await loadAutomations();
      } catch (err) {
        if (!mountedRef.current) return;
        const detail = err instanceof Error ? err.message : String(err);
        showFeedback("error", `${t.automationActionFailed}: ${detail}`);
      } finally {
        if (mountedRef.current) setItemBusy(item.id, undefined);
      }
    },
    [busyMap, loadAutomations, setItemBusy, showFeedback, t.automationActionFailed],
  );

  const handleConfirmDelete = useCallback(async () => {
    const target = pendingDelete;
    if (!target || busyMap[target.id]) return;
    setItemBusy(target.id, "delete");
    try {
      await api.deleteAutomation(target.id, target.kind);
      if (!mountedRef.current) return;
      loadSeqRef.current += 1;
      pendingToggleRef.current.delete(target.id);
      setPendingDelete(null);
      setItems((prev) =>
        prev.filter(
          (it) => !(it.id === target.id && it.kind === target.kind),
        ),
      );
      await loadAutomations();
    } catch (err) {
      if (!mountedRef.current) return;
      const detail = err instanceof Error ? err.message : String(err);
      setPendingDelete(null);
      showFeedback("error", `${t.automationActionFailed}: ${detail}`);
    } finally {
      if (mountedRef.current) setItemBusy(target.id, undefined);
    }
  }, [
    busyMap,
    loadAutomations,
    pendingDelete,
    setItemBusy,
    showFeedback,
    t.automationActionFailed,
  ]);

  const formatModelLabel = (item: AutomationItem): { text: string; muted: boolean } => {
    if (!item.modelLabel) {
      return { text: t.automationModelUnspecified, muted: true };
    }
    return {
      text: item.modelIsDefault
        ? t.automationModelDefault(item.modelLabel)
        : item.modelLabel,
      muted: false,
    };
  };

  return (
    <div className="automations-panel">
      <div className="automations-header">
        <button
          type="button"
          className="settings-back-btn"
          onClick={onBack}
          title={t.backToChat}
          aria-label={t.backToChat}
        >
          <IconChevronLeft size={18} />
        </button>
        <h1 className="automations-title">{t.automationsTitle}</h1>
        <button
          type="button"
          className="settings-refresh-btn"
          disabled={loading || refreshing}
          onClick={() => void loadAutomations()}
        >
          {refreshing ? t.quotaRefreshing : `⟳ ${t.quotaRefresh}`}
        </button>
      </div>

      <div className="automations-body">
        {feedback && (
          <div
            className={`automations-feedback ${feedback.tone}`}
            role="status"
          >
            <span>{feedback.message}</span>
            <button
              type="button"
              className="automations-feedback-close"
              onClick={() => setFeedback(null)}
              aria-label={t.cancel}
            >
              <IconX size={14} />
            </button>
          </div>
        )}

        <div className="automations-section-header">
          <h2 className="automations-section-title">{t.scheduledRunsHeader}</h2>
          <span className="automations-count-badge">{items.length}</span>
        </div>

        {loading && items.length === 0 ? (
          <div className="automations-state">
            <div className="loading-spinner" />
            <div className="automations-state-desc">{t.automationLoading}</div>
          </div>
        ) : error && items.length === 0 ? (
          <div className="automations-state" role="alert">
            <div className="automations-state-title">{t.automationLoadError}</div>
            <div className="automations-state-desc">{error}</div>
            <button
              type="button"
              className="automations-retry-btn"
              onClick={() => void loadAutomations({ initial: true })}
            >
              {t.automationRetry}
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="automations-state">
            <IconClock size={28} className="automations-state-icon" />
            <div className="automations-state-title">{t.automationEmpty}</div>
            <div className="automations-state-desc">
              {t.automationEmptyHint}
            </div>
          </div>
        ) : (
          <div className="automations-list">
            {items.map((item) => {
              const busy = busyMap[item.id];
              const isTriggered = Boolean(triggeredIds[item.id]);
              const isErrored =
                item.enabled &&
                (item.status === "SIDECAR_STATUS_ERRORED" ||
                  Boolean(item.lastError));
              const stateKey = !item.enabled
                ? "paused"
                : isErrored
                  ? "error"
                  : "running";
              const stateLabel = !item.enabled
                ? t.automationStatusPaused
                : isErrored
                  ? t.automationStatusError
                  : t.automationStatusRunning;
              const scheduleLabel = formatScheduleSummary(
                item.cronExpression,
                locale,
                t,
              );
              const nextRunLabel = formatNextRunTime(
                item.nextRunAt,
                item.enabled,
                locale,
                t,
              );
              const modelInfo = formatModelLabel(item);

              return (
                <article
                  key={`${item.kind}:${item.id}`}
                  className={`automation-card ${stateKey === "paused" ? "paused" : ""} ${stateKey === "error" ? "errored" : ""}`}
                >
                  <div className="automation-card-top">
                    <div className="automation-card-heading">
                      <span
                        className={`automation-status-dot ${stateKey}`}
                        aria-hidden="true"
                      />
                      <div className="automation-card-title">
                        {item.displayName}
                      </div>
                    </div>
                    <span className={`automation-status-pill ${stateKey}`}>
                      {stateLabel}
                    </span>
                  </div>

                  <div className="automation-card-brief">
                    <div className="automation-schedule-row">
                      <span className="automation-schedule-summary">
                        <IconClock size={12} />
                        <span>{scheduleLabel}</span>
                      </span>
                      {item.cronExpression && (
                        <code className="automation-cron-pill">
                          {item.cronExpression}
                        </code>
                      )}
                    </div>
                    {item.description && (
                      <div className="automation-card-desc">
                        {item.description}
                      </div>
                    )}
                  </div>

                  <div className="automation-card-meta">
                    <div className="automation-meta-item">
                      <span className="automation-meta-label">
                        <IconClock size={11} />
                        <span>{t.automationNextRun}</span>
                      </span>
                      <span
                        className={`automation-meta-value ${!item.enabled || !item.nextRunAt ? "muted" : ""}`}
                      >
                        {nextRunLabel}
                      </span>
                    </div>
                    <div className="automation-meta-item">
                      <span className="automation-meta-label">
                        <IconCpu size={11} />
                        <span>{t.automationModel}</span>
                      </span>
                      <span
                        className={`automation-meta-value ${modelInfo.muted ? "muted" : ""}`}
                        title={modelInfo.text}
                      >
                        {modelInfo.text}
                      </span>
                    </div>
                  </div>

                  {item.lastError && (
                    <div className="automation-card-error" role="alert">
                      {item.lastError}
                    </div>
                  )}

                  <div className="automation-card-actions">
                    <button
                      type="button"
                      className={`automation-action-btn run${isTriggered ? " triggered" : ""}`}
                      disabled={!item.enabled || Boolean(busy)}
                      title={
                        !item.enabled
                          ? t.automationEnableBeforeRun
                          : t.automationRunNow
                      }
                      onClick={() => void handleRun(item)}
                    >
                      {busy === "run" ? (
                        <IconSpinner size={13} />
                      ) : isTriggered ? (
                        <IconCheck size={13} />
                      ) : (
                        <IconPlay size={13} />
                      )}
                      <span>
                        {busy === "run"
                          ? t.automationRunning
                          : isTriggered
                            ? t.automationTriggered
                            : t.automationRunNow}
                      </span>
                    </button>

                    <button
                      type="button"
                      className={`automation-action-btn toggle ${item.enabled ? "disable" : "enable"}`}
                      disabled={!item.canToggle || Boolean(busy)}
                      title={
                        !item.canToggle
                          ? t.automationPluginManaged
                          : item.enabled
                            ? t.automationDisable
                            : t.automationEnable
                      }
                      onClick={() => void handleToggle(item)}
                    >
                      {busy === "toggle" ? (
                        <IconSpinner size={13} />
                      ) : item.enabled ? (
                        <IconPause size={13} />
                      ) : (
                        <IconPlay size={13} />
                      )}
                      <span>
                        {busy === "toggle"
                          ? item.enabled
                            ? t.automationDisabling
                            : t.automationEnabling
                          : item.enabled
                            ? t.automationDisable
                            : t.automationEnable}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="automation-action-btn delete"
                      disabled={!item.canDelete || Boolean(busy)}
                      title={
                        !item.canDelete ? t.automationPluginManaged : t.delete
                      }
                      onClick={() => setPendingDelete(item)}
                    >
                      {busy === "delete" ? (
                        <IconSpinner size={13} />
                      ) : (
                        <IconTrash size={13} />
                      )}
                      <span>{t.delete}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {pendingDelete &&
        createPortal(
          <DeleteAutomationModal
            item={pendingDelete}
            deleting={busyMap[pendingDelete.id] === "delete"}
            onCancel={() => {
              if (busyMap[pendingDelete.id] !== "delete") {
                setPendingDelete(null);
              }
            }}
            onConfirm={() => void handleConfirmDelete()}
          />,
          document.body,
        )}
    </div>
  );
}
