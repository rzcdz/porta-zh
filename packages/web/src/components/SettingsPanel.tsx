/**
 * Settings panel — global client configuration.
 *
 * Currently supports:
 *   - Default model selection
 *   - Default planner type (Fast / Plan)
 *
 * Settings are stored client-side in localStorage.
 */

import { useState, useEffect, useCallback } from "react";
import { IconChevronLeft, IconCheck } from "./Icons";
import { TokenUsageSection } from "./TokenUsageSection";
import { api } from "../api/client";
import { DEFAULT_LOCALE, useI18n, type Locale } from "../i18n";
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  type BrowserNotificationPermission,
} from "../utils/browserNotifications";
import {
  formatResetTime,
  groupModelQuotas,
  localizeQuotaGroupName,
  localizeQuotaWindow,
} from "../utils/quota";
import type {
  ClientSettings,
  PermissionPreset,
  QuotaResponse,
  TargetApp,
  ThemeMode,
} from "../types";

interface ModelConfig {
  label: string;
  modelOrAlias: { model: string };
  supportsImages: boolean;
  isRecommended: boolean;
  quotaInfo?: { remainingFraction: number; resetTime?: string };
}

function quotaToneClass(percentage: number): string {
  if (percentage >= 50) return "quota-high";
  if (percentage >= 20) return "quota-mid";
  return "quota-low";
}

function QuotaRing({
  percentage,
  tone,
}: {
  percentage: number;
  tone: string;
}) {
  const clamped = Math.max(0, Math.min(100, percentage));
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped / 100);

  return (
    <svg
      className="quota-ring"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      aria-hidden="true"
    >
      <circle
        className="quota-ring-track"
        cx="10"
        cy="10"
        r={radius}
        fill="none"
        strokeWidth="2.5"
      />
      <circle
        className={`quota-ring-fill ${tone}`}
        cx="10"
        cy="10"
        r={radius}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform="rotate(-90 10 10)"
      />
    </svg>
  );
}

interface Props {
  settings: ClientSettings;
  onUpdate: (patch: Partial<ClientSettings>) => void;
  onBack: () => void;
}

export function SettingsPanel({ settings, onUpdate, onBack }: Props) {
  const { locale, t } = useI18n();
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [fetchError, setFetchError] = useState(false);
  const [quota, setQuota] = useState<QuotaResponse | null>(null);
  const [quotaLoading, setQuotaLoading] = useState(true);
  const [quotaError, setQuotaError] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [notificationPermission, setNotificationPermission] =
    useState<BrowserNotificationPermission>(
      getBrowserNotificationPermission,
    );

  const fetchModels = useCallback(async (retries = 3) => {
    for (let i = 0; i < retries; i++) {
      try {
        const data = await api.models();
        setModels(data.clientModelConfigs ?? []);
        setFetchError(false);
        return;
      } catch {
        if (i < retries - 1) {
          await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
        }
      }
    }
    setFetchError(true);
  }, []);

  const fetchQuota = useCallback(async () => {
    setQuotaLoading(true);
    try {
      if (typeof api.quota === "function") {
        const data = await api.quota();
        setQuota(data);
        setQuotaError(false);
        return;
      }
      throw new Error("quota endpoint unavailable");
    } catch {
      try {
        const data = await api.models();
        const configs = data.clientModelConfigs ?? [];
        if (configs.length > 0) {
          setQuota({
            models: configs.map((m) => ({
              label: m.label,
              model: m.modelOrAlias.model,
              remainingFraction: m.quotaInfo?.remainingFraction ?? 1,
              ...(m.quotaInfo?.resetTime
                ? { resetTime: m.quotaInfo.resetTime }
                : {}),
            })),
          });
          setQuotaError(false);
          return;
        }
      } catch {
        // Ignore fallback failure and show error state below.
      }
      setQuotaError(true);
    } finally {
      setQuotaLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchModels();
    void fetchQuota();
  }, [fetchModels, fetchQuota]);

  useEffect(() => {
    const syncPermission = () => {
      setNotificationPermission(getBrowserNotificationPermission());
    };

    window.addEventListener("focus", syncPermission);
    return () => window.removeEventListener("focus", syncPermission);
  }, []);

  useEffect(() => {
    if (
      settings.browserNotificationsEnabled &&
      notificationPermission !== "granted"
    ) {
      onUpdate({ browserNotificationsEnabled: false });
    }
  }, [notificationPermission, onUpdate, settings.browserNotificationsEnabled]);

  const flashSaved = useCallback(() => {
    setSavedFlash(true);
    const timer = setTimeout(() => setSavedFlash(false), 1500);
    return () => clearTimeout(timer);
  }, []);

  const handleModelChange = useCallback(
    (modelId: string) => {
      const value = modelId === "__none__" ? null : modelId;
      onUpdate({ defaultModel: value });
      flashSaved();
    },
    [onUpdate, flashSaved],
  );

  const handlePermissionPresetChange = useCallback(
    (value: string) => {
      onUpdate({ defaultPermissionPreset: value as PermissionPreset });
      flashSaved();
    },
    [onUpdate, flashSaved],
  );

  const handleNotificationsChange = useCallback(
    async (checked: boolean) => {
      if (!checked) {
        onUpdate({ browserNotificationsEnabled: false });
        flashSaved();
        return;
      }

      const permission = await requestBrowserNotificationPermission();
      setNotificationPermission(permission);
      onUpdate({ browserNotificationsEnabled: permission === "granted" });
      flashSaved();
    },
    [onUpdate, flashSaved],
  );

  const handleTargetAppChange = useCallback(
    (value: string) => {
      onUpdate({ targetApp: value as TargetApp });
      flashSaved();
    },
    [onUpdate, flashSaved],
  );

  const handleLanguageChange = useCallback(
    (value: string) => {
      onUpdate({ language: value as Locale });
      flashSaved();
    },
    [onUpdate, flashSaved],
  );

  const handleThemeChange = useCallback(
    (value: string) => {
      onUpdate({ theme: value as ThemeMode });
      flashSaved();
    },
    [onUpdate, flashSaved],
  );

  const handleAutoTranslateChange = useCallback(
    (checked: boolean) => {
      onUpdate({ autoTranslatePlan: checked });
      flashSaved();
    },
    [onUpdate, flashSaved],
  );

  const handleReset = useCallback(() => {
    onUpdate({
      language: DEFAULT_LOCALE,
      theme: "dark",
      autoTranslatePlan: true,
      defaultModel: null,
      defaultPlannerType: "conversational",
      defaultPermissionPreset: "AGENT_PERMISSION_PRESET_REQUEST_REVIEW",
      browserNotificationsEnabled: false,
      targetApp: "all",
    });
    flashSaved();
  }, [onUpdate, flashSaved]);

  const notificationsChecked =
    settings.browserNotificationsEnabled &&
    notificationPermission === "granted";
  const notificationsDisabled = notificationPermission === "unsupported";
  const notificationStatus =
    notificationPermission === "unsupported"
      ? t.notificationUnsupported
      : notificationPermission === "denied"
        ? t.notificationBlocked
        : notificationsChecked
          ? t.notificationOn
          : t.notificationOff;

  const quotaPools = quota ? groupModelQuotas(quota.models) : [];
  const quotaCredits = (quota?.availableCredits ?? [])
    .map((credit) => credit.creditAmount?.trim())
    .filter((amount): amount is string => Boolean(amount));

  return (
    <div className="settings-panel">
      <div className="settings-header">
        <button
          className="settings-back-btn"
          onClick={onBack}
          title={t.backToChat}
        >
          <IconChevronLeft size={18} />
        </button>
        <h1 className="settings-title">{t.settingsTitle}</h1>
        <span className={`settings-saved-badge ${savedFlash ? "visible" : ""}`}>
          <IconCheck size={12} /> {t.saved}
        </span>
      </div>

      <div className="settings-body">
        {/* ── Quota ── */}
        <div className="settings-section">
          <div className="settings-section-header">
            <h2 className="settings-section-title">{t.quotaSection}</h2>
            <button
              type="button"
              className="settings-refresh-btn"
              disabled={quotaLoading}
              onClick={() => {
                void fetchQuota();
                void fetchModels();
              }}
            >
              {quotaLoading ? t.quotaRefreshing : `⟳ ${t.quotaRefresh}`}
            </button>
          </div>
          {quotaLoading && !quota ? (
            <div className="settings-row">
              <span className="settings-row-desc">{t.quotaLoading}</span>
            </div>
          ) : quotaError && !quota ? (
            <div className="settings-row">
              <span className="settings-row-desc">{t.quotaLoadError}</span>
            </div>
          ) : (
            <>
              {(quota?.planName || quota?.email || quotaCredits.length > 0) && (
                <div className="settings-row quota-summary-row">
                  <div className="quota-summary-left">
                    {quota?.planName && (
                      <span className="quota-plan-badge">{quota.planName}</span>
                    )}
                    {quota?.email && (
                      <span className="quota-email">{quota.email}</span>
                    )}
                  </div>
                  {quotaCredits.length > 0 && (
                    <span className="quota-credits-badge">
                      {t.quotaCredits}: {quotaCredits.join(" · ")}
                    </span>
                  )}
                </div>
              )}
              {quota?.groups && quota.groups.length > 0 ? (
                quota.groups.map((group) => (
                  <div
                    key={group.displayName}
                    className="settings-row quota-group-card"
                  >
                    <div className="quota-group-title">
                      {localizeQuotaGroupName(group.displayName, locale)}
                    </div>
                    {group.buckets.map((bucket) => {
                      const pct = Math.round(
                        Math.max(0, Math.min(1, bucket.remainingFraction)) *
                          100,
                      );
                      const tone = quotaToneClass(pct);
                      const resetLabel = formatResetTime(
                        bucket.resetTime,
                        locale,
                      );
                      return (
                        <div
                          key={bucket.bucketId || bucket.window}
                          className="quota-bucket-row"
                        >
                          <div className="quota-bucket-info">
                            <span className="quota-bucket-label">
                              {localizeQuotaWindow(
                                bucket.window,
                                bucket.displayName,
                                locale,
                              )}
                            </span>
                            {resetLabel && (
                              <span className="quota-reset-time">
                                {resetLabel}
                              </span>
                            )}
                          </div>
                          <div className="quota-bucket-right">
                            <span className={`quota-percent ${tone}`}>
                              {t.quotaRemaining} {pct}%
                            </span>
                            <QuotaRing percentage={pct} tone={tone} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))
              ) : quotaPools.length === 0 ? (
                <div className="settings-row">
                  <span className="settings-row-desc">{t.quotaEmpty}</span>
                </div>
              ) : (
                quotaPools.map((pool) => {
                  const resetLabel = formatResetTime(pool.resetTime, locale);
                  const tone = quotaToneClass(pool.percentage);
                  return (
                    <div key={pool.id} className="settings-row quota-pool-card">
                      <div className="quota-pool-top">
                        <span className="settings-row-label">{pool.title}</span>
                        <span className={`quota-percent ${tone}`}>
                          {t.quotaRemaining} {pool.percentage}%
                        </span>
                      </div>
                      <div className="quota-progress-track">
                        <div
                          className={`quota-progress-fill ${tone}`}
                          style={{ width: `${pool.percentage}%` }}
                        />
                      </div>
                      <div className="quota-pool-meta">
                        {resetLabel && (
                          <span className="quota-reset-time">{resetLabel}</span>
                        )}
                        {pool.families.length > 1 && (
                          <span className="quota-families">
                            {pool.families.join(" · ")}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>

        {/* ── Token Usage ── */}
        <TokenUsageSection targetApp={settings.targetApp} />

        {/* ── Appearance ── */}
        <div className="settings-section">
          <h2 className="settings-section-title">{t.appearanceSection}</h2>
          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-label">{t.themeLabel}</span>
              <span className="settings-row-desc">{t.themeDesc}</span>
            </div>
            <select
              className="settings-select"
              value={settings.theme ?? "dark"}
              onChange={(e) => handleThemeChange(e.target.value)}
            >
              <option value="dark">{t.themeDark}</option>
              <option value="light">{t.themeLight}</option>
              <option value="system">{t.themeSystem}</option>
            </select>
          </div>
        </div>

        {/* ── Language ── */}
        <div className="settings-section">
          <h2 className="settings-section-title">{t.languageSection}</h2>
          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-label">{t.languageLabel}</span>
              <span className="settings-row-desc">{t.languageDesc}</span>
            </div>
            <select
              className="settings-select"
              value={settings.language}
              onChange={(e) => handleLanguageChange(e.target.value)}
            >
              <option value="zh-CN">{t.languageZh}</option>
              <option value="en">{t.languageEn}</option>
            </select>
          </div>
          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-label">
                {t.autoTranslatePlanLabel}
              </span>
              <span className="settings-row-desc">
                {t.autoTranslatePlanDesc}
              </span>
            </div>
            <div className="settings-notification-control">
              <span className="settings-permission-status">
                {settings.autoTranslatePlan !== false
                  ? t.planTranslateOn
                  : t.planTranslateOff}
              </span>
              <label className="settings-switch">
                <input
                  type="checkbox"
                  checked={settings.autoTranslatePlan !== false}
                  onChange={(e) => handleAutoTranslateChange(e.target.checked)}
                  aria-label={t.autoTranslatePlanLabel}
                />
                <span className="settings-switch-track" />
              </label>
            </div>
          </div>
        </div>

        {/* ── Target AI Engine ── */}
        <div className="settings-section">
          <h2 className="settings-section-title">{t.targetAiEngineSection}</h2>
          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-label">{t.languageServerTargetLabel}</span>
              <span className="settings-row-desc">
                {t.languageServerTargetDesc}
              </span>
            </div>
            <select
              className="settings-select"
              value={settings.targetApp ?? "all"}
              onChange={(e) => handleTargetAppChange(e.target.value)}
            >
              <option value="all">{t.allEngines}</option>
              <option value="antigravity">🚀 Antigravity 2</option>
              <option value="antigravity-ide">⚡ Antigravity IDE</option>
            </select>
          </div>
        </div>
        {/* ── Model ── */}
        <div className="settings-section">
          <h2 className="settings-section-title">{t.modelSection}</h2>
          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-label">{t.defaultModelLabel}</span>
              <span className="settings-row-desc">
                {t.defaultModelDesc}
              </span>
            </div>
            <select
              className="settings-select"
              value={settings.defaultModel ?? "__none__"}
              onChange={(e) => handleModelChange(e.target.value)}
            >
              <option value="__none__">{t.serverDefault}</option>
              {fetchError && (
                <option disabled>{t.failedLoadModels}</option>
              )}
              {models.map((m) => (
                <option key={m.modelOrAlias.model} value={m.modelOrAlias.model}>
                  {m.label}
                  {m.supportsImages ? t.visionTag : ""}
                  {m.isRecommended ? t.recommendedTag : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* ── Execution Permission Mode ── */}
        <div className="settings-section">
          <h2 className="settings-section-title">
            {t.permissionPresetSection}
          </h2>
          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-label">
                {t.defaultPermissionPresetLabel}
              </span>
              <span className="settings-row-desc">
                {t.defaultPermissionPresetDesc}
              </span>
            </div>
            <select
              className="settings-select"
              value={
                settings.defaultPermissionPreset ??
                "AGENT_PERMISSION_PRESET_REQUEST_REVIEW"
              }
              onChange={(e) => handlePermissionPresetChange(e.target.value)}
            >
              <option value="AGENT_PERMISSION_PRESET_REQUEST_REVIEW">
                {t.permRequestReviewLabel}
              </option>
              <option value="AGENT_PERMISSION_PRESET_AUTO">
                {t.permAutoLabel}
              </option>
              <option value="AGENT_PERMISSION_PRESET_TURBO">
                {t.permTurboLabel}
              </option>
            </select>
          </div>
        </div>

        {/* Notifications */}
        <div className="settings-section">
          <h2 className="settings-section-title">{t.notificationsSection}</h2>
          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-label">{t.browserNotificationsLabel}</span>
              <span className="settings-row-desc">
                {t.browserNotificationsDesc}
              </span>
            </div>
            <div className="settings-notification-control">
              <span className="settings-permission-status">
                {notificationStatus}
              </span>
              <label className="settings-switch">
                <input
                  type="checkbox"
                  checked={notificationsChecked}
                  disabled={notificationsDisabled}
                  onChange={(e) => {
                    void handleNotificationsChange(e.target.checked);
                  }}
                  aria-label={t.browserNotificationsLabel}
                />
                <span className="settings-switch-track" />
              </label>
            </div>
          </div>
        </div>

        {/* ── Reset ── */}
        <button className="settings-reset-btn" onClick={handleReset}>
          {t.resetSettings}
        </button>
      </div>
    </div>
  );
}
