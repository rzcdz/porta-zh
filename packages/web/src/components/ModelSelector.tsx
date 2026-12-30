import { useState, useEffect, useRef, useCallback } from "react";
import { api } from "../api/client";
import { useI18n } from "../i18n";
import { IconCamera } from "./Icons";
import type { ModelCatalog, TargetApp } from "../types";

interface ModelConfig {
  label: string;
  modelOrAlias: { model: string };
  modelId?: string;
  supportsImages: boolean;
  isRecommended: boolean;
  quotaInfo?: { remainingFraction: number; resetTime?: string };
}

interface Props {
  selectedModel: string | null;
  onSelect: (model: string) => void;
  onResolveDefault?: (model: string) => void;
  onModelsLoaded?: (catalog: ModelCatalog) => void;
  targetApp?: TargetApp;
}

function hasModelId(models: ModelConfig[], modelId: string | null): boolean {
  return Boolean(
    modelId && models.some((m) => m.modelOrAlias.model === modelId),
  );
}

function resolveDefaultModelId(
  models: ModelConfig[],
  serverDefault: string | null,
): string | null {
  if (hasModelId(models, serverDefault)) return serverDefault;
  return (
    models.find((m) => m.isRecommended)?.modelOrAlias.model ??
    models[0]?.modelOrAlias.model ??
    null
  );
}

export function ModelSelector({
  selectedModel,
  onSelect,
  onResolveDefault,
  onModelsLoaded,
  targetApp,
}: Props) {
  const { t } = useI18n();
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [defaultModel, setDefaultModel] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [fetchError, setFetchError] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const selectedModelRef = useRef(selectedModel);
  selectedModelRef.current = selectedModel;
  const onResolveDefaultRef = useRef(onResolveDefault);
  onResolveDefaultRef.current = onResolveDefault;
  const onModelsLoadedRef = useRef(onModelsLoaded);
  onModelsLoadedRef.current = onModelsLoaded;

  const fetchModels = useCallback(async (retries = 3) => {
    for (let i = 0; i < retries; i++) {
      try {
        const data = await api.models();
        const nextModels = data.clientModelConfigs ?? [];
        const serverDefault =
          data.defaultOverrideModelConfig?.modelOrAlias?.model ?? null;
        const desktopDefault = data.desktopDefaultModel ?? null;
        const nextDefault = hasModelId(nextModels, desktopDefault)
          ? desktopDefault
          : serverDefault;
        setModels(nextModels);
        setDefaultModel(nextDefault);
        setFetchError(false);
        onModelsLoadedRef.current?.({
          models: nextModels,
          deprecatedModelReplacements: data.deprecatedModelReplacements,
          desktopDefaultModel: desktopDefault,
          serverDefaultModel: serverDefault,
        });
        if (
          nextModels.length > 0 &&
          !hasModelId(nextModels, selectedModelRef.current)
        ) {
          const fallback = resolveDefaultModelId(nextModels, nextDefault);
          if (fallback) {
            onResolveDefaultRef.current?.(fallback);
          }
        }
        return;
      } catch {
        if (i < retries - 1) {
          await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
        }
      }
    }
    setFetchError(true);
    onModelsLoadedRef.current?.({ models: [] });
  }, []);

  useEffect(() => {
    fetchModels();
  }, [fetchModels, targetApp]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const isSelectedValid = hasModelId(models, selectedModel);
  const resolvedDefault = resolveDefaultModelId(models, defaultModel);

  useEffect(() => {
    if (models.length > 0 && !isSelectedValid && resolvedDefault) {
      onResolveDefault?.(resolvedDefault);
    }
  }, [models.length, isSelectedValid, resolvedDefault, onResolveDefault]);

  const active = isSelectedValid ? selectedModel : resolvedDefault;
  const activeLabel =
    models.find((m) => m.modelOrAlias.model === active)?.label ?? t.modelFallback;

  return (
    <div className="model-selector" ref={ref}>
      <button
        className="model-selector-btn"
        onClick={() => {
          if (fetchError || models.length === 0) fetchModels();
          setOpen((v) => !v);
        }}
        title={t.selectModel}
      >
        <span className="model-selector-label">{activeLabel}</span>
        <span className="model-selector-caret">▾</span>
      </button>
      {open && (
        <div className="model-selector-dropdown">
          {fetchError && (
            <button
              className="model-option"
              onClick={() => fetchModels()}
              style={{
                color: "var(--text-tertiary)",
                justifyContent: "center",
              }}
            >
              {t.retryLoadingModels}
            </button>
          )}
          {models.map((m) => {
            const isActive = m.modelOrAlias.model === active;
            const quota = m.quotaInfo?.remainingFraction ?? 1;
            return (
              <button
                key={m.modelOrAlias.model}
                className={`model-option ${isActive ? "active" : ""}`}
                onClick={() => {
                  onSelect(m.modelOrAlias.model);
                  setOpen(false);
                }}
              >
                <span className="model-option-label">{m.label}</span>
                <span className="model-option-meta">
                  {m.supportsImages && (
                    <>
                      <IconCamera size={12} />{" "}
                    </>
                  )}
                  {quota < 1 && (
                    <span
                      className="model-quota"
                      style={{
                        color: quota < 0.2 ? "var(--status-error)" : "inherit",
                      }}
                    >
                      {Math.round(quota * 100)}%
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
