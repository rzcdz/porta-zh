import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AutomationsPanel } from "../components/AutomationsPanel";
import type { AutomationItem } from "../types";

const mockAutomations = vi.fn<() => Promise<{ automations: AutomationItem[] }>>();
const mockRunAutomation = vi.fn();
const mockToggleAutomation = vi.fn();
const mockDeleteAutomation = vi.fn();

vi.mock("../api/client", () => ({
  api: {
    automations: () => mockAutomations(),
    runAutomation: (...args: unknown[]) => mockRunAutomation(...args),
    toggleAutomation: (...args: unknown[]) => mockToggleAutomation(...args),
    deleteAutomation: (...args: unknown[]) => mockDeleteAutomation(...args),
  },
}));

const SAMPLE_ITEMS: AutomationItem[] = [
  {
    id: "hk-ai-t0",
    kind: "sidecar",
    displayName: "HK AI T0 Scheduler",
    description: "Runs intraday report dispatcher on weekdays.",
    enabled: true,
    status: "SIDECAR_STATUS_RUNNING",
    cronExpression: "*/5 8-16 * * 1-5",
    timeZone: "Asia/Shanghai",
    nextRunAt: new Date(2026, 11, 30, 16, 25, 0).toISOString(),
    modelId: "MODEL_PLACEHOLDER_M600",
    modelLabel: "Gemini 4 Neon (XHigh)",
    modelIsDefault: false,
    canToggle: true,
    canDelete: true,
  },
  {
    id: "paused-job",
    kind: "sidecar",
    displayName: "Paused Daily Job",
    description: "",
    enabled: false,
    status: "SIDECAR_STATUS_STOPPED",
    cronExpression: "0 9 * * *",
    timeZone: "UTC",
    nextRunAt: null,
    modelId: "flash",
    modelLabel: "Flash",
    modelIsDefault: true,
    canToggle: true,
    canDelete: true,
  },
  {
    id: "unknown-model-job",
    kind: "trigger",
    displayName: "Cloud Trigger Job",
    description: "",
    enabled: true,
    status: "TRIGGER_STATE_ACTIVE",
    cronExpression: "0 12 * * *",
    timeZone: "UTC",
    nextRunAt: new Date(2026, 11, 31, 12, 0, 0).toISOString(),
    modelId: null,
    modelLabel: null,
    modelIsDefault: false,
    canToggle: true,
    canDelete: true,
  },
];

describe("AutomationsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAutomations.mockResolvedValue({ automations: SAMPLE_ITEMS });
    mockRunAutomation.mockResolvedValue({ ok: true, id: "hk-ai-t0", action: "run" });
    mockToggleAutomation.mockResolvedValue({ ok: true, id: "hk-ai-t0", enabled: false });
    mockDeleteAutomation.mockResolvedValue({ deleted: true, id: "hk-ai-t0" });
  });

  it("renders tasks with schedule summary, model labels (explicit/default/unspecified), and 3 buttons", async () => {
    render(<AutomationsPanel onBack={vi.fn()} />);

    expect(await screen.findByText("HK AI T0 Scheduler")).toBeInTheDocument();
    expect(screen.getByText("Custom schedule")).toBeInTheDocument();
    expect(screen.getByText("Gemini 4 Neon (XHigh)")).toBeInTheDocument();
    expect(screen.getByText("Flash (default)")).toBeInTheDocument();
    expect(screen.getByText("Unspecified")).toBeInTheDocument();

    const runBtns = screen.getAllByRole("button", { name: "Run now" });
    expect(runBtns).toHaveLength(3);
    expect(runBtns[0]).toBeEnabled();
    expect(runBtns[1]).toBeDisabled(); // paused job cannot run now
    expect(runBtns[2]).toBeEnabled();
  });

  it("triggers Run now on an enabled task", async () => {
    render(<AutomationsPanel onBack={vi.fn()} />);
    await screen.findByText("HK AI T0 Scheduler");

    fireEvent.click(screen.getAllByRole("button", { name: "Run now" })[0]);

    await waitFor(() => {
      expect(mockRunAutomation).toHaveBeenCalledWith("hk-ai-t0", "sidecar");
    });
    expect(await screen.findByText(/Triggered "HK AI T0 Scheduler"/)).toBeInTheDocument();
  });

  it("toggles enable/disable and refreshes list", async () => {
    render(<AutomationsPanel onBack={vi.fn()} />);
    await screen.findByText("HK AI T0 Scheduler");

    fireEvent.click(screen.getAllByRole("button", { name: "Disable" })[0]);
    await waitFor(() => {
      expect(mockToggleAutomation).toHaveBeenCalledWith("hk-ai-t0", false, "sidecar");
    });
    expect(mockAutomations).toHaveBeenCalledTimes(2);

    const pausedCard = screen.getByText("Paused Daily Job").closest("article")!;
    fireEvent.click(within(pausedCard).getByRole("button", { name: "Enable" }));
    await waitFor(() => {
      expect(mockToggleAutomation).toHaveBeenCalledWith("paused-job", true, "sidecar");
    });
  });

  it("confirms before deleting a task", async () => {
    render(<AutomationsPanel onBack={vi.fn()} />);
    await screen.findByText("HK AI T0 Scheduler");

    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]);
    const dialog = screen.getByRole("dialog", { name: "Delete automation?" });
    expect(dialog).toHaveTextContent("HK AI T0 Scheduler");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockDeleteAutomation).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]);
    const confirmDialog = screen.getByRole("dialog", { name: "Delete automation?" });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(mockDeleteAutomation).toHaveBeenCalledWith("hk-ai-t0", "sidecar");
    });
  });

  it("keeps toggled button state immediately even if follow-up GET briefly returns stale status", async () => {
    mockAutomations
      .mockResolvedValueOnce({ automations: [SAMPLE_ITEMS[0]] })
      // Stale snapshot right after disabling
      .mockResolvedValueOnce({ automations: [SAMPLE_ITEMS[0]] })
      // Subsequent snapshot catches up
      .mockResolvedValueOnce({
        automations: [
          {
            ...SAMPLE_ITEMS[0],
            enabled: false,
            status: "SIDECAR_STATUS_STOPPED",
            nextRunAt: null,
          },
        ],
      });
    mockToggleAutomation.mockResolvedValueOnce({
      ok: true,
      id: "hk-ai-t0",
      enabled: false,
      status: "SIDECAR_STATUS_STOPPED",
      nextRunAt: null,
    });

    render(<AutomationsPanel onBack={vi.fn()} />);
    await screen.findByText("HK AI T0 Scheduler");

    fireEvent.click(screen.getByRole("button", { name: "Disable" }));

    // Immediately switches to "Enable" even though 2nd GET still returned enabled: true
    expect(await screen.findByRole("button", { name: "Enable" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run now" })).toBeDisabled();

    // Refresh again once server catches up -> stays "Enable"
    fireEvent.click(screen.getByRole("button", { name: /Refresh/i }));
    await waitFor(() => {
      expect(mockAutomations).toHaveBeenCalledTimes(3);
    });
    expect(screen.getByRole("button", { name: "Enable" })).toBeInTheDocument();
  });
});
