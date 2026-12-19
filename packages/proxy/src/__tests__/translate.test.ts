import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearTranslateCache,
  isMostlyChinese,
  maskInlineCode,
  splitTranslatableSegments,
  translateParagraph,
  unmaskInlineCode,
} from "../routes/translate.js";

describe("translate route helpers", () => {
  beforeEach(() => {
    clearTranslateCache();
  });

  it("detects mostly-Chinese text vs English prose (ignoring code)", () => {
    expect(isMostlyChinese("这是一段中文说明 `const foo = 1;`")).toBe(true);
    expect(
      isMostlyChinese(
        "Codebase architecture relies on CSS variables (`--bg-*`).",
      ),
    ).toBe(false);
    expect(isMostlyChinese("```ts\nconst x = 1;\n```")).toBe(true);
  });

  it("masks and restores inline backtick code spans even if translator adds spaces", () => {
    const { masked, spans } = maskInlineCode(
      "Use `--bg-*` and `--text-*` variables.",
    );
    expect(masked).toBe("Use __CODE0__ and __CODE1__ variables.");
    expect(
      unmaskInlineCode("使用 __CODE 0__ 和 __CODE1__ 变量。", spans),
    ).toBe("使用 `--bg-*` 和 `--text-*` 变量。");
  });

  it("splits fenced code blocks out from prose paragraphs", () => {
    const input = "First paragraph.\n\n```css\n:root { color: red; }\n```\n\nSecond paragraph.";
    const segments = splitTranslatableSegments(input);
    expect(segments).toEqual([
      { kind: "prose", value: "First paragraph." },
      { kind: "sep", value: "\n\n" },
      { kind: "code", value: "```css\n:root { color: red; }\n```" },
      { kind: "sep", value: "\n\n" },
      { kind: "prose", value: "Second paragraph." },
    ]);
  });

  it("caches translated paragraphs and falls back to MyMemory when Google fails", async () => {
    const google = vi
      .fn()
      .mockRejectedValueOnce(new Error("blocked"));
    const mymemory = vi
      .fn()
      .mockResolvedValueOnce("使用 __CODE0__ 变量。");

    const first = await translateParagraph("Use `--bg-*` variables.", "zh-CN", {
      proxy: null,
      google,
      mymemory,
    });
    expect(first).toEqual({
      text: "使用 `--bg-*` 变量。",
      cached: false,
      skipped: false,
      provider: "mymemory",
    });

    // Second call hits LRU cache — neither provider is invoked again
    const second = await translateParagraph("Use `--bg-*` variables.", "zh-CN", {
      proxy: null,
      google,
      mymemory,
    });
    expect(second).toEqual({
      text: "使用 `--bg-*` 变量。",
      cached: true,
      skipped: false,
    });
    expect(google).toHaveBeenCalledTimes(1);
    expect(mymemory).toHaveBeenCalledTimes(1);
  });
});
