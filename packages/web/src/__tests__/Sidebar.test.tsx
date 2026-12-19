import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { Sidebar } from "../components/Sidebar";
import type { ConversationEntry } from "../hooks/useConversations";

function makeEntry(
  id: string,
  summary: string,
  overrides: Partial<ConversationEntry["summary"]> = {},
): ConversationEntry {
  return {
    id,
    summary: {
      summary,
      stepCount: 5,
      lastModifiedTime: "2026-12-19T08:00:00Z",
      trajectoryId: `t-${id}`,
      status: "CASCADE_RUN_STATUS_IDLE",
      createdTime: "2026-12-19T07:00:00Z",
      workspaces: [{ workspaceFolderAbsoluteUri: "file:///d:/Googlework" }],
      ...overrides,
    },
  };
}

describe("Sidebar conversation management & archive filter", () => {
  const defaultProps = {
    activeId: null,
    onSelect: vi.fn(),
    onNew: vi.fn(),
    onDelete: vi.fn(),
    onRename: vi.fn(),
    onTogglePin: vi.fn(),
    onToggleArchive: vi.fn(),
    onSettings: vi.fn(),
    loading: false,
    connected: true,
    isOpen: true,
    onToggle: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("hides archived conversations by default and reveals them via top-right filter menu", () => {
    const conversations = [
      makeEntry("c1", "Active Chat"),
      makeEntry("c2", "Old Archived Chat", {
        archived: true,
        annotations: { archived: true },
      }),
    ];

    render(<Sidebar {...defaultProps} conversations={conversations} />);

    expect(screen.getByText("Active Chat")).toBeInTheDocument();
    expect(screen.queryByText("Old Archived Chat")).not.toBeInTheDocument();

    // Open filter menu -> Show archived
    fireEvent.click(screen.getByRole("button", { name: "Filter conversations" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Show archived/i }));
    expect(screen.getByText("Active Chat")).toBeInTheDocument();
    expect(screen.getByText("Old Archived Chat")).toBeInTheDocument();

    // Restore button right beside archived conversation works immediately (no confirm modal)
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(defaultProps.onToggleArchive).toHaveBeenCalledWith("c2", false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Switch to Archived only
    fireEvent.click(screen.getByRole("button", { name: "Filter conversations" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Archived only/i }));
    expect(screen.queryByText("Active Chat")).not.toBeInTheDocument();
    expect(screen.getByText("Old Archived Chat")).toBeInTheDocument();
  });

  it("supports pin, archive, and inline rename without confirmation dialog", () => {
    const conversations = [
      makeEntry("c1", "Regular Chat", {
        lastModifiedTime: "2026-12-19T09:00:00Z",
      }),
      makeEntry("c2", "Pinned Chat", {
        pinned: true,
        annotations: { pinned: true },
        lastModifiedTime: "2026-12-19T07:00:00Z",
      }),
    ];

    render(<Sidebar {...defaultProps} conversations={conversations} />);

    // Pinned item should appear before newer non-pinned item
    const titles = Array.from(document.querySelectorAll(".sidebar-item-title")).map(
      (el) => el.textContent?.trim(),
    );
    expect(titles).toEqual(["Pinned Chat", "Regular Chat"]);

    // Pin the regular chat
    const menuBtns = screen.getAllByRole("button", { name: "More options" });
    fireEvent.click(menuBtns[1]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin" }));
    expect(defaultProps.onTogglePin).toHaveBeenCalledWith("c1", true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Archive the regular chat
    fireEvent.click(menuBtns[1]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
    expect(defaultProps.onToggleArchive).toHaveBeenCalledWith("c1", true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Inline rename
    fireEvent.click(menuBtns[1]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const input = screen.getByPlaceholderText("Enter title...");
    fireEvent.change(input, { target: { value: "Renamed Title" } });
    fireEvent.submit(input.closest("form")!);
    expect(defaultProps.onRename).toHaveBeenCalledWith("c1", "Renamed Title");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows confirmation modal before deleting a conversation", () => {
    const conversations = [makeEntry("c1", "Delete Target")];
    render(<Sidebar {...defaultProps} conversations={conversations} />);

    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

    const dialog = screen.getByRole("dialog", { name: "Delete conversation?" });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Delete Target");
    expect(defaultProps.onDelete).not.toHaveBeenCalled();

    // Cancel closes dialog without deleting
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(defaultProps.onDelete).not.toHaveBeenCalled();

    // Confirm deletes
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(defaultProps.onDelete).toHaveBeenCalledWith("c1");
  });
});
