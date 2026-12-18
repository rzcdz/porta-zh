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
import { api } from "../api/client";
import { DEFAULT_LOCALE, useI18n, type Locale } from "../i18n";
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  type BrowserNotificationPermission,
} from "../utils/browserNotifications";
import type { ClientSettings, TargetApp } from "../types";
import type { PlannerType } from "./ChatInput";

interface ModelConfig {
  label: string;
  modelOrAlias: { model: string };
  supportsImages: boolean;
  isRecommended: boolean;
  quotaInfo?: { remainingFraction: number };
}

interface Props {
  settings: ClientSettings;
  onUpdate: (patch: Partial<ClientSettings>) => void;
  onBack: () => void;
}

export function SettingsPanel({ settings, onUpdate, onBack }: Props) {
  const { t } = useI18n();
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [fetchError, setFetchError] = useState(false);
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

  useEffect(() => {
    fetchModels();
  }, [fetchModels]);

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

  const handlePlannerChange = useCallback(
    (value: string) => {
      onUpdate({ defaultPlannerType: value as PlannerType });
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

  const handleReset = useCallback(() => {
    onUpdate({
      language: DEFAULT_LOCALE,
      defaultModel: null,
      defaultPlannerType: "conversational",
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

        {/* ── Planner ── */}
        <div className="settings-section">
          <h2 className="settings-section-title">{t.plannerSection}</h2>
          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-label">{t.defaultModeLabel}</span>
              <span className="settings-row-desc">
                {t.defaultModeDesc}
              </span>
            </div>
            <select
              className="settings-select"
              value={settings.defaultPlannerType}
              onChange={(e) => handlePlannerChange(e.target.value)}
            >
              <option value="conversational">{t.plannerFastLabel}</option>
              <option value="planning">{t.plannerPlanLabel}</option>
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
