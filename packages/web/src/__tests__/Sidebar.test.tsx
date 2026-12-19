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
    onNewInProject: vi.fn(),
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

  it("renders desktop Projects -> project list and Conversations -> standalone list", () => {
    const projects = [
      {
        id: "proj-gw",
        name: "Googlework",
        folderUris: ["file:///d%3A/Googlework"],
      },
      {
        id: "proj-hk",
        name: "geminihk",
        folderUris: ["file:///d%3A/geminihk"],
      },
      {
        id: "proj-cli",
        name: "CLI Project",
        folderUris: [],
      },
    ];
    const conversations = [
      makeEntry("c-gw", "Googlework Chat", {
        projectId: "proj-gw",
        projectName: "Googlework",
      }),
      // Has workspaces[0] pointing at Googlework, but NO projectId -> must sit under Conversations!
      makeEntry("c-none", "Standalone Mobile Chat", {
        workspaces: [{ workspaceFolderAbsoluteUri: "file:///d:/Googlework" }],
      }),
    ];

    render(
      <Sidebar
        {...defaultProps}
        projects={projects}
        conversations={conversations}
      />,
    );

    // Section headers: Projects (collapsible) and Conversations
    expect(screen.getByRole("button", { name: "Projects" })).toBeInTheDocument();
    expect(screen.getByText("Conversations")).toBeInTheDocument();

    // Project names sorted alphabetically just like desktop: CLI Project -> geminihk -> Googlework
    const groupNames = Array.from(
      document.querySelectorAll(".workspace-group-name"),
    ).map((el) => el.textContent?.trim());
    expect(groupNames).toEqual(["CLI Project", "geminihk", "Googlework"]);

    // Standalone chat is visible directly under Conversations, while project chats are collapsed by default
    expect(screen.getByText("Standalone Mobile Chat")).toBeInTheDocument();
    expect(screen.queryByText("Googlework Chat")).not.toBeInTheDocument();

    // Clicking Googlework folder expands its conversations
    fireEvent.click(screen.getByRole("button", { name: /^Googlework/i }));
    expect(screen.getByText("Googlework Chat")).toBeInTheDocument();

    // Clicking "+" on geminihk creates a chat inside proj-hk
    fireEvent.click(
      screen.getByRole("button", { name: "New chat in geminihk" }),
    );
    expect(defaultProps.onNewInProject).toHaveBeenCalledWith(
      "proj-hk",
      "file:///d%3A/geminihk",
    );

    // Clicking "+" on Conversations creates a standalone chat (projectId = null)
    fireEvent.click(
      screen.getByRole("button", { name: "New chat in Conversations" }),
    );
    expect(defaultProps.onNewInProject).toHaveBeenCalledWith(null, undefined);
  });

  it("supports switching group-by mode (Project / Status / None)", () => {
    const conversations = [
      makeEntry("c-run", "Running Task", {
        status: "CASCADE_RUN_STATUS_RUNNING",
      }),
      makeEntry("c-idle", "Idle Task", {
        status: "CASCADE_RUN_STATUS_IDLE",
      }),
    ];

    render(<Sidebar {...defaultProps} conversations={conversations} />);

    // Switch to Status grouping
    fireEvent.click(screen.getByRole("button", { name: "Filter conversations" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Status" }));
    const statusGroups = Array.from(
      document.querySelectorAll(".workspace-group-name"),
    ).map((el) => el.textContent?.trim());
    expect(statusGroups).toEqual(["Running", "Idle"]);

    // Switch to None (flat list)
    fireEvent.click(screen.getByRole("button", { name: "Filter conversations" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "None" }));
    expect(document.querySelectorAll(".workspace-group-name").length).toBe(0);
    expect(screen.getByText("Running Task")).toBeInTheDocument();
    expect(screen.getByText("Idle Task")).toBeInTheDocument();
  });
});
