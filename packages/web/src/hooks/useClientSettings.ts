/**
 * Global client settings stored in localStorage.
 *
 * A single key (`porta:settings`) holds all settings across workspaces.
 * Cross-tab sync via the `storage` event.
 */

import { useState, useEffect, useCallback } from "react";
import type { ClientSettings, ThemeMode } from "../types";
import { DEFAULT_LOCALE, setLocale } from "../i18n";

const STORAGE_KEY = "porta:settings";

const DEFAULT_SETTINGS: ClientSettings = {
  language: DEFAULT_LOCALE,
  theme: "dark",
  autoTranslatePlan: true,
  defaultModel: null,
  defaultPlannerType: "conversational",
  defaultPermissionPreset: "AGENT_PERMISSION_PRESET_REQUEST_REVIEW",
  browserNotificationsEnabled: false,
  targetApp: "all",
};

export function resolveTheme(mode: ThemeMode | undefined): "dark" | "light" {
  if (mode === "light" || mode === "dark") return mode;
  if (
    mode === "system" &&
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches
  ) {
    return "light";
  }
  return "dark";
}

export function applyTheme(mode: ThemeMode | undefined): void {
  if (typeof document === "undefined") return;
  const resolved = resolveTheme(mode);
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", resolved === "light" ? "#f6f7f9" : "#0d0f13");
  }
}

function readSettings(): ClientSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    if (parsed.defaultModel === "MODEL_PLACEHOLDER_M36") {
      parsed.defaultModel = null;
    }
    if (parsed.language !== "zh-CN" && parsed.language !== "en") {
      parsed.language = DEFAULT_LOCALE;
    }
    if (
      parsed.theme !== "dark" &&
      parsed.theme !== "light" &&
      parsed.theme !== "system"
    ) {
      parsed.theme = "dark";
    }
    if (typeof parsed.autoTranslatePlan !== "boolean") {
      parsed.autoTranslatePlan = true;
    }
    return parsed;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeSettings(settings: ClientSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or unavailable — silently degrade
  }
}

export function useClientSettings() {
  const [settings, setSettings] = useState<ClientSettings>(readSettings);

  useEffect(() => {
    setLocale(settings.language);
  }, [settings.language]);

  useEffect(() => {
    applyTheme(settings.theme);
    if (
      settings.theme !== "system" ||
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => applyTheme("system");
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, [settings.theme]);

  // Listen for cross-tab storage events
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        const next = readSettings();
        setLocale(next.language);
        applyTheme(next.theme);
        setSettings(next);
      }
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, []);

  const updateSettings = useCallback((patch: Partial<ClientSettings>) => {
    if (patch.language) {
      setLocale(patch.language);
    }
    if (patch.theme) {
      applyTheme(patch.theme);
    }
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      writeSettings(next);
      return next;
    });
  }, []);

  return { settings, updateSettings } as const;
}
