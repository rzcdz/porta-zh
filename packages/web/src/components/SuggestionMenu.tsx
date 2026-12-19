import { useEffect, useRef } from "react";
import {
  IconFile,
  IconFolder,
  IconList,
  IconMessageCircle,
  IconTerminal,
  IconZap,
  IconGear,
} from "./Icons";
import { useI18n } from "../i18n";
import type { MentionSuggestion, SlashSuggestion } from "../types";

export interface ActiveTrigger {
  kind: "slash" | "mention";
  query: string;
  start: number;
  end: number;
}

export function detectTrigger(
  value: string,
  caret: number,
): ActiveTrigger | null {
  const safeCaret = Math.max(0, Math.min(caret, value.length));
  const before = value.slice(0, safeCaret);
  const match = before.match(/(^|[\s\n])([/@])([^\s]*)$/);
  if (!match) return null;

  const symbol = match[2];
  const query = match[3];
  if (symbol === "/" && query.includes("/")) return null;

  const start = safeCaret - symbol.length - query.length;
  return {
    kind: symbol === "/" ? "slash" : "mention",
    query,
    start,
    end: safeCaret,
  };
}

const ZH_COMMAND_DESCRIPTIONS: Record<string, string> = {
  plan: "执行前分步规划并对齐方案",
  goal: "长任务深度执行直至完全达成目标",
  boost: "深度思考、策略规划与严格验证",
  "grill-me": "通过交互式问答对齐设计决策",
  teamwork: "协调多个子代理协作完成大型任务",
  browser: "浏览网页或与 Web 应用交互",
  schedule: "创建定时任务或一次性提醒",
  compact: "压缩或总结对话上下文",
  learn: "将纠正或复杂配置沉淀为长期规则",
};

export interface SuggestionOption {
  key: string;
  title: string;
  subtitle?: string;
  badge: string;
  insertText: string;
  icon: React.ReactNode;
}

export function mapSlashSuggestions(
  items: SlashSuggestion[],
  query: string,
  locale: "zh-CN" | "en",
  labels: { command: string; workflow: string; skill: string },
): SuggestionOption[] {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? items
        .map((item) => {
          const name = item.name.toLowerCase();
          const desc = (
            (locale === "zh-CN" && ZH_COMMAND_DESCRIPTIONS[item.name]) ||
            item.description
          ).toLowerCase();
          let score = 0;
          if (name === q) score = 100;
          else if (name.startsWith(q)) score = 85;
          else if (name.includes(q)) score = 70;
          else if (desc.includes(q)) score = 50;
          return { item, score };
        })
        .filter((x) => x.score > 0)
        .sort(
          (a, b) =>
            b.score - a.score || a.item.name.localeCompare(b.item.name),
        )
        .map((x) => x.item)
    : items;

  return filtered.slice(0, 30).map((item) => {
    const desc =
      (locale === "zh-CN" &&
        item.category === "command" &&
        ZH_COMMAND_DESCRIPTIONS[item.name]) ||
      item.description;
    const badge =
      item.category === "command"
        ? labels.command
        : item.category === "workflow"
          ? labels.workflow
          : labels.skill;
    const icon =
      item.category === "command" ? (
        <IconTerminal size={14} />
      ) : (
        <IconZap size={14} />
      );
    return {
      key: `slash:${item.category}:${item.name}`,
      title: `/${item.name}`,
      subtitle: desc || undefined,
      badge,
      insertText: `/${item.name} `,
      icon,
    };
  });
}

export function mapMentionSuggestions(
  items: MentionSuggestion[],
  labels: {
    file: string;
    folder: string;
    rule: string;
    mcp: string;
    conversation: string;
  },
): SuggestionOption[] {
  return items.map((item, idx) => {
    let badge = labels.file;
    let icon: React.ReactNode = <IconFile size={14} />;
    switch (item.type) {
      case "folder":
        badge = labels.folder;
        icon = <IconFolder size={14} />;
        break;
      case "rule":
        badge = labels.rule;
        icon = <IconList size={14} />;
        break;
      case "mcp":
        badge = labels.mcp;
        icon = <IconGear size={14} />;
        break;
      case "conversation":
        badge = labels.conversation;
        icon = <IconMessageCircle size={14} />;
        break;
    }
    return {
      key: `mention:${item.type}:${item.insertText}:${idx}`,
      title: item.label,
      subtitle: item.detail,
      badge,
      insertText: item.insertText,
      icon,
    };
  });
}

interface Props {
  options: SuggestionOption[];
  activeIndex: number;
  loading: boolean;
  onSelect: (option: SuggestionOption) => void;
  onHover: (index: number) => void;
}

export function SuggestionMenu({
  options,
  activeIndex,
  loading,
  onSelect,
  onHover,
}: Props) {
  const { t } = useI18n();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const active = list.querySelector<HTMLElement>(
      `[data-suggestion-index="${activeIndex}"]`,
    );
    if (active && typeof active.scrollIntoView === "function") {
      active.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, options.length]);

  return (
    <div
      className="suggestion-menu"
      role="listbox"
      aria-label="Suggestions"
      ref={listRef}
    >
      {loading && options.length === 0 ? (
        <div className="suggestion-status">{t.suggestionsLoading}</div>
      ) : options.length === 0 ? (
        <div className="suggestion-status">{t.suggestionsEmpty}</div>
      ) : (
        options.map((opt, index) => (
          <button
            key={opt.key}
            type="button"
            role="option"
            aria-selected={index === activeIndex}
            data-suggestion-index={index}
            className={`suggestion-item${index === activeIndex ? " active" : ""}`}
            onMouseDown={(e) => {
              // Keep textarea focus & virtual keyboard open on desktop/mobile
              e.preventDefault();
            }}
            onMouseEnter={() => onHover(index)}
            onClick={() => onSelect(opt)}
          >
            <span className="suggestion-icon">{opt.icon}</span>
            <span className="suggestion-main">
              <span className="suggestion-title">{opt.title}</span>
              {opt.subtitle && (
                <span className="suggestion-subtitle">{opt.subtitle}</span>
              )}
            </span>
            <span className="suggestion-badge">{opt.badge}</span>
          </button>
        ))
      )}
    </div>
  );
}
