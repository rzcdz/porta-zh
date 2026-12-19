import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { useState } from "react";
import { ChatInput } from "../components/ChatInput";
import {
  detectTrigger,
  mapSlashSuggestions,
} from "../components/SuggestionMenu";
import { api } from "../api/client";

vi.mock("../api/client", () => ({
  api: {
    models: vi.fn(),
    slashSuggestions: vi.fn(),
    mentionSuggestions: vi.fn(),
  },
}));

describe("detectTrigger", () => {
  it("detects / and @ at start or after whitespace", () => {
    expect(detectTrigger("/", 1)).toEqual({
      kind: "slash",
      query: "",
      start: 0,
      end: 1,
    });
    expect(detectTrigger("/pl", 3)).toEqual({
      kind: "slash",
      query: "pl",
      start: 0,
      end: 3,
    });
    expect(detectTrigger("帮我 /go", 6)).toEqual({
      kind: "slash",
      query: "go",
      start: 3,
      end: 6,
    });
    expect(detectTrigger("\n/goal", 6)).toEqual({
      kind: "slash",
      query: "goal",
      start: 1,
      end: 6,
    });
    expect(detectTrigger("@", 1)).toEqual({
      kind: "mention",
      query: "",
      start: 0,
      end: 1,
    });
    expect(detectTrigger("check @packages/web", 19)).toEqual({
      kind: "mention",
      query: "packages/web",
      start: 6,
      end: 19,
    });
  });

  it("ignores URLs, emails, nested slashes, and completed tokens", () => {
    expect(detectTrigger("", 0)).toBeNull();
    expect(detectTrigger("/plan ", 6)).toBeNull();
    expect(detectTrigger("https://a.com", 13)).toBeNull();
    expect(detectTrigger("user@example.com", 16)).toBeNull();
    expect(detectTrigger("/a/b", 4)).toBeNull();
  });
});

describe("mapSlashSuggestions", () => {
  it("filters by query and localizes built-in command descriptions in zh-CN", () => {
    const items = [
      { name: "plan", description: "Plan carefully", category: "command" as const },
      { name: "browser", description: "Browse web", category: "command" as const },
    ];
    const mapped = mapSlashSuggestions(items, "pl", "zh-CN", {
      command: "命令",
      workflow: "工作流",
      skill: "技能",
    });
    expect(mapped).toHaveLength(1);
    expect(mapped[0].title).toBe("/plan");
    expect(mapped[0].subtitle).toBe("执行前分步规划并对齐方案");
    expect(mapped[0].badge).toBe("命令");
    expect(mapped[0].insertText).toBe("/plan ");
  });
});

function ControlledChatInput({
  initialDraft = "",
  workspaceUri = "file:///d:/Googlework",
}: {
  initialDraft?: string;
  workspaceUri?: string;
}) {
  const [draft, setDraft] = useState(initialDraft);
  return (
    <ChatInput
      onSend={vi.fn()}
      onStop={vi.fn()}
      isRunning={false}
      draft={draft}
      onDraftChange={setDraft}
      workspaceUri={workspaceUri}
    />
  );
}

describe("ChatInput / and @ suggestions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.models).mockResolvedValue({
      clientModelConfigs: [
        {
          label: "Gemini 4 Neon (High)",
          modelOrAlias: { model: "MODEL_PLACEHOLDER_M532" },
          supportsImages: true,
          isRecommended: true,
        },
      ],
      defaultOverrideModelConfig: {
        modelOrAlias: { model: "MODEL_PLACEHOLDER_M532" },
      },
    });
    vi.mocked(api.slashSuggestions).mockResolvedValue({
      items: [
        { name: "plan", description: "Plan step by step", category: "command" },
        { name: "hk-ai-intraday-t", description: "Intraday skill", category: "skill" },
      ],
    });
    vi.mocked(api.mentionSuggestions).mockResolvedValue({
      items: [
        {
          type: "file",
          label: "App.tsx",
          insertText: "@packages/web/src/App.tsx ",
          detail: "packages/web/src/App.tsx",
        },
      ],
    });
  });

  it("opens slash menu on '/' and inserts selected command with trailing space", async () => {
    render(<ControlledChatInput />);
    const textarea = screen.getByPlaceholderText("Send a message...");

    fireEvent.change(textarea, {
      target: { value: "/", selectionStart: 1 },
    });

    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      expect(screen.getByText("/plan")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("/plan"));
    expect((textarea as HTMLTextAreaElement).value).toBe("/plan ");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("opens mention menu on '@' and inserts selected file path", async () => {
    render(<ControlledChatInput />);
    const textarea = screen.getByPlaceholderText("Send a message...");

    fireEvent.change(textarea, {
      target: { value: "check @App", selectionStart: 10 },
    });

    await waitFor(() => {
      expect(api.mentionSuggestions).toHaveBeenCalledWith(
        "file:///d:/Googlework",
        "App",
        30,
      );
      expect(screen.getByText("App.tsx")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("App.tsx"));
    expect((textarea as HTMLTextAreaElement).value).toBe(
      "check @packages/web/src/App.tsx ",
    );
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("dismisses menu on Escape", async () => {
    render(<ControlledChatInput />);
    const textarea = screen.getByPlaceholderText("Send a message...");

    fireEvent.change(textarea, {
      target: { value: "/", selectionStart: 1 },
    });

    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });

    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});
