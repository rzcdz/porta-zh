import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { ModelSelector } from "./ModelSelector";
import { TokenCapsule } from "./TokenCapsule";
import { QuotaCapsule } from "./QuotaCapsule";
import { ImageLightbox } from "./ImageLightbox";
import {
  SuggestionMenu,
  detectTrigger,
  mapMentionSuggestions,
  mapSlashSuggestions,
  type ActiveTrigger,
  type SuggestionOption,
} from "./SuggestionMenu";
import {
  IconPaperclip,
  IconLock,
  IconShield,
  IconShieldAlert,
  IconCheck,
} from "./Icons";
import { api } from "../api/client";
import { useI18n } from "../i18n";
import type {
  MediaAttachment,
  MentionSuggestion,
  ModelCatalog,
  PermissionPreset,
  SlashSuggestion,
  TargetApp,
} from "../types";
import { prepareAttachments } from "../utils/imageAttachments";
const ALLOWED_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/svg+xml",
  "image/webp",
];

export type PlannerType = "conversational" | "planning";

interface Props {
  onSend: (
    text: string,
    model: string | null,
    media?: MediaAttachment[],
    plannerType?: PlannerType,
  ) => void;
  onStop: () => void;
  isRunning: boolean;
  disabled?: boolean;
  draft: string;
  onDraftChange: (text: string) => void;
  /** Default model from client settings; used as initial selection. */
  defaultModel?: string | null;
  /** Called when the user explicitly selects a model in the input dropdown. */
  onModelChange?: (model: string) => void;
  /** Called when the model catalog finishes loading from /api/models. */
  onModelsLoaded?: (catalog: ModelCatalog) => void;
  /** Default planner type from client settings. */
  defaultPlannerType?: PlannerType;
  /** Current execution permission preset for this conversation. */
  permissionPreset?: PermissionPreset;
  /** Called when the user selects an execution permission preset. */
  onPermissionPresetChange?: (preset: PermissionPreset) => void;
  /** Active workspace URI used for / and @ suggestions. */
  workspaceUri?: string;
  /** Active conversation ID used for live token telemetry capsule. */
  cascadeId?: string | null;
  /** Target Antigravity engine filter for token telemetry. */
  targetApp?: TargetApp;
  /** Incremented after sends/actions to refresh token telemetry immediately. */
  tokenRefreshKey?: number;
}

interface AttachmentPreview {
  file: File;
  dataUrl: string;
}

function PermissionPresetSelector({
  value,
  onSelect,
}: {
  value: PermissionPreset;
  onSelect: (v: PermissionPreset) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const options: {
    value: PermissionPreset;
    label: string;
    desc: string;
    icon: React.ReactNode;
  }[] = [
    {
      value: "AGENT_PERMISSION_PRESET_REQUEST_REVIEW",
      label: t.permRequestReviewLabel,
      desc: t.permRequestReviewDesc,
      icon: <IconLock size={14} />,
    },
    {
      value: "AGENT_PERMISSION_PRESET_AUTO",
      label: t.permAutoLabel,
      desc: t.permAutoDesc,
      icon: <IconShield size={14} />,
    },
    {
      value: "AGENT_PERMISSION_PRESET_TURBO",
      label: t.permTurboLabel,
      desc: t.permTurboDesc,
      icon: <IconShieldAlert size={14} />,
    },
  ];

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("touchstart", handler, { passive: true });
    document.addEventListener("keydown", keyHandler);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("touchstart", handler);
      document.removeEventListener("keydown", keyHandler);
    };
  }, [open]);

  const active =
    options.find((o) => o.value === value) ?? options[0];

  return (
    <div className="model-selector permission-selector" ref={ref}>
      <button
        type="button"
        className="model-selector-btn permission-selector-btn"
        onClick={() => setOpen((v) => !v)}
        title={t.selectPermissionPreset}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="permission-trigger-icon" aria-hidden="true">
          {active.icon}
        </span>
        <span className="model-selector-label">{active.label}</span>
        <span className="model-selector-caret">▾</span>
      </button>
      {open && (
        <div
          className="model-selector-dropdown permission-selector-dropdown"
          role="menu"
        >
          <div className="permission-dropdown-header">
            {t.permissionPresetHeader}
          </div>
          {options.map((opt) => {
            const isActive = opt.value === active.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="menuitemradio"
                aria-checked={isActive}
                className={`permission-option${isActive ? " active" : ""}`}
                onClick={() => {
                  onSelect(opt.value);
                  setOpen(false);
                }}
              >
                <span className="permission-option-icon" aria-hidden="true">
                  {opt.icon}
                </span>
                <span className="permission-option-body">
                  <span className="permission-option-label">{opt.label}</span>
                  <span className="permission-option-desc">{opt.desc}</span>
                </span>
                {isActive && (
                  <span className="permission-option-check" aria-hidden="true">
                    <IconCheck size={14} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ChatInput({
  onSend,
  onStop,
  isRunning,
  disabled,
  draft,
  onDraftChange,
  defaultModel,
  onModelChange,
  onModelsLoaded,
  defaultPlannerType,
  permissionPreset,
  onPermissionPresetChange,
  workspaceUri,
  cascadeId,
  targetApp,
  tokenRefreshKey,
}: Props) {
  const { locale, t } = useI18n();
  const effectiveDefault = defaultModel ?? null;
  const [model, setModel] = useState<string | null>(effectiveDefault);

  // Sync model when settings change
  useEffect(() => {
    setModel(effectiveDefault);
  }, [effectiveDefault]);

  const handleUserModelSelect = useCallback(
    (nextModel: string) => {
      setModel(nextModel);
      onModelChange?.(nextModel);
    },
    [onModelChange],
  );

  const effectivePlanner = defaultPlannerType ?? "conversational";
  const plannerType: PlannerType = effectivePlanner;
  const effectivePermission: PermissionPreset =
    permissionPreset ?? "AGENT_PERMISSION_PRESET_REQUEST_REVIEW";
  const [localPermission, setLocalPermission] =
    useState<PermissionPreset>(effectivePermission);

  useEffect(() => {
    setLocalPermission(effectivePermission);
  }, [effectivePermission]);

  const handlePermissionSelect = useCallback(
    (next: PermissionPreset) => {
      setLocalPermission(next);
      onPermissionPresetChange?.(next);
    },
    [onPermissionPresetChange],
  );
  const [attachments, setAttachments] = useState<AttachmentPreview[]>([]);
  const [previewAttachment, setPreviewAttachment] =
    useState<AttachmentPreview | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isPreparingAttachments, setIsPreparingAttachments] = useState(false);
  const fileErrorTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputAreaRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);

  // ── / and @ suggestion menu state ──
  const [trigger, setTrigger] = useState<ActiveTrigger | null>(null);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [slashItems, setSlashItems] = useState<SlashSuggestion[] | null>(null);
  const [slashLoading, setSlashLoading] = useState(false);
  const [mentionItems, setMentionItems] = useState<MentionSuggestion[]>([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const slashWorkspaceRef = useRef<string | undefined>(undefined);
  const slashLoadedRef = useRef(false);
  const slashInFlightRef = useRef(false);
  const mentionReqIdRef = useRef(0);

  const triggerKey = trigger ? `${trigger.kind}:${trigger.start}` : null;
  const menuOpen = trigger !== null && triggerKey !== dismissedKey;

  const updateTriggerFromElement = useCallback(
    (value: string, caret: number | null | undefined) => {
      const next = detectTrigger(value, caret ?? value.length);
      setTrigger(next);
      if (!next) {
        setDismissedKey(null);
      } else {
        setActiveIndex(0);
      }
    },
    [],
  );

  // Clear trigger when draft is cleared externally (e.g. submit or switch chat)
  useEffect(() => {
    if (!draft) {
      setTrigger(null);
      setDismissedKey(null);
    }
  }, [draft]);

  // Reset cached slash items when workspace changes
  useEffect(() => {
    if (slashWorkspaceRef.current !== workspaceUri) {
      slashWorkspaceRef.current = workspaceUri;
      slashLoadedRef.current = false;
      slashInFlightRef.current = false;
      setSlashItems(null);
    }
  }, [workspaceUri]);

  // Close menu when tapping/clicking outside input area
  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (
        inputAreaRef.current &&
        !inputAreaRef.current.contains(e.target as Node)
      ) {
        setDismissedKey(triggerKey);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside, { passive: true });
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
    };
  }, [menuOpen, triggerKey]);

  // Load slash commands/workflows/skills once per workspace
  useEffect(() => {
    if (!menuOpen || trigger?.kind !== "slash") return;
    if (slashLoadedRef.current || slashInFlightRef.current) return;
    const reqWorkspace = workspaceUri;
    slashInFlightRef.current = true;
    setSlashLoading(true);
    api
      .slashSuggestions(workspaceUri)
      .then((res) => {
        if (slashWorkspaceRef.current !== reqWorkspace) return;
        slashLoadedRef.current = true;
        setSlashItems(res.items ?? []);
      })
      .catch(() => {
        if (slashWorkspaceRef.current !== reqWorkspace) return;
        setSlashItems([]);
      })
      .finally(() => {
        if (slashWorkspaceRef.current === reqWorkspace) {
          slashInFlightRef.current = false;
          setSlashLoading(false);
        }
      });
  }, [menuOpen, trigger?.kind, workspaceUri]);

  // Load @ mentions (immediate on empty query, debounced while typing)
  useEffect(() => {
    if (!menuOpen || trigger?.kind !== "mention") return;
    const query = trigger.query;
    const reqId = ++mentionReqIdRef.current;
    const delay = query ? 120 : 0;
    setMentionLoading(true);

    const timer = setTimeout(() => {
      api
        .mentionSuggestions(workspaceUri, query, 30)
        .then((res) => {
          if (mentionReqIdRef.current === reqId) {
            setMentionItems(res.items ?? []);
          }
        })
        .catch(() => {
          if (mentionReqIdRef.current === reqId) {
            setMentionItems([]);
          }
        })
        .finally(() => {
          if (mentionReqIdRef.current === reqId) {
            setMentionLoading(false);
          }
        });
    }, delay);

    return () => clearTimeout(timer);
  }, [menuOpen, trigger?.kind, trigger?.query, workspaceUri]);

  const options = useMemo<SuggestionOption[]>(() => {
    if (!menuOpen || !trigger) return [];
    if (trigger.kind === "slash") {
      return mapSlashSuggestions(slashItems ?? [], trigger.query, locale, {
        command: t.suggestionCatCommand,
        workflow: t.suggestionCatWorkflow,
        skill: t.suggestionCatSkill,
      });
    }
    return mapMentionSuggestions(mentionItems, {
      file: t.suggestionCatFile,
      folder: t.suggestionCatFolder,
      rule: t.suggestionCatRule,
      mcp: t.suggestionCatMcp,
      conversation: t.suggestionCatConversation,
    });
  }, [menuOpen, trigger, slashItems, mentionItems, locale, t]);

  const clampedActiveIndex =
    options.length > 0 ? Math.min(activeIndex, options.length - 1) : 0;

  const applySuggestion = useCallback(
    (option: SuggestionOption) => {
      if (!trigger) return;
      const nextText =
        draft.slice(0, trigger.start) +
        option.insertText +
        draft.slice(trigger.end);
      const nextCaret = trigger.start + option.insertText.length;
      onDraftChange(nextText);
      setTrigger(null);
      setDismissedKey(null);
      setActiveIndex(0);

      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      });
    },
    [draft, trigger, onDraftChange],
  );

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 200) + "px";
  }, [draft]);

  const showFileError = useCallback((msg: string) => {
    setFileError(msg);
    if (fileErrorTimer.current) clearTimeout(fileErrorTimer.current);
    fileErrorTimer.current = setTimeout(() => setFileError(null), 4000);
  }, []);

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const fileArray = Array.from(files);
      for (const file of fileArray) {
        if (!ALLOWED_TYPES.includes(file.type)) {
          showFileError(t.unsupportedFileType(file.type));
          continue;
        }
        const dataUrl = URL.createObjectURL(file);
        setAttachments((prev) => {
          if (prev.length >= 5) return prev; // max 5 attachments
          return [...prev, { file, dataUrl }];
        });
      }
    },
    [showFileError, t],
  );

  const removeAttachment = useCallback(
    (index: number) => {
      const removed = attachments[index];
      if (removed) {
        setPreviewAttachment((cur) =>
          cur?.dataUrl === removed.dataUrl ? null : cur,
        );
        URL.revokeObjectURL(removed.dataUrl);
      }
      setAttachments((prev) => prev.filter((_, i) => i !== index));
    },
    [attachments],
  );

  const handleSubmit = useCallback(async () => {
    const trimmed = draft.trim();
    if ((!trimmed && attachments.length === 0) || disabled || isPreparingAttachments) {
      return;
    }

    setIsPreparingAttachments(true);

    try {
      let media: MediaAttachment[] | undefined;
      if (attachments.length > 0) {
        const prepared = await prepareAttachments(attachments.map((a) => a.file));
        media = prepared.map((attachment) => ({
          mimeType: attachment.mimeType,
          inlineData: attachment.inlineData,
        }));
      }

      onSend(trimmed || " ", model, media, plannerType);
      onDraftChange("");
      setTrigger(null);
      setDismissedKey(null);
      setPreviewAttachment(null);
      attachments.forEach((attachment) => {
        URL.revokeObjectURL(attachment.dataUrl);
      });
      setAttachments([]);
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    } catch (err) {
      showFileError(
        err instanceof Error ? err.message : t.failedProcessAttachments,
      );
    } finally {
      setIsPreparingAttachments(false);
    }
  }, [
    draft,
    attachments,
    disabled,
    isPreparingAttachments,
    onSend,
    model,
    plannerType,
    onDraftChange,
    showFileError,
    t,
  ]);

  const inputDisabled = disabled || isPreparingAttachments;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (composingRef.current || e.nativeEvent.isComposing) return;

    if (menuOpen) {
      if (e.key === "ArrowDown" && options.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % options.length);
        return;
      }
      if (e.key === "ArrowUp" && options.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedKey(triggerKey);
        return;
      }
      if (
        (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) &&
        options.length > 0
      ) {
        e.preventDefault();
        applySuggestion(options[clampedActiveIndex]);
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      // On mobile, Enter inserts a newline — send via button only
      if (window.innerWidth <= 480 || inputDisabled) return;
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    onDraftChange(val);
    updateTriggerFromElement(val, e.target.selectionStart);
    const el = e.target;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 200) + "px";
  };

  const handleCaretUpdate = (
    e:
      | React.SyntheticEvent<HTMLTextAreaElement>
      | React.KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    if (composingRef.current) return;
    if ("key" in e) {
      if (
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        e.key === "Enter" ||
        e.key === "Escape" ||
        e.key === "Tab"
      ) {
        return;
      }
    }
    const el = e.currentTarget;
    updateTriggerFromElement(el.value, el.selectionStart);
  };

  // Paste handler for images
  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const items = e.clipboardData.items;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        addFiles(imageFiles);
      }
    },
    [addFiles],
  );

  // Drag & drop
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(true);
  }, []);

  const handleDragLeave = useCallback(() => {
    setDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      if (e.dataTransfer.files.length > 0) {
        addFiles(e.dataTransfer.files);
      }
    },
    [addFiles],
  );

  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (e.target.files) {
        addFiles(e.target.files);
        e.target.value = ""; // reset so same file can be selected again
      }
    },
    [addFiles],
  );

  return (
    <div
      ref={inputAreaRef}
      className={`chat-input-area ${dragOver ? "drag-over" : ""}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* File error toast */}
      {fileError && (
        <div className="file-error-toast" role="alert">
          {fileError}
        </div>
      )}
      {/* Attachment previews (top) */}
      {attachments.length > 0 && (
        <div className="attachment-previews">
          {attachments.map((a, i) => (
            <div key={a.dataUrl} className="attachment-thumb">
              <button
                type="button"
                className="attachment-thumb-btn"
                onClick={() => setPreviewAttachment(a)}
                title={t.previewImage}
                aria-label={t.previewImage}
              >
                <img src={a.dataUrl} alt="attachment" />
              </button>
              <button
                type="button"
                className="attachment-remove"
                onClick={(e) => {
                  e.stopPropagation();
                  removeAttachment(i);
                }}
                title={t.removeAttachment}
                aria-label={t.removeAttachment}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {previewAttachment && (
        <ImageLightbox
          src={previewAttachment.dataUrl}
          alt={previewAttachment.file.name || "attachment"}
          onClose={() => setPreviewAttachment(null)}
        />
      )}

      {cascadeId && (
        <TokenCapsule
          cascadeId={cascadeId}
          isRunning={isRunning}
          refreshKey={tokenRefreshKey}
          targetApp={targetApp}
        />
      )}

      <QuotaCapsule isRunning={isRunning} targetApp={targetApp} />

      <div
        className="chat-input-wrap"
        onClick={(e) => {
          // If the user clicks the wrapping container but not a button or input explicitly, focus the textarea.
          // This prevents "dead zones" where the browser doesn't know what to focus, leading to cursor bugs.
          const target = e.target as HTMLElement;
          if (
            target.tagName !== "BUTTON" &&
            target.tagName !== "TEXTAREA" &&
            target.tagName !== "INPUT" &&
            target.closest("button") === null &&
            target.closest(".model-selector") === null &&
            target.closest(".suggestion-menu") === null
          ) {
            textareaRef.current?.focus();
          }
        }}
      >
        {menuOpen && (
          <SuggestionMenu
            options={options}
            activeIndex={clampedActiveIndex}
            loading={trigger?.kind === "slash" ? slashLoading : mentionLoading}
            onSelect={applySuggestion}
            onHover={setActiveIndex}
          />
        )}
        <div className="chat-input-top">
          <textarea
            ref={textareaRef}
            className="chat-input"
            placeholder={t.sendMessagePlaceholder}
            value={draft}
            onChange={handleInput}
            onKeyDown={handleKeyDown}
            onKeyUp={handleCaretUpdate}
            onClick={handleCaretUpdate}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(e) => {
              composingRef.current = false;
              updateTriggerFromElement(
                e.currentTarget.value,
                e.currentTarget.selectionStart,
              );
            }}
            onPaste={handlePaste}
            rows={1}
            disabled={inputDisabled}
          />
        </div>

        <div className="chat-input-bottom">
          <div className="chat-input-bottom-left">
            <button
              className="chat-action-icon-btn"
              onClick={() => fileInputRef.current?.click()}
              title={t.attachImage}
              disabled={inputDisabled}
            >
              <IconPaperclip size={18} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept={ALLOWED_TYPES.join(",")}
              multiple
              tabIndex={-1}
              aria-hidden="true"
              style={{
                position: "absolute",
                width: 0,
                height: 0,
                overflow: "hidden",
                opacity: 0,
                pointerEvents: "none",
              }}
              onChange={handleFileSelect}
              disabled={inputDisabled}
            />
          </div>

          <div className="chat-input-bottom-right">
            <ModelSelector
              selectedModel={model}
              onSelect={handleUserModelSelect}
              onResolveDefault={setModel}
              onModelsLoaded={onModelsLoaded}
              targetApp={targetApp}
            />
            <PermissionPresetSelector
              value={localPermission}
              onSelect={handlePermissionSelect}
            />
            {isRunning && (
              <button
                className="chat-stop-btn"
                onClick={onStop}
                title={t.stopGeneration}
              >
                ■
              </button>
            )}
            <button
              className="chat-send-btn"
              onClick={handleSubmit}
              disabled={
                (!draft.trim() && attachments.length === 0) || inputDisabled
              }
              title={isPreparingAttachments ? t.processingImages : t.sendEnter}
            >
              ↑
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
