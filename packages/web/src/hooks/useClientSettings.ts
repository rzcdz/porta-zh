/**
 * Global client settings stored in localStorage.
 *
 * A single key (`porta:settings`) holds all settings across workspaces.
 * Cross-tab sync via the `storage` event.
 */

import { useState, useEffect, useCallback } from "react";
import type { ClientSettings } from "../types";
import { DEFAULT_LOCALE, setLocale } from "../i18n";

const STORAGE_KEY = "porta:settings";

const DEFAULT_SETTINGS: ClientSettings = {
  language: DEFAULT_LOCALE,
  defaultModel: null,
  defaultPlannerType: "conversational",
  browserNotificationsEnabled: false,
  targetApp: "all",
};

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

  // Listen for cross-tab storage events
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        const next = readSettings();
        setLocale(next.language);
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
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      writeSettings(next);
      return next;
    });
  }, []);

  return { settings, updateSettings } as const;
}
