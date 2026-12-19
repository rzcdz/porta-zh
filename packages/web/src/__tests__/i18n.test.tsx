import { render, screen, act, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { ChatInput } from "../components/ChatInput";
import { SettingsPanel } from "../components/SettingsPanel";
import { setLocale } from "../i18n";
import { api } from "../api/client";

vi.mock("../api/client", () => ({
  api: {
    models: vi.fn(),
    quota: vi.fn(),
  },
}));

describe("i18n localization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.models).mockResolvedValue({
      clientModelConfigs: [],
    });
    vi.mocked(api.quota).mockResolvedValue({
      planName: "Google AI Pro",
      email: "user@example.com",
      groups: [
        {
          displayName: "Gemini Models",
          buckets: [
            {
              bucketId: "gemini-weekly",
              displayName: "Weekly Limit Remaining",
              window: "weekly",
              remainingFraction: 0.742,
              resetTime: "2026-12-25T01:29:28Z",
            },
            {
              bucketId: "gemini-5h",
              displayName: "Five Hour Limit Remaining",
              window: "5h",
              remainingFraction: 0.684,
              resetTime: "2026-12-18T16:29:28Z",
            },
          ],
        },
        {
          displayName: "Claude and GPT models",
          buckets: [
            {
              bucketId: "3p-weekly",
              displayName: "Weekly Limit Remaining",
              window: "weekly",
              remainingFraction: 0.98,
              resetTime: "2026-12-25T12:49:00Z",
            },
            {
              bucketId: "3p-5h",
              displayName: "Five Hour Limit Remaining",
              window: "5h",
              remainingFraction: 0.96,
              resetTime: "2026-12-18T17:49:00Z",
            },
          ],
        },
      ],
      models: [],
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
    expect(screen.getByText("Request Review")).toBeInTheDocument();
    expect(screen.getByTitle("Send (Enter)")).toBeInTheDocument();

    act(() => {
      setLocale("zh-CN");
    });

    expect(screen.getByPlaceholderText("输入消息...")).toBeInTheDocument();
    expect(screen.getByText("请求评审")).toBeInTheDocument();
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
      expect(screen.getByText("额度信息")).toBeInTheDocument();
      expect(screen.getByText("Google AI Pro")).toBeInTheDocument();
      expect(screen.getByText("Gemini 模型")).toBeInTheDocument();
      expect(screen.getByText("Claude 和 GPT 模型")).toBeInTheDocument();
      expect(screen.getAllByText("每周配额")).toHaveLength(2);
      expect(screen.getAllByText("5 小时配额")).toHaveLength(2);
      expect(screen.getByText("剩余 74%")).toBeInTheDocument();
      expect(screen.getByText("剩余 68%")).toBeInTheDocument();
      expect(screen.getByText("外观")).toBeInTheDocument();
      expect(screen.getByText("主题")).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "深色" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "浅色" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "跟随系统" })).toBeInTheDocument();
      expect(screen.getByText("语言")).toBeInTheDocument();
      expect(screen.getByText("默认模型")).toBeInTheDocument();
      expect(screen.getByText("执行权限")).toBeInTheDocument();
      expect(screen.getByText("默认执行权限模式")).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "请求评审" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "自动" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "极速" })).toBeInTheDocument();
    });

    act(() => {
      setLocale("en");
    });

    await waitFor(() => {
      expect(screen.getByText("Quota")).toBeInTheDocument();
      expect(screen.getByText("Gemini Models")).toBeInTheDocument();
      expect(screen.getAllByText("Weekly Limit")).toHaveLength(2);
      expect(screen.getAllByText("5-Hour Limit")).toHaveLength(2);
      expect(screen.getByText("Remaining 74%")).toBeInTheDocument();
    });
  });
});
