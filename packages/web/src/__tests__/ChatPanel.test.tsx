import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatPanel } from "../components/ChatPanel";
import { useStepsStream } from "../hooks/useStepsStream";
import type { TrajectoryStep } from "../types";

vi.mock("../hooks/useStepsStream", () => ({
  useStepsStream: vi.fn(),
}));

vi.mock("../hooks/useChatNotifications", () => ({
  useChatNotifications: vi.fn(),
}));

const mockUseStepsStream = vi.mocked(useStepsStream);

function mockSteps(steps: TrajectoryStep[], wsRunning = false) {
  mockUseStepsStream.mockReturnValue({
    steps,
    loading: false,
    error: null,
    hasMore: false,
    loadingOlder: false,
    wsRunning,
    loadOlder: vi.fn().mockResolvedValue(0),
    refresh: vi.fn(),
    hardRefresh: vi.fn(),
  });
}

describe("ChatPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders a web permission and forwards the response from the chat", async () => {
    const onCommandAction = vi.fn().mockResolvedValue(undefined);
    mockSteps([{
      type: "CORTEX_STEP_TYPE_READ_URL",
      status: "CORTEX_STEP_STATUS_WAITING",
      metadata: { sourceTrajectoryStepInfo: { trajectoryId: "traj-web", stepIndex: 41 } },
      requestedInteraction: {
        permission: { resource: { action: "read_url", target: "example.com" } },
      },
    }], true);

    render(<ChatPanel cascadeId="cascade-1" onRevert={vi.fn()} onFilePermission={vi.fn()} onCommandAction={onCommandAction} />);

    expect(screen.getByText("example.com")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onCommandAction).toHaveBeenCalledWith("traj-web", 41, false);
  });

  it("allows a second permission requested by the same tool step", async () => {
    const onCommandAction = vi.fn().mockResolvedValue(undefined);
    const step: TrajectoryStep = {
      type: "CORTEX_STEP_TYPE_GENERIC",
      status: "CORTEX_STEP_STATUS_WAITING",
      metadata: { sourceTrajectoryStepInfo: { trajectoryId: "traj-web", stepIndex: 41 } },
      requestedInteraction: {
        permission: { resource: { action: "read_url", target: "example.com" } },
      },
    };
    const props = {
      cascadeId: "cascade-1", onRevert: vi.fn(),
      onFilePermission: vi.fn(), onCommandAction,
    };
    mockSteps([step], true);
    const { rerender } = render(<ChatPanel {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Allow" }));

    mockSteps([{
      ...step,
      requestedInteraction: {
        permission: { resource: { action: "read_url", target: "example.org" } },
      },
    }], true);
    rerender(<ChatPanel {...props} />);

    expect(screen.getByText("example.org")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onCommandAction).toHaveBeenNthCalledWith(2, "traj-web", 41, false);
  });

  it("renders planner thinking as an implementation plan panel", () => {
    mockSteps([
      {
        type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
        plannerResponse: {
          modifiedResponse: "I will make the change.",
          thinking: "Inspect the current chat UI, then expose the plan.",
          thinkingDuration: "3.4s",
        },
      },
    ]);

    render(
      <ChatPanel
        cascadeId="cascade-1"
        onRevert={vi.fn()}
        onFilePermission={vi.fn()}
      />,
    );

    expect(screen.getByText("Implementation plan")).toBeInTheDocument();
    expect(screen.getByText("View")).toBeInTheDocument();
    expect(screen.getByText("3.4s")).toBeInTheDocument();
    expect(
      screen.getByText("Inspect the current chat UI, then expose the plan."),
    ).toBeInTheDocument();
  });

  it("shows the latest plan as a live panel while the run is active", () => {
    mockSteps(
      [
        {
          type: "CORTEX_STEP_TYPE_USER_INPUT",
          userInput: { items: [{ text: "Please implement this" }] },
        },
        {
          type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
          plannerResponse: {
            thinking: "Inspect first, then patch the UI.",
            thinkingDuration: "1.2s",
          },
        },
      ],
      true,
    );

    render(
      <ChatPanel
        cascadeId="cascade-1"
        onRevert={vi.fn()}
        onFilePermission={vi.fn()}
      />,
    );

    expect(screen.getByText("Live implementation plan")).toBeInTheDocument();
    expect(screen.getByText("Live")).toBeInTheDocument();
    expect(screen.getByText("Hide")).toBeInTheDocument();
    expect(
      document.querySelector(".pinned-implementation-plan-message"),
    ).toBeInTheDocument();
  });

  it("keeps the live plan pinned above the answer after the run ends", () => {
    const steps: TrajectoryStep[] = [
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        userInput: { items: [{ text: "Please implement this" }] },
      },
      {
        type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
        plannerResponse: {
          thinking: "Inspect first, then patch the UI.",
          thinkingDuration: "1.2s",
        },
      },
    ];
    const completedSteps: TrajectoryStep[] = [
      ...steps,
      {
        type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
        plannerResponse: {
          modifiedResponse: "Final answer.",
        },
      },
    ];
    const props = {
      cascadeId: "cascade-1",
      onRevert: vi.fn(),
      onFilePermission: vi.fn(),
    };

    mockSteps(steps, true);
    const { rerender } = render(<ChatPanel {...props} />);
    expect(screen.getByText("Live implementation plan")).toBeInTheDocument();

    mockSteps(completedSteps, false);
    rerender(<ChatPanel {...props} />);

    expect(
      screen.queryByText("Live implementation plan"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Live")).not.toBeInTheDocument();
    expect(screen.getByText("Implementation plan")).toBeInTheDocument();
    const messageElements = Array.from(document.querySelectorAll(".message"));
    const planElement = document.querySelector(
      ".pinned-implementation-plan-message",
    );
    const answerElement = screen.getByText("Final answer.");
    const planIndex = messageElements.indexOf(planElement as Element);
    const answerIndex = messageElements.findIndex((element) =>
      element.contains(answerElement),
    );

    expect(planElement).toBeInTheDocument();
    expect(planIndex).toBeGreaterThanOrEqual(0);
    expect(answerIndex).toBeGreaterThan(planIndex);
  });

  it("asks for confirmation before reverting a user message", async () => {
    const onRevert = vi.fn();
    mockSteps([
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        userInput: { items: [{ text: "Revert me please" }] },
      },
    ]);

    render(
      <ChatPanel
        cascadeId="cascade-1"
        onRevert={onRevert}
        onFilePermission={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Revert" }));
    expect(onRevert).not.toHaveBeenCalled();

    const dialog = screen.getByRole("dialog", { name: "Revert to this point?" });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Revert me please");
    const checkbox = screen.getByRole("checkbox", { name: "Revert file changes" });
    expect(checkbox).not.toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onRevert).not.toHaveBeenCalled();

    // Default unchecked -> revertFiles = false
    await userEvent.click(screen.getByRole("button", { name: "Revert" }));
    const confirmButtons = screen.getAllByRole("button", { name: "Revert" });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onRevert).toHaveBeenCalledWith(0, "Revert me please", false);

    // Checked -> revertFiles = true
    await userEvent.click(screen.getByRole("button", { name: "Revert" }));
    const checkboxAgain = screen.getByRole("checkbox", { name: "Revert file changes" });
    expect(checkboxAgain).not.toBeChecked();
    await userEvent.click(checkboxAgain);
    expect(checkboxAgain).toBeChecked();
    const confirmButtons2 = screen.getAllByRole("button", { name: "Revert" });
    await userEvent.click(confirmButtons2[confirmButtons2.length - 1]);
    expect(onRevert).toHaveBeenNthCalledWith(2, 0, "Revert me please", true);
  });

  it("copies a user message immediately without confirmation when navigator.clipboard is missing", async () => {
    const originalClipboard = navigator.clipboard;
    const originalExecCommand = document.execCommand;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    const execCommand = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      writable: true,
      value: execCommand,
    });

    try {
      mockSteps([
        {
          type: "CORTEX_STEP_TYPE_USER_INPUT",
          userInput: { items: [{ text: "Copy me on HTTP" }] },
        },
      ]);

      render(
        <ChatPanel
          cascadeId="cascade-1"
          onRevert={vi.fn()}
          onFilePermission={vi.fn()}
        />,
      );

      await userEvent.click(screen.getByRole("button", { name: "Copy" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(execCommand).toHaveBeenCalledWith("copy");
      expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        writable: true,
        value: originalClipboard,
      });
      Object.defineProperty(document, "execCommand", {
        configurable: true,
        writable: true,
        value: originalExecCommand,
      });
    }
  });

  it("reports the latest detected model from loaded steps", () => {
    const onDetectedModel = vi.fn();
    mockSteps([
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: { createdAt: "2026-12-28T11:11:43Z" },
        userInput: {
          items: [{ text: "New desktop chat" }],
          userConfig: {
            plannerConfig: { planModel: "MODEL_PLACEHOLDER_M533" },
          },
        },
      },
    ]);

    render(
      <ChatPanel
        cascadeId="desktop-conv-1"
        onRevert={vi.fn()}
        onFilePermission={vi.fn()}
        onDetectedModel={onDetectedModel}
      />,
    );

    expect(onDetectedModel).toHaveBeenCalledWith("desktop-conv-1", {
      model: "MODEL_PLACEHOLDER_M533",
      stepKey: ":2026-12-28T11:11:43Z:MODEL_PLACEHOLDER_M533",
    });
  });

  it("renders user message images stored as local uri via /api/files", () => {
    const uri =
      "C:/Users/tester/.gemini/antigravity/brain/conv-1/.user_uploaded/uploaded_media.jpg";
    mockSteps([
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        userInput: {
          items: [{ text: "Look at this screenshot" }],
          media: [
            {
              mimeType: "image/jpeg",
              uri,
              sourceUri: uri,
            },
          ],
        },
      },
    ]);

    render(
      <ChatPanel
        cascadeId="conv-1"
        onRevert={vi.fn()}
        onFilePermission={vi.fn()}
      />,
    );

    const img = screen.getByAltText("attachment") as HTMLImageElement;
    expect(img).toBeInTheDocument();
    expect(img.getAttribute("src")).toBe(
      `/api/files?uri=${encodeURIComponent(uri)}`,
    );
  });
});
