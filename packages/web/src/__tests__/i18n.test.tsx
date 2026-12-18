import { render, screen, act, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { ChatInput } from "../components/ChatInput";
import { SettingsPanel } from "../components/SettingsPanel";
import { setLocale } from "../i18n";
import { api } from "../api/client";

vi.mock("../api/client", () => ({
  api: {
    models: vi.fn(),
  },
}));

describe("i18n localization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.models).mockResolvedValue({
      clientModelConfigs: [],
    });
    setLocale("en");
  });

  afterEach(() => {
    setLocale("en");
    localStorage.clear();
  });

  it("switches ChatInput between zh-CN and en reactively", () => {
    render(
      <ChatInput
        onSend={vi.fn()}
        onStop={vi.fn()}
        isRunning={false}
        draft=""
        onDraftChange={vi.fn()}
      />,
    );

    expect(screen.getByPlaceholderText("Send a message...")).toBeInTheDocument();
    expect(screen.getByText("Fast")).toBeInTheDocument();
    expect(screen.getByTitle("Send (Enter)")).toBeInTheDocument();

    act(() => {
      setLocale("zh-CN");
    });

    expect(screen.getByPlaceholderText("输入消息...")).toBeInTheDocument();
    expect(screen.getByText("快速")).toBeInTheDocument();
    expect(screen.getByTitle("发送 (Enter)")).toBeInTheDocument();

    act(() => {
      setLocale("en");
    });

    expect(screen.getByPlaceholderText("Send a message...")).toBeInTheDocument();
  });

  it("renders Chinese headings and language switcher in SettingsPanel", async () => {
    act(() => {
      setLocale("zh-CN");
    });

    render(
      <SettingsPanel
        settings={{
          language: "zh-CN",
          defaultModel: null,
          defaultPlannerType: "conversational",
          browserNotificationsEnabled: false,
          targetApp: "all",
        }}
        onUpdate={vi.fn()}
        onBack={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("设置")).toBeInTheDocument();
      expect(screen.getByText("语言")).toBeInTheDocument();
      expect(screen.getByText("默认模型")).toBeInTheDocument();
    });
  });
});
