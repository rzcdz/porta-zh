import { describe, it, expect } from "vitest";
import { resolveConversationTitle } from "../utils/conversationTitle";
import type { ConversationSummary } from "../types";

function makeSummary(
  overrides: Partial<ConversationSummary>,
): ConversationSummary {
  return {
    summary: "",
    stepCount: 1,
    lastModifiedTime: "2026-12-19T00:00:00Z",
    trajectoryId: "t-1",
    status: "CASCADE_RUN_STATUS_IDLE",
    createdTime: "2026-12-19T00:00:00Z",
    workspaces: [],
    ...overrides,
  };
}

describe("resolveConversationTitle", () => {
  it("keeps titles that already contain Chinese characters", () => {
    const s = makeSummary({
      summary: "Sozoro 会话内容不同步问题",
      promptSummary: "装了sozoro，但是电脑和手机同一个会话不同步",
    });
    expect(resolveConversationTitle(s, "zh-CN")).toBe("Sozoro 会话内容不同步问题");
  });

  it("uses Chinese promptSummary when auto-generated title is English", () => {
    const s = makeSummary({
      summary: "Google Cloud Server Connection",
      promptSummary: "安装 Google Cloud CLI",
    });
    expect(resolveConversationTitle(s, "zh-CN")).toBe("安装 Google Cloud CLI");

    const urlPrompt = makeSummary({
      summary: "Agy Fast Plugin Evaluation",
      promptSummary: "https://github.com/INK-Q/agy-fast 这个插件有没有用，需不需要装",
    });
    expect(resolveConversationTitle(urlPrompt, "zh-CN")).toBe(
      "这个插件有没有用，需不需要装",
    );
  });

  it("maps generic English greeting titles to Chinese and keeps specific titles when prompt is trivial", () => {
    expect(
      resolveConversationTitle(
        makeSummary({ summary: "Casual Greeting", promptSummary: "嗨" }),
        "zh-CN",
      ),
    ).toBe("日常问候");
    expect(
      resolveConversationTitle(
        makeSummary({ summary: "Greeting and Hello", promptSummary: "你好" }),
        "zh-CN",
      ),
    ).toBe("问候与你好");
    expect(
      resolveConversationTitle(
        makeSummary({
          summary: "Itraconazole Capsules Medication Information",
          promptSummary: "你好",
        }),
        "zh-CN",
      ),
    ).toBe("Itraconazole Capsules Medication Information");
  });

  it("preserves explicit custom title and returns raw title in en locale", () => {
    const s = makeSummary({
      summary: "Auth Refactor",
      promptSummary: "重构认证模块",
    });
    expect(resolveConversationTitle(s, "zh-CN", true)).toBe("Auth Refactor");
    expect(resolveConversationTitle(s, "en")).toBe("Auth Refactor");
  });
});
