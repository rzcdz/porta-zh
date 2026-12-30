import { render, screen, fireEvent, waitFor } from "@testing-library/react";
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
    onDeleteProject: vi.fn(),
    onBatchDelete: vi.fn(),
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

  it("shows confirmation modal with conversation counts before deleting a project", async () => {
    const projects = [
      {
        id: "proj-gw",
        name: "Googlework",
        folderUris: ["file:///d%3A/Googlework"],
      },
    ];
    const conversations = [
      makeEntry("c1", "Active 1", {
        projectId: "proj-gw",
        projectName: "Googlework",
      }),
      makeEntry("c2", "Active 2", {
        projectId: "proj-gw",
        projectName: "Googlework",
      }),
      makeEntry("c3", "Archived 1", {
        projectId: "proj-gw",
        projectName: "Googlework",
        archived: true,
        annotations: { archived: true },
      }),
      makeEntry("c-none", "Standalone Chat"),
    ];

    defaultProps.onDeleteProject.mockResolvedValueOnce(undefined);

    render(
      <Sidebar
        {...defaultProps}
        projects={projects}
        conversations={conversations}
      />,
    );

    // Standalone Conversations section has no delete project button
    expect(
      screen.queryByRole("button", { name: "Delete project Conversations" }),
    ).not.toBeInTheDocument();

    // Open delete confirmation modal for Googlework
    fireEvent.click(
      screen.getByRole("button", { name: "Delete project Googlework" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Delete project?" });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Googlework");
    expect(dialog).toHaveTextContent(
      "This project contains 2 active conversations and 1 archived conversation.",
    );
    expect(defaultProps.onDeleteProject).not.toHaveBeenCalled();

    // Cancel closes dialog without calling onDeleteProject
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(defaultProps.onDeleteProject).not.toHaveBeenCalled();

    // Re-open and confirm
    fireEvent.click(
      screen.getByRole("button", { name: "Delete project Googlework" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(defaultProps.onDeleteProject).toHaveBeenCalledWith("proj-gw");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("keeps confirmation modal open and shows error if project deletion fails", async () => {
    const projects = [
      {
        id: "proj-fail",
        name: "FailProject",
        folderUris: [],
      },
    ];
    defaultProps.onDeleteProject.mockRejectedValueOnce(
      new Error("API 502: LS unavailable"),
    );

    render(
      <Sidebar
        {...defaultProps}
        projects={projects}
        conversations={[]}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Delete project FailProject" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "API 502: LS unavailable",
      );
      expect(
        screen.getByRole("dialog", { name: "Delete project?" }),
      ).toBeInTheDocument();
    });
  });

  it("supports selecting and batch deleting a single conversation", async () => {
    const conversations = [
      makeEntry("c1", "Single Chat"),
      makeEntry("c2", "Keep Chat"),
    ];
    defaultProps.onBatchDelete.mockResolvedValueOnce({
      deletedConversationIds: ["c1"],
      deletedProjectIds: [],
      failed: [],
    });

    render(<Sidebar {...defaultProps} conversations={conversations} />);

    fireEvent.click(screen.getByRole("button", { name: "Batch select" }));
    const deleteBtn = screen.getByRole("button", { name: "Delete selected (0)" });
    expect(deleteBtn).toBeDisabled();

    // Selecting row toggles selection instead of opening conversation
    fireEvent.click(screen.getByText("Single Chat"));
    expect(defaultProps.onSelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete selected (1)" }));
    const dialog = screen.getByRole("dialog", { name: "Delete selected items?" });
    expect(dialog).toHaveTextContent("1 conversation selected");
    expect(dialog).toHaveTextContent("Single Chat");

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(defaultProps.onBatchDelete).toHaveBeenCalledWith({
        projectIds: [],
        conversationIds: ["c1"],
      });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Delete selected/i })).not.toBeInTheDocument();
    });
  });

  it("supports multi-selecting projects and conversations (including inside expanded folders)", async () => {
    const projects = [
      { id: "proj-1", name: "Alpha", folderUris: [] },
      { id: "proj-2", name: "Beta", folderUris: [] },
    ];
    const conversations = [
      makeEntry("c-beta", "Beta Inner Chat", {
        projectId: "proj-2",
        projectName: "Beta",
      }),
      makeEntry("c-solo", "Solo Chat"),
    ];
    defaultProps.onBatchDelete.mockResolvedValueOnce({
      deletedConversationIds: ["c-solo", "c-beta"],
      deletedProjectIds: ["proj-1"],
      failed: [],
    });

    render(
      <Sidebar
        {...defaultProps}
        projects={projects}
        conversations={conversations}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Batch select" }));
    // Select project Alpha via checkbox
    fireEvent.click(screen.getByRole("checkbox", { name: "Select project Alpha" }));
    // Expand Beta folder (should stay in selection mode and NOT select Beta)
    fireEvent.click(screen.getByRole("button", { name: /^Beta/i }));
    // Select inner chat inside Beta and standalone Solo Chat
    fireEvent.click(screen.getByRole("checkbox", { name: "Select conversation Beta Inner Chat" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select conversation Solo Chat" }));

    fireEvent.click(screen.getByRole("button", { name: "Delete selected (3)" }));
    const dialog = screen.getByRole("dialog", { name: "Delete selected items?" });
    expect(dialog).toHaveTextContent("1 project, 2 conversations selected");
    expect(dialog).toHaveTextContent("Alpha");
    expect(dialog).toHaveTextContent("Beta Inner Chat");
    expect(dialog).toHaveTextContent("Solo Chat");

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(defaultProps.onBatchDelete).toHaveBeenCalledWith({
        projectIds: ["proj-1"],
        conversationIds: ["c-beta", "c-solo"],
      });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("supports select all / clear and keeps failed items selected on partial failure", async () => {
    const projects = [{ id: "proj-1", name: "Alpha", folderUris: [] }];
    const conversations = [makeEntry("c1", "Chat One")];
    defaultProps.onBatchDelete.mockResolvedValueOnce({
      deletedConversationIds: ["c1"],
      deletedProjectIds: [],
      failed: [{ kind: "project", id: "proj-1", error: "locked" }],
    });

    render(
      <Sidebar
        {...defaultProps}
        projects={projects}
        conversations={conversations}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Batch select" }));
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(screen.getByRole("button", { name: "Delete selected (2)" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("button", { name: "Delete selected (0)" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete selected (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("1 item failed to delete.");
      expect(screen.getByRole("alert")).toHaveTextContent("locked");
      expect(
        screen.getByRole("checkbox", { name: "Select project Alpha" }),
      ).toBeChecked();
      expect(
        screen.getByRole("checkbox", { name: "Select conversation Chat One" }),
      ).not.toBeChecked();
    });
  });

  it("flips conversation context menu upward when near the bottom of the viewport", () => {
    const conversations = [makeEntry("c-bottom", "Bottom Chat")];
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 600,
    });

    try {
      render(<Sidebar {...defaultProps} conversations={conversations} />);
      const moreBtn = screen.getByRole("button", { name: "More options" });
      vi.spyOn(moreBtn, "getBoundingClientRect").mockReturnValue({
        top: 540,
        bottom: 568,
        left: 260,
        right: 288,
        width: 28,
        height: 28,
        x: 260,
        y: 540,
        toJSON: () => ({}),
      });

      const origGetRect = HTMLElement.prototype.getBoundingClientRect;
      const protoSpy = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: HTMLElement) {
          if (this.getAttribute("role") === "menu") {
            return {
              top: 0,
              bottom: 160,
              left: 0,
              right: 140,
              width: 140,
              height: 160,
              x: 0,
              y: 0,
              toJSON: () => ({}),
            };
          }
          return origGetRect.call(this);
        });

      fireEvent.click(moreBtn);
      const menu = screen.getByRole("menu");
      // Flipped above the anchor (540 - 160 - 4 = 376) instead of overflowing below 568
      expect(parseFloat(menu.style.top)).toBeLessThan(540);
      expect(parseFloat(menu.style.top)).toBeGreaterThanOrEqual(8);

      protoSpy.mockRestore();
    } finally {
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: origInnerHeight,
      });
    }
  });

  it("creates a new project from the Projects section modal", async () => {
    const onCreateProject = vi.fn().mockResolvedValue({
      id: "proj-new",
      name: "NewProj",
      folderUris: ["file:///d%3A/NewProj"],
    });

    render(
      <Sidebar
        {...defaultProps}
        projects={[]}
        conversations={[]}
        onCreateProject={onCreateProject}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = screen.getByRole("dialog", { name: "New project" });
    expect(dialog).toBeInTheDocument();

    fireEvent.change(
      screen.getByPlaceholderText(/e\.g\. My App/i),
      { target: { value: "NewProj" } },
    );
    fireEvent.change(
      screen.getByPlaceholderText(/e\.g\. D:\\Projects\\my-app/i),
      { target: { value: "D:\\NewProj" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(onCreateProject).toHaveBeenCalledWith({
        name: "NewProj",
        folderPath: "D:\\NewProj",
      });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("renders Automations action button when onAutomations is provided", () => {
    const onAutomations = vi.fn();
    render(
      <Sidebar
        {...defaultProps}
        conversations={[]}
        onAutomations={onAutomations}
        isAutomationsActive
      />,
    );

    const btn = screen.getByRole("button", { name: "Automations" });
    expect(btn).toHaveClass("active");
    fireEvent.click(btn);
    expect(onAutomations).toHaveBeenCalledTimes(1);
  });
});
