import { useMemo, useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import type { ConversationEntry } from "../hooks/useConversations";
import type { ProjectInfo } from "../types";
import { api } from "../api/client";
import { useI18n, type MessageCatalog } from "../i18n";
import {
  getCustomTitleIds,
  isConversationArchived,
  isConversationPinned,
  markCustomTitleId,
  resolveConversationTitle,
} from "../utils/conversationTitle";
import {
  IconPlus,
  IconSearch,
  IconMenu,
  IconMore,
  IconX,
  IconCheck,
  IconSpinner,
  IconGear,
  IconPin,
  IconPencil,
  IconArchive,
  IconArchiveRestore,
  IconTrash,
  IconFilter,
  IconFolder,
  IconChevron,
} from "./Icons";

type FilterMode = "active" | "all" | "archived";
type GroupByMode = "project" | "status" | "none";

const GROUP_BY_STORAGE_KEY = "porta:groupBy";
const PROJECTS_COLLAPSED_KEY = "porta:projectsSectionCollapsed";
const OPEN_PROJECTS_KEY = "porta:openProjects";

function readInitialGroupBy(): GroupByMode {
  try {
    const raw = localStorage.getItem(GROUP_BY_STORAGE_KEY);
    if (raw === "project" || raw === "status" || raw === "none") {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return "project";
}

function readInitialProjectsCollapsed(): boolean {
  try {
    return localStorage.getItem(PROJECTS_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

function readInitialOpenProjects(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(OPEN_PROJECTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return parsed as Record<string, boolean>;
      }
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

interface Props {
  conversations: ConversationEntry[];
  projects?: ProjectInfo[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onNewInProject?: (projectId: string | null, folderUri?: string) => void;
  onDelete: (id: string) => void;
  onRename?: (id: string, title: string) => void;
  onTogglePin?: (id: string, pinned: boolean) => void;
  onToggleArchive?: (id: string, archived: boolean) => void;
  onSettings: () => void;
  loading: boolean;
  connected: boolean;
  isOpen: boolean;
  onToggle: () => void;
}

interface WorkspaceGroup {
  key: string;
  name: string;
  projectId?: string | null;
  folderUri?: string;
  canCreate?: boolean;
  conversations: ConversationEntry[];
  hasRunning: boolean;
}

const PREVIEW_COUNT = 5;
const NO_WORKSPACE_KEY = "__no_workspace__";
const STATUS_RUNNING_KEY = "__status_running__";
const STATUS_IDLE_KEY = "__status_idle__";
const ALL_FLAT_KEY = "__all__";

function relativeTime(iso: string, t: MessageCatalog): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return t.justNow;
  if (mins < 60) return t.minutesAgo(mins);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t.hoursAgo(hours);
  const days = Math.floor(hours / 24);
  return t.daysAgo(days);
}

function resolveProjectId(conv: ConversationEntry): string | undefined {
  const top = conv.summary.projectId?.trim();
  if (top) return top;
  const nested = conv.summary.trajectoryMetadata?.projectId?.trim();
  if (nested) return nested;
  return undefined;
}

function sortConversationsInGroup(convs: ConversationEntry[]): ConversationEntry[] {
  // Sort within group: pinned first (non-archived), non-archived before archived,
  // running first, then by lastModifiedTime desc.
  return convs.sort((a, b) => {
    const aArch = isConversationArchived(a.summary);
    const bArch = isConversationArchived(b.summary);
    if (aArch !== bArch) return aArch ? 1 : -1;

    const aPin = !aArch && isConversationPinned(a.summary);
    const bPin = !bArch && isConversationPinned(b.summary);
    if (aPin !== bPin) return aPin ? -1 : 1;

    const aRunning = a.summary.status === "CASCADE_RUN_STATUS_RUNNING";
    const bRunning = b.summary.status === "CASCADE_RUN_STATUS_RUNNING";
    if (aRunning !== bRunning) return aRunning ? -1 : 1;

    return (
      new Date(b.summary.lastModifiedTime).getTime() -
      new Date(a.summary.lastModifiedTime).getTime()
    );
  });
}

function isUnloaded(conv: ConversationEntry): boolean {
  return conv.summary.status === "CASCADE_RUN_STATUS_UNLOADED";
}

/** Three-dot context menu for a conversation row */
function ContextMenu({
  archived,
  pinned,
  onTogglePin,
  onRename,
  onToggleArchive,
  onDelete,
  onClose,
}: {
  archived: boolean;
  pinned: boolean;
  onTogglePin: () => void;
  onRename: () => void;
  onToggleArchive: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("touchstart", handler, { passive: true });
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("touchstart", handler);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="context-menu" role="menu">
      {!archived && (
        <button
          type="button"
          role="menuitem"
          className="context-menu-item"
          onClick={(e) => {
            e.stopPropagation();
            onTogglePin();
            onClose();
          }}
        >
          <IconPin size={13} />
          <span>{pinned ? t.unpin : t.pin}</span>
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        className="context-menu-item"
        onClick={(e) => {
          e.stopPropagation();
          onRename();
          onClose();
        }}
      >
        <IconPencil size={13} />
        <span>{t.rename}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="context-menu-item"
        onClick={(e) => {
          e.stopPropagation();
          onToggleArchive();
          onClose();
        }}
      >
        {archived ? <IconArchiveRestore size={13} /> : <IconArchive size={13} />}
        <span>{archived ? t.restore : t.archive}</span>
      </button>
      <div className="context-menu-divider" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="context-menu-item danger"
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
          onClose();
        }}
      >
        <IconTrash size={13} />
        <span>{t.delete}</span>
      </button>
    </div>
  );
}

/** Confirmation modal shown only before permanently deleting a conversation */
function DeleteConfirmModal({
  title,
  onCancel,
  onConfirm,
}: {
  title: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [onCancel]);

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-conv-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-icon-circle" aria-hidden="true">
          <IconTrash size={20} />
        </div>
        <h2 id="delete-conv-modal-title" className="modal-title">
          {t.deleteConfirmTitle}
        </h2>
        <p className="modal-body">{t.deleteConfirmBody}</p>
        {title && <div className="modal-preview">{title}</div>}
        <div className="modal-actions">
          <button
            type="button"
            className="modal-btn modal-btn-secondary"
            onClick={onCancel}
          >
            {t.cancel}
          </button>
          <button
            type="button"
            className="modal-btn modal-btn-danger"
            onClick={onConfirm}
          >
            {t.deleteConfirmAction}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Sidebar action items ──

interface SidebarAction {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
}

export function Sidebar({
  conversations,
  projects = [],
  activeId,
  onSelect,
  onNew,
  onNewInProject,
  onDelete,
  onRename,
  onTogglePin,
  onToggleArchive,
  onSettings,
  loading,
  connected,
  isOpen,
  onToggle,
}: Props) {
  const { locale, t } = useI18n();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [projectsSectionCollapsed, setProjectsSectionCollapsed] = useState<boolean>(
    readInitialProjectsCollapsed,
  );
  const [openProjects, setOpenProjects] = useState<Record<string, boolean>>(
    readInitialOpenProjects,
  );
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<FilterMode>("active");
  const [groupBy, setGroupBy] = useState<GroupByMode>(readInitialGroupBy);
  const [filterOpen, setFilterOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [customTitleIds, setCustomTitleIds] = useState<Set<string>>(() =>
    getCustomTitleIds(),
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<
    | {
        id: string;
        title: string;
        snippets: string[];
        matchCount: number;
      }[]
    | null
  >(null);
  const [searching, setSearching] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const closeMenu = useCallback(() => setMenuOpen(null), []);

  useEffect(() => {
    if (!filterOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFilterOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside, { passive: true });
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [filterOpen]);

  useEffect(() => {
    if (renamingId) {
      setTimeout(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      }, 0);
    }
  }, [renamingId]);

  const archivedCount = useMemo(
    () => conversations.filter((c) => isConversationArchived(c.summary)).length,
    [conversations],
  );

  const visibleConversations = useMemo(() => {
    if (filterMode === "active") {
      return conversations.filter((c) => !isConversationArchived(c.summary));
    }
    if (filterMode === "archived") {
      return conversations.filter((c) => isConversationArchived(c.summary));
    }
    return conversations;
  }, [conversations, filterMode]);

  const convById = useMemo(() => {
    const map = new Map<string, ConversationEntry>();
    for (const c of conversations) map.set(c.id, c);
    return map;
  }, [conversations]);

  const handleGroupByChange = useCallback((mode: GroupByMode) => {
    setGroupBy(mode);
    try {
      localStorage.setItem(GROUP_BY_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  const projectById = useMemo(() => {
    const map = new Map<string, ProjectInfo>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const groups = useMemo<WorkspaceGroup[]>(() => {
    if (groupBy === "none") {
      const sorted = sortConversationsInGroup([...visibleConversations]);
      if (sorted.length === 0) return [];
      return [
        {
          key: ALL_FLAT_KEY,
          name: ALL_FLAT_KEY,
          conversations: sorted,
          hasRunning: sorted.some(
            (c) => c.summary.status === "CASCADE_RUN_STATUS_RUNNING",
          ),
        },
      ];
    }

    if (groupBy === "status") {
      const running: ConversationEntry[] = [];
      const idle: ConversationEntry[] = [];
      for (const conv of visibleConversations) {
        if (conv.summary.status === "CASCADE_RUN_STATUS_RUNNING") {
          running.push(conv);
        } else {
          idle.push(conv);
        }
      }
      const result: WorkspaceGroup[] = [];
      if (running.length > 0) {
        result.push({
          key: STATUS_RUNNING_KEY,
          name: t.statusGroupRunning,
          conversations: sortConversationsInGroup(running),
          hasRunning: true,
        });
      }
      if (idle.length > 0) {
        result.push({
          key: STATUS_IDLE_KEY,
          name: t.statusGroupIdle,
          conversations: sortConversationsInGroup(idle),
          hasRunning: false,
        });
      }
      return result;
    }

    // groupBy === "project" — strictly follow desktop projectId / projects/*.json.
    // Conversations WITHOUT a projectId go into NO_WORKSPACE_KEY ("无工作组"),
    // NEVER folded into a workspace based on workspaces[0].
    const map = new Map<
      string,
      {
        name: string;
        projectId: string | null;
        folderUri?: string;
        canCreate: boolean;
        conversations: ConversationEntry[];
      }
    >();

    // Seed all known desktop projects when not viewing archived-only so users
    // can see every desktop group and create a new chat inside it.
    if (filterMode !== "archived") {
      for (const proj of projects) {
        map.set(`project:${proj.id}`, {
          name: proj.name,
          projectId: proj.id,
          folderUri: proj.folderUris[0],
          canCreate: true,
          conversations: [],
        });
      }
    }

    for (const conv of visibleConversations) {
      const projId = resolveProjectId(conv);
      let key: string;
      let name: string;
      let projectId: string | null = null;
      let folderUri: string | undefined;
      let canCreate = false;

      if (projId) {
        const known = projectById.get(projId);
        key = `project:${projId}`;
        name = known?.name ?? conv.summary.projectName ?? projId;
        projectId = projId;
        folderUri = known?.folderUris[0];
        canCreate = true;
      } else if (conv.summary.projectName) {
        key = `name:${conv.summary.projectName}`;
        name = conv.summary.projectName;
      } else {
        key = NO_WORKSPACE_KEY;
        name = NO_WORKSPACE_KEY;
        projectId = null;
        canCreate = true;
      }

      const bucket = map.get(key) ?? {
        name,
        projectId,
        folderUri,
        canCreate,
        conversations: [],
      };
      bucket.conversations.push(conv);
      map.set(key, bucket);
    }

    return Array.from(map.entries())
      .map(([key, bucket]) => {
        const sorted = sortConversationsInGroup(bucket.conversations);
        return {
          key,
          name: bucket.name,
          projectId: bucket.projectId,
          folderUri: bucket.folderUri,
          canCreate: bucket.canCreate,
          conversations: sorted,
          hasRunning: sorted.some(
            (c) => c.summary.status === "CASCADE_RUN_STATUS_RUNNING",
          ),
        };
      })
      .sort((a, b) => {
        if (a.key === NO_WORKSPACE_KEY && b.key !== NO_WORKSPACE_KEY) return 1;
        if (a.key !== NO_WORKSPACE_KEY && b.key === NO_WORKSPACE_KEY) return -1;

        return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      });
  }, [visibleConversations, groupBy, filterMode, projects, projectById, t]);

  const projectGroups = useMemo(
    () =>
      groupBy === "project"
        ? groups.filter((g) => g.key !== NO_WORKSPACE_KEY)
        : [],
    [groupBy, groups],
  );

  const standaloneConversations = useMemo(
    () =>
      groupBy === "project"
        ? (groups.find((g) => g.key === NO_WORKSPACE_KEY)?.conversations ?? [])
        : [],
    [groupBy, groups],
  );

  const toggleProjectsSection = () => {
    setProjectsSectionCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PROJECTS_COLLAPSED_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toggleProjectFolder = (key: string) => {
    setOpenProjects((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(OPEN_PROJECTS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toggleGroup = (name: string) => {
    setCollapsed((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const toggleExpanded = (name: string) => {
    setExpanded((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const startRename = useCallback((id: string, currentTitle: string) => {
    setRenamingId(id);
    setRenameValue(currentTitle);
  }, []);

  const cancelRename = useCallback(() => {
    setRenamingId(null);
    setRenameValue("");
  }, []);

  const commitRename = useCallback(() => {
    if (!renamingId) return;
    const trimmed = renameValue.trim();
    const targetId = renamingId;
    setRenamingId(null);
    setRenameValue("");
    if (!trimmed) return;
    markCustomTitleId(targetId);
    setCustomTitleIds((prev) => {
      const next = new Set(prev);
      next.add(targetId);
      return next;
    });
    onRename?.(targetId, trimmed);
  }, [renamingId, renameValue, onRename]);

  const actions: SidebarAction[] = [
    { icon: <IconPlus size={14} />, label: t.newChat, onClick: onNew },
    {
      icon: <IconSearch size={14} />,
      label: t.search,
      onClick: () => {
        setSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 50);
      },
    },
    { icon: <IconGear size={14} />, label: t.settings, onClick: onSettings },
  ];

  // Debounced search
  const handleSearchInput = useCallback((value: string) => {
    setSearchQuery(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);

    if (!value.trim()) {
      setSearchResults(null);
      setSearching(false);
      return;
    }

    setSearching(true);
    searchTimer.current = setTimeout(async () => {
      try {
        const data = await api.search(value.trim());
        setSearchResults(data.results);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 400);
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery("");
    setSearchResults(null);
    setSearching(false);
  }, []);

  // Track when each conversation was last "seen" by the user.
  const [seenAt, setSeenAt] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem("porta:seenAt") ?? "{}");
    } catch {
      return {};
    }
  });

  const markSeen = useCallback(
    (convId: string) => {
      const conv = conversations.find((c) => c.id === convId);
      if (!conv) return;
      setSeenAt((prev) => {
        const next = { ...prev, [convId]: conv.summary.lastModifiedTime };
        try {
          localStorage.setItem("porta:seenAt", JSON.stringify(next));
        } catch {
          // localStorage can be unavailable in restricted browser contexts.
        }
        return next;
      });
    },
    [conversations],
  );

  // Auto-mark active thread as seen when it receives updates
  useEffect(() => {
    if (activeId) markSeen(activeId);
  }, [activeId, conversations, markSeen]);

  const renderItem = (conv: ConversationEntry) => {
    const isRunning = conv.summary.status === "CASCADE_RUN_STATUS_RUNNING";
    const archived = isConversationArchived(conv.summary);
    const pinned = !archived && isConversationPinned(conv.summary);
    const unloaded = isUnloaded(conv);
    const displayTitle = resolveConversationTitle(
      conv.summary,
      locale,
      customTitleIds.has(conv.id),
    );
    const lastSeen = seenAt[conv.id];
    const hasUpdates =
      !isRunning &&
      !archived &&
      conv.id !== activeId &&
      !!lastSeen &&
      new Date(conv.summary.lastModifiedTime).getTime() >
        new Date(lastSeen).getTime();

    if (renamingId === conv.id) {
      return (
        <div
          key={conv.id}
          className={`sidebar-item ${conv.id === activeId ? "active" : ""}`}
          onClick={(e) => e.stopPropagation()}
        >
          <form
            className="sidebar-rename-form"
            onSubmit={(e) => {
              e.preventDefault();
              commitRename();
            }}
          >
            <input
              ref={renameInputRef}
              type="text"
              className="sidebar-rename-input"
              value={renameValue}
              placeholder={t.renamePlaceholder}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  cancelRename();
                }
              }}
            />
            <button
              type="submit"
              className="sidebar-rename-btn confirm"
              aria-label={t.submit}
              title={t.submit}
            >
              <IconCheck size={13} />
            </button>
            <button
              type="button"
              className="sidebar-rename-btn"
              onClick={cancelRename}
              aria-label={t.cancel}
              title={t.cancel}
            >
              <IconX size={13} />
            </button>
          </form>
        </div>
      );
    }

    return (
      <div
        key={conv.id}
        className={`sidebar-item ${conv.id === activeId ? "active" : ""} ${archived || unloaded ? "dimmed" : ""}`}
        onClick={() => {
          markSeen(conv.id);
          onSelect(conv.id);
        }}
      >
        <div className="sidebar-item-content">
          <div className="sidebar-item-title">
            {pinned && <IconPin size={11} className="sidebar-item-pin" />}
            <span>{displayTitle}</span>
          </div>
          <div className="sidebar-item-meta">
            {relativeTime(conv.summary.lastModifiedTime, t)}
            {" · "}
            {t.stepsCount(conv.summary.stepCount)}
            {archived && (
              <>
                {" · "}
                <span className="sidebar-item-archived-badge">
                  {t.archivedBadge}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="sidebar-item-right">
          {isRunning && <IconSpinner size={13} className="item-indicator" />}
          {hasUpdates && <span className="item-dot" />}
          {archived && (
            <button
              type="button"
              className="sidebar-item-restore-btn"
              onClick={(e) => {
                e.stopPropagation();
                onToggleArchive?.(conv.id, false);
              }}
              title={t.restore}
              aria-label={t.restore}
            >
              <IconArchiveRestore size={13} />
            </button>
          )}
          <button
            type="button"
            className={`sidebar-item-menu-btn${menuOpen === conv.id ? " open" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(menuOpen === conv.id ? null : conv.id);
            }}
            title={t.moreOptions}
            aria-label={t.moreOptions}
          >
            <IconMore size={13} />
          </button>
          {menuOpen === conv.id && (
            <ContextMenu
              archived={archived}
              pinned={pinned}
              onTogglePin={() => onTogglePin?.(conv.id, !pinned)}
              onRename={() => startRename(conv.id, displayTitle)}
              onToggleArchive={() => onToggleArchive?.(conv.id, !archived)}
              onDelete={() =>
                setPendingDelete({ id: conv.id, title: displayTitle })
              }
              onClose={closeMenu}
            />
          )}
        </div>
      </div>
    );
  };

  // ── Collapsed state: icon strip ──
  if (!isOpen) {
    return (
      <aside className="sidebar sidebar-collapsed">
        <div className="sidebar-collapsed-icons">
          <button
            className="sidebar-icon-btn"
            onClick={onToggle}
            title={t.expandSidebar}
          >
            <IconMenu size={16} />
          </button>
          {actions.map((action, i) => (
            <button
              key={i}
              className={`sidebar-icon-btn ${action.active ? "active" : ""}`}
              onClick={action.onClick}
              title={action.label}
            >
              {action.icon}
            </button>
          ))}
        </div>
        <div
          className="sidebar-collapsed-bottom"
          title={connected ? t.connected : t.disconnected}
        />
      </aside>
    );
  }

  const filterBadgeLabel =
    filterMode === "all"
      ? t.filterAll
      : filterMode === "archived"
        ? t.filterArchivedOnly
        : null;

  // ── Open state ──
  return (
    <aside className="sidebar">
      {/* Header: brand + collapse */}
      <div className="sidebar-header">
        <span
          className="sidebar-brand"
          title={connected ? t.connected : t.disconnected}
        >
          Porta
        </span>
        <button
          className="sidebar-icon-btn"
          onClick={onToggle}
          title={t.collapseSidebar}
        >
          <IconMenu size={16} />
        </button>
      </div>

      {/* Action buttons */}
      <div className="sidebar-actions">
        {actions.map((action, i) => (
          <button
            key={i}
            className={`sidebar-action-btn ${action.active ? "active" : ""}`}
            onClick={action.onClick}
          >
            <span className="sidebar-action-icon">{action.icon}</span>
            <span className="sidebar-action-label">{action.label}</span>
          </button>
        ))}
      </div>

      {/* List header with top-right filter */}
      <div className="sidebar-list-header" ref={filterRef}>
        <div className="sidebar-list-heading">
          {groupBy !== "project" && <span>{t.conversationsHeader}</span>}
          {filterBadgeLabel && (
            <span className="sidebar-filter-badge">{filterBadgeLabel}</span>
          )}
        </div>
        <button
          type="button"
          className={`sidebar-filter-btn${filterMode !== "active" ? " active" : ""}`}
          onClick={() => setFilterOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={filterOpen}
          aria-label={t.filterConversations}
          title={t.filterConversations}
        >
          <IconFilter size={14} />
          {filterMode !== "active" && (
            <span className="filter-active-dot" aria-hidden="true" />
          )}
        </button>
        {filterOpen && (
          <div className="sidebar-filter-menu" role="menu">
            <div className="sidebar-filter-section-label">{t.groupByHeader}</div>
            {(
              [
                { mode: "project" as GroupByMode, label: t.groupByProject },
                { mode: "status" as GroupByMode, label: t.groupByStatus },
                { mode: "none" as GroupByMode, label: t.groupByNone },
              ]
            ).map((opt) => (
              <button
                key={opt.mode}
                type="button"
                role="menuitemradio"
                aria-checked={groupBy === opt.mode}
                className={`sidebar-filter-option${groupBy === opt.mode ? " active" : ""}`}
                onClick={() => {
                  handleGroupByChange(opt.mode);
                  setFilterOpen(false);
                }}
              >
                <span className="sidebar-filter-option-left">
                  {groupBy === opt.mode ? (
                    <IconCheck size={12} />
                  ) : (
                    <span className="sidebar-filter-spacer" />
                  )}
                  <span>{opt.label}</span>
                </span>
              </button>
            ))}
            <div className="sidebar-filter-divider" role="separator" />
            {(
              [
                { mode: "active" as FilterMode, label: t.filterActive },
                {
                  mode: "all" as FilterMode,
                  label: t.filterAll,
                  count: archivedCount,
                },
                {
                  mode: "archived" as FilterMode,
                  label: t.filterArchivedOnly,
                  count: archivedCount,
                },
              ]
            ).map((opt) => (
              <button
                key={opt.mode}
                type="button"
                role="menuitemradio"
                aria-checked={filterMode === opt.mode}
                className={`sidebar-filter-option${filterMode === opt.mode ? " active" : ""}`}
                onClick={() => {
                  setFilterMode(opt.mode);
                  setFilterOpen(false);
                }}
              >
                <span className="sidebar-filter-option-left">
                  {filterMode === opt.mode ? (
                    <IconCheck size={12} />
                  ) : (
                    <span className="sidebar-filter-spacer" />
                  )}
                  <span>{opt.label}</span>
                </span>
                {opt.count !== undefined && opt.count > 0 && (
                  <span className="sidebar-filter-count">{opt.count}</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Conversation list */}
      <div className="sidebar-list">
        {loading && conversations.length === 0 ? (
          <div
            style={{ display: "flex", justifyContent: "center", padding: 20 }}
          >
            <div className="loading-spinner" />
          </div>
        ) : visibleConversations.length === 0 && groups.length === 0 ? (
          <div className="sidebar-empty">
            {filterMode === "archived"
              ? t.noArchivedConversations
              : t.noActiveConversations}
          </div>
        ) : groupBy === "none" ? (
          <div className="workspace-group-items">
            {groups.flatMap((g) => g.conversations).map(renderItem)}
          </div>
        ) : groupBy === "project" ? (
          <>
            {projectGroups.length > 0 && (
              <div className="sidebar-section">
                <button
                  type="button"
                  className="sidebar-section-header"
                  onClick={toggleProjectsSection}
                  aria-expanded={!projectsSectionCollapsed}
                >
                  <span>{t.projectsHeader}</span>
                  <IconChevron
                    size={12}
                    className={`sidebar-section-chevron${projectsSectionCollapsed ? " collapsed" : ""}`}
                  />
                </button>
                {!projectsSectionCollapsed && (
                  <div className="sidebar-section-body">
                    {projectGroups.map((group) => {
                      const totalCount = group.conversations.length;
                      const isProjectOpen =
                        filterMode === "archived"
                          ? true
                          : (openProjects[group.key] ?? false);
                      const isExpanded = expanded[group.key] ?? false;
                      const visibleItems = isExpanded
                        ? group.conversations
                        : group.conversations.slice(0, PREVIEW_COUNT);
                      const hiddenCount = totalCount - PREVIEW_COUNT;

                      return (
                        <div key={group.key} className="workspace-group">
                          <div className="workspace-group-header-row">
                            <button
                              type="button"
                              className="workspace-group-header project-folder-header"
                              onClick={() => toggleProjectFolder(group.key)}
                              aria-expanded={isProjectOpen}
                            >
                              <IconFolder
                                size={14}
                                className="project-folder-icon"
                              />
                              <span className="workspace-group-name">
                                {group.name}
                              </span>
                              {totalCount > 0 && (
                                <span className="workspace-group-count">
                                  {totalCount}
                                </span>
                              )}
                            </button>
                            {group.canCreate && onNewInProject && (
                              <button
                                type="button"
                                className="workspace-group-add-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onNewInProject(
                                    group.projectId ?? null,
                                    group.folderUri,
                                  );
                                }}
                                title={t.newChatInGroup(group.name)}
                                aria-label={t.newChatInGroup(group.name)}
                              >
                                <IconPlus size={13} />
                              </button>
                            )}
                          </div>

                          {isProjectOpen && totalCount > 0 && (
                            <div className="workspace-group-items project-group-items">
                              {visibleItems.map(renderItem)}

                              {hiddenCount > 0 && (
                                <button
                                  className="see-all-btn"
                                  onClick={() => toggleExpanded(group.key)}
                                >
                                  {isExpanded
                                    ? t.showLess
                                    : t.showAll(totalCount)}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {standaloneConversations.length > 0 && (
              <div className="sidebar-section">
                <div className="sidebar-section-header-row">
                  <span className="sidebar-section-label">
                    {t.conversationsHeader}
                  </span>
                  {onNewInProject && (
                    <button
                      type="button"
                      className="workspace-group-add-btn"
                      onClick={() => onNewInProject(null, undefined)}
                      title={t.newChatInGroup(t.conversationsHeader)}
                      aria-label={t.newChatInGroup(t.conversationsHeader)}
                    >
                      <IconPlus size={13} />
                    </button>
                  )}
                </div>
                <div className="workspace-group-items">
                  {standaloneConversations.map(renderItem)}
                </div>
              </div>
            )}
          </>
        ) : (
          groups.map((group) => {
            const totalCount = group.conversations.length;
            const isGroupCollapsed = collapsed[group.key] ?? false;
            const isExpanded = expanded[group.key] ?? false;
            const visibleItems = isExpanded
              ? group.conversations
              : group.conversations.slice(0, PREVIEW_COUNT);
            const hiddenCount = totalCount - PREVIEW_COUNT;
            const displayLabel =
              group.name === NO_WORKSPACE_KEY ? t.noWorkspace : group.name;

            return (
              <div key={group.key} className="workspace-group">
                <div className="workspace-group-header-row">
                  <button
                    className="workspace-group-header"
                    onClick={() => toggleGroup(group.key)}
                  >
                    <span
                      className={`workspace-group-chevron ${isGroupCollapsed ? "collapsed" : ""}`}
                    >
                      ▾
                    </span>
                    <span className="workspace-group-name">{displayLabel}</span>
                    <span className="workspace-group-count">{totalCount}</span>
                  </button>
                  {group.canCreate && onNewInProject && (
                    <button
                      type="button"
                      className="workspace-group-add-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNewInProject(group.projectId ?? null, group.folderUri);
                      }}
                      title={t.newChatInGroup(displayLabel)}
                      aria-label={t.newChatInGroup(displayLabel)}
                    >
                      <IconPlus size={13} />
                    </button>
                  )}
                </div>

                {!isGroupCollapsed && (
                  <div className="workspace-group-items">
                    {visibleItems.map(renderItem)}

                    {hiddenCount > 0 && (
                      <button
                        className="see-all-btn"
                        onClick={() => toggleExpanded(group.key)}
                      >
                        {isExpanded ? t.showLess : t.showAll(totalCount)}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Delete confirmation modal (ONLY for Delete) */}
      {pendingDelete &&
        createPortal(
          <DeleteConfirmModal
            title={pendingDelete.title}
            onCancel={() => setPendingDelete(null)}
            onConfirm={() => {
              const target = pendingDelete;
              setPendingDelete(null);
              onDelete(target.id);
            }}
          />,
          document.body,
        )}

      {/* Search Modal */}
      {searchOpen && (
        <div className="search-modal-overlay" onClick={closeSearch}>
          <div
            className="search-modal"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") closeSearch();
            }}
          >
            <div className="search-modal-header">
              <IconSearch size={16} className="search-modal-icon" />
              <input
                ref={searchInputRef}
                className="search-modal-input"
                type="text"
                placeholder={t.searchPlaceholder}
                value={searchQuery}
                onChange={(e) => handleSearchInput(e.target.value)}
                autoFocus
              />
              <button className="search-modal-close" onClick={closeSearch}>
                <IconX size={13} />
              </button>
            </div>
            <div className="search-modal-results">
              {searching ? (
                <div className="search-modal-status">
                  <div className="loading-spinner" />
                </div>
              ) : searchResults === null ? (
                <div className="search-modal-status">
                  {t.searchPrompt}
                </div>
              ) : searchResults.length === 0 ? (
                <div className="search-modal-status">
                  {t.searchNoResults(searchQuery)}
                </div>
              ) : (
                searchResults.map((result) => {
                  const matched = convById.get(result.id);
                  const title = matched
                    ? resolveConversationTitle(
                        matched.summary,
                        locale,
                        customTitleIds.has(result.id),
                      )
                    : result.title;
                  return (
                    <button
                      key={result.id}
                      className="search-result-item"
                      onClick={() => {
                        onSelect(result.id);
                        closeSearch();
                      }}
                    >
                      <div className="search-result-title">{title}</div>
                      <div className="search-result-snippets">
                        {result.snippets.map((s, i) => (
                          <div key={i} className="search-result-snippet">
                            {s}
                          </div>
                        ))}
                      </div>
                      <div className="search-result-meta">
                        {t.searchMatchCount(result.matchCount)}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
