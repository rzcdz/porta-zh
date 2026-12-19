import type { Locale } from "../i18n";
import type { ConversationSummary } from "../types";

const CJK_RE = /[\u4e00-\u9fff]/;
const TRIVIAL_GREETING_RE =
  /^(你好|您好|嗨|哈喽|在吗|hello|hi|hey)[!！。.~～?？]*$/i;
const ENGLISH_GREETING_RE = /\b(greet|greeting|hello|hi|casual)\b/i;
const LEADING_URL_RE = /^https?:\/\/\S+\s*/i;
const CUSTOM_TITLES_KEY = "porta:customTitles";
const MAX_CUSTOM_TITLE_IDS = 500;
const MAX_PROMPT_TITLE_LENGTH = 36;

const COMMON_ZH_TITLES: Record<string, string> = {
  "casual greeting": "日常问候",
  greeting: "打招呼",
  "greeting and hello": "问候与你好",
  hello: "你好",
  "today's date inquiry": "查询今天日期",
  "new conversation": "新对话",
  "new chat": "新对话",
};

export function isConversationArchived(summary: ConversationSummary): boolean {
  return Boolean(summary.archived || summary.annotations?.archived);
}

export function isConversationPinned(summary: ConversationSummary): boolean {
  return Boolean(summary.pinned || summary.annotations?.pinned);
}

export function getCustomTitleIds(): Set<string> {
  try {
    if (typeof localStorage === "undefined") return new Set();
    const raw = localStorage.getItem(CUSTOM_TITLES_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === "string"));
  } catch {
    return new Set();
  }
}

export function markCustomTitleId(id: string): void {
  if (!id) return;
  try {
    if (typeof localStorage === "undefined") return;
    const ids = Array.from(getCustomTitleIds()).filter((x) => x !== id);
    ids.push(id);
    const trimmed =
      ids.length > MAX_CUSTOM_TITLE_IDS
        ? ids.slice(ids.length - MAX_CUSTOM_TITLE_IDS)
        : ids;
    localStorage.setItem(CUSTOM_TITLES_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

function cleanPromptText(raw: string): string {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  const withoutLeadingUrl = collapsed.replace(LEADING_URL_RE, "").trim();
  return CJK_RE.test(withoutLeadingUrl) ? withoutLeadingUrl : collapsed;
}

export function resolveConversationTitle(
  summary: ConversationSummary,
  locale: Locale,
  preserveExplicitTitle = false,
): string {
  const rawTitle = (summary.annotations?.title || summary.summary || "").trim();
  const rawPrompt = (summary.promptSummary || "").trim();

  if (locale !== "zh-CN" || preserveExplicitTitle) {
    return rawTitle || rawPrompt || (locale === "zh-CN" ? "会话" : "Session");
  }

  if (CJK_RE.test(rawTitle)) {
    return rawTitle;
  }

  const mapped = COMMON_ZH_TITLES[rawTitle.toLowerCase()];
  const cleanedPrompt = rawPrompt ? cleanPromptText(rawPrompt) : "";

  if (cleanedPrompt && CJK_RE.test(cleanedPrompt)) {
    if (TRIVIAL_GREETING_RE.test(cleanedPrompt)) {
      if (mapped) return mapped;
      if (rawTitle && !ENGLISH_GREETING_RE.test(rawTitle)) {
        return rawTitle;
      }
      return cleanedPrompt;
    }
    return cleanedPrompt.length > MAX_PROMPT_TITLE_LENGTH
      ? `${cleanedPrompt.slice(0, MAX_PROMPT_TITLE_LENGTH - 1)}…`
      : cleanedPrompt;
  }

  if (mapped) {
    return mapped;
  }

  return rawTitle || cleanedPrompt || "会话";
}
