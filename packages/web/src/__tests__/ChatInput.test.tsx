import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { ChatInput } from "../components/ChatInput";
import { api } from "../api/client";

vi.mock("../api/client", () => ({
  api: {
    models: vi.fn(),
  },
}));

describe("ChatInput", () => {
  const mockOnSend = vi.fn();
  const mockOnStop = vi.fn();
  const mockOnDraftChange = vi.fn();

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
        {
          label: "Gemini 4 Hydrogen (High)",
          modelOrAlias: { model: "MODEL_PLACEHOLDER_M540" },
          supportsImages: true,
          isRecommended: false,
        },
      ],
      defaultOverrideModelConfig: {
        modelOrAlias: { model: "MODEL_PLACEHOLDER_M532" },
      },
    });
    Object.defineProperty(URL, "createObjectURL", {
      writable: true,
      value: vi.fn(() => "blob:mock"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      writable: true,
      value: vi.fn(),
    });
  });

  const defaultProps = {
    onSend: mockOnSend,
    onStop: mockOnStop,
    onDraftChange: mockOnDraftChange,
    isRunning: false,
    draft: "",
  };

  it("renders correctly", () => {
    render(<ChatInput {...defaultProps} />);
    expect(
      screen.getByPlaceholderText("Send a message..."),
    ).toBeInTheDocument();
  });

  it("calls onDraftChange when typing", () => {
    render(<ChatInput {...defaultProps} />);
    const textarea = screen.getByPlaceholderText("Send a message...");
    fireEvent.change(textarea, { target: { value: "hello" } });
    expect(mockOnDraftChange).toHaveBeenCalledWith("hello");
  });

  it("blocks oversized svg attachments before sending", async () => {
    const { container } = render(<ChatInput {...defaultProps} />);
    const fileInput = container.querySelector('input[type="file"]');
    expect(fileInput).not.toBeNull();

    const file = new File(
      [new Uint8Array(1024 * 1024 + 1)],
      "large.svg",
      { type: "image/svg+xml" },
    );

    fireEvent.change(fileInput as HTMLInputElement, {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(screen.getByAltText("attachment")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTitle("Send (Enter)"));

    await waitFor(() => {
      expect(mockOnSend).not.toHaveBeenCalled();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "GIF and SVG attachments must stay under",
      );
    });
  });

  it("auto-selects and sends server default model when defaultModel is null", async () => {
    render(<ChatInput {...defaultProps} draft="hello" defaultModel={null} />);

    await waitFor(() => {
      expect(screen.getByTitle("Select model")).toHaveTextContent(
        "Gemini 4 Neon (High)",
      );
    });

    fireEvent.click(screen.getByTitle("Send (Enter)"));

    await waitFor(() => {
      expect(mockOnSend).toHaveBeenCalledWith(
        "hello",
        "MODEL_PLACEHOLDER_M532",
        undefined,
        "conversational",
      );
    });
  });

  it("replaces stale MODEL_PLACEHOLDER_M36 with server default and sends valid model", async () => {
    render(
      <ChatInput
        {...defaultProps}
        draft="hello stale"
        defaultModel="MODEL_PLACEHOLDER_M36"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTitle("Select model")).toHaveTextContent(
        "Gemini 4 Neon (High)",
      );
    });

    fireEvent.click(screen.getByTitle("Send (Enter)"));

    await waitFor(() => {
      expect(mockOnSend).toHaveBeenCalledWith(
        "hello stale",
        "MODEL_PLACEHOLDER_M532",
        undefined,
        "conversational",
      );
    });
  });

  it("calls onModelChange when user explicitly selects another model", async () => {
    const mockOnModelChange = vi.fn();
    render(
      <ChatInput
        {...defaultProps}
        draft="hi"
        defaultModel={null}
        onModelChange={mockOnModelChange}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTitle("Select model")).toHaveTextContent(
        "Gemini 4 Neon (High)",
      );
    });

    fireEvent.click(screen.getByTitle("Select model"));
    fireEvent.click(screen.getByText("Gemini 4 Hydrogen (High)"));

    expect(mockOnModelChange).toHaveBeenCalledWith("MODEL_PLACEHOLDER_M540");
    expect(screen.getByTitle("Select model")).toHaveTextContent(
      "Gemini 4 Hydrogen (High)",
    );
  });

  it("displays desktop permission preset options and reports selection changes", () => {
    const mockOnPermissionChange = vi.fn();
    render(
      <ChatInput
        {...defaultProps}
        permissionPreset="AGENT_PERMISSION_PRESET_AUTO"
        onPermissionPresetChange={mockOnPermissionChange}
      />,
    );

    const trigger = screen.getByTitle("Select execution permission mode");
    expect(trigger).toHaveTextContent("Auto");

    fireEvent.click(trigger);
    expect(screen.getByRole("menuitemradio", { name: /Request Review/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /Auto/i })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("menuitemradio", { name: /Turbo/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitemradio", { name: /Turbo/i }));
    expect(mockOnPermissionChange).toHaveBeenCalledWith("AGENT_PERMISSION_PRESET_TURBO");
    expect(trigger).toHaveTextContent("Turbo");
  });

  it("syncs displayed and submitted model when switching conversations", async () => {
    const { rerender } = render(
      <ChatInput
        {...defaultProps}
        draft="msg1"
        defaultModel="MODEL_PLACEHOLDER_M532"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTitle("Select model")).toHaveTextContent(
        "Gemini 4 Neon (High)",
      );
    });

    rerender(
      <ChatInput
        {...defaultProps}
        draft="msg2"
        defaultModel="MODEL_PLACEHOLDER_M540"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTitle("Select model")).toHaveTextContent(
        "Gemini 4 Hydrogen (High)",
      );
    });

    fireEvent.click(screen.getByTitle("Send (Enter)"));
    await waitFor(() => {
      expect(mockOnSend).toHaveBeenCalledWith(
        "msg2",
        "MODEL_PLACEHOLDER_M540",
        undefined,
        "conversational",
      );
    });
  });

  it("prefers desktopDefaultModel over defaultOverrideModelConfig and notifies onModelsLoaded", async () => {
    const onModelsLoaded = vi.fn();
    vi.mocked(api.models).mockResolvedValue({
      clientModelConfigs: [
        {
          label: "Gemini Neon (High)",
          modelId: "gemini-4-neon-high",
          modelOrAlias: { model: "MODEL_PLACEHOLDER_M532" },
          supportsImages: true,
          isRecommended: false,
        },
        {
          label: "Orchestrator (Neon)",
          modelId: "gemini-pro-orchestrator-neon",
          modelOrAlias: { model: "MODEL_PLACEHOLDER_M537" },
          supportsImages: true,
          isRecommended: false,
        },
      ],
      defaultOverrideModelConfig: {
        modelOrAlias: { model: "MODEL_PLACEHOLDER_M532" },
      },
      desktopDefaultModel: "MODEL_PLACEHOLDER_M537",
    });

    render(
      <ChatInput
        {...defaultProps}
        draft="hi desktop default"
        defaultModel={null}
        onModelsLoaded={onModelsLoaded}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTitle("Select model")).toHaveTextContent(
        "Orchestrator (Neon)",
      );
    });

    expect(onModelsLoaded).toHaveBeenCalledWith(
      expect.objectContaining({
        desktopDefaultModel: "MODEL_PLACEHOLDER_M537",
        serverDefaultModel: "MODEL_PLACEHOLDER_M532",
      }),
    );

    fireEvent.click(screen.getByTitle("Send (Enter)"));
    await waitFor(() => {
      expect(mockOnSend).toHaveBeenCalledWith(
        "hi desktop default",
        "MODEL_PLACEHOLDER_M537",
        undefined,
        "conversational",
      );
    });
  });

  it("opens and closes fullscreen preview lightbox when clicking uploaded attachment", async () => {
    const { container } = render(<ChatInput {...defaultProps} />);
    const fileInput = container.querySelector('input[type="file"]');
    expect(fileInput).not.toBeNull();

    const file = new File([new Uint8Array([1, 2, 3])], "shot.png", {
      type: "image/png",
    });

    fireEvent.change(fileInput as HTMLInputElement, {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Preview image" })).toBeInTheDocument();
    });

    // Click thumbnail -> open lightbox
    fireEvent.click(screen.getByRole("button", { name: "Preview image" }));
    const expanded = await screen.findByAltText("shot.png");
    expect(expanded).toHaveAttribute("src", "blob:mock");

    // Close via close button
    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    expect(screen.queryByAltText("shot.png")).not.toBeInTheDocument();

    // Reopen and close via Escape
    fireEvent.click(screen.getByRole("button", { name: "Preview image" }));
    expect(await screen.findByAltText("shot.png")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByAltText("shot.png")).not.toBeInTheDocument();

    // Reopen and close via backdrop click
    fireEvent.click(screen.getByRole("button", { name: "Preview image" }));
    const overlay = document.querySelector(".lightbox-overlay");
    expect(overlay).not.toBeNull();
    fireEvent.click(overlay as Element);
    expect(screen.queryByAltText("shot.png")).not.toBeInTheDocument();

    // Clicking remove (×) removes thumbnail without opening lightbox
    fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
    expect(screen.queryByAltText("attachment")).not.toBeInTheDocument();
    expect(document.querySelector(".lightbox-overlay")).toBeNull();
  });
});
