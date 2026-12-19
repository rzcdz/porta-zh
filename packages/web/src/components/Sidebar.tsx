import { useMemo, useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import type { ConversationEntry } from "../hooks/useConversations";
import { api } from "../api/client";
import { useI18n, type MessageCatalog } from "../i18n";
import { workspaceNameFromMetadata } from "../utils/workspaceNames";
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
} from "./Icons";

type FilterMode = "active" | "all" | "archived";

interface Props {
  conversations: ConversationEntry[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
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
  name: string;
  conversations: ConversationEntry[];
  hasRunning: boolean;
}

const PREVIEW_COUNT = 3;
const NO_WORKSPACE_KEY = "__no_workspace__";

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

function extractWorkspaceName(conv: ConversationEntry): string {
  if (conv.summary.projectName) {
    return conv.summary.projectName;
  }
  const name = workspaceNameFromMetadata(conv.summary.workspaces?.[0], {
    collapseAntigravityPlayground: true,
  });
  return name === "Others" ? NO_WORKSPACE_KEY : name;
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
  activeId,
  onSelect,
  onNew,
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
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<FilterMode>("active");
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

  const groups = useMemo<WorkspaceGroup[]>(() => {
    const map = new Map<string, ConversationEntry[]>();

    for (const conv of visibleConversations) {
      const name = extractWorkspaceName(conv);
      const list = map.get(name) ?? [];
      list.push(conv);
      map.set(name, list);
    }

    return Array.from(map.entries())
      .map(([name, convs]) => {
        // Sort within group: pinned first (non-archived), non-archived before archived,
        // running first, then by lastModifiedTime desc.
        convs.sort((a, b) => {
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
        return {
          name,
          conversations: convs,
          hasRunning: convs.some(
            (c) => c.summary.status === "CASCADE_RUN_STATUS_RUNNING",
          ),
        };
      })
      .sort((a, b) => {
        if (a.name === NO_WORKSPACE_KEY && b.name !== NO_WORKSPACE_KEY) return 1;
        if (a.name !== NO_WORKSPACE_KEY && b.name === NO_WORKSPACE_KEY) return -1;

        const aHasActive = a.conversations.some((c) => !isUnloaded(c));
        const bHasActive = b.conversations.some((c) => !isUnloaded(c));
        if (aHasActive !== bHasActive) return aHasActive ? -1 : 1;
        if (a.hasRunning !== b.hasRunning) return a.hasRunning ? -1 : 1;
        const aTime = Math.max(
          ...a.conversations.map((c) =>
            new Date(c.summary.lastModifiedTime).getTime(),
          ),
        );
        const bTime = Math.max(
          ...b.conversations.map((c) =>
            new Date(c.summary.lastModifiedTime).getTime(),
          ),
        );

        return bTime - aTime;
      });
  }, [visibleConversations]);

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
          <span>{t.conversationsHeader}</span>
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
        ) : visibleConversations.length === 0 ? (
          <div className="sidebar-empty">
            {filterMode === "archived"
              ? t.noArchivedConversations
              : t.noActiveConversations}
          </div>
        ) : (
          groups.map((group) => {
            const totalCount = group.conversations.length;
            const isGroupCollapsed = collapsed[group.name] ?? false;
            const isExpanded = expanded[group.name] ?? false;
            const visibleItems = isExpanded
              ? group.conversations
              : group.conversations.slice(0, PREVIEW_COUNT);
            const hiddenCount = totalCount - PREVIEW_COUNT;

            return (
              <div key={group.name} className="workspace-group">
                <button
                  className="workspace-group-header"
                  onClick={() => toggleGroup(group.name)}
                >
                  <span
                    className={`workspace-group-chevron ${isGroupCollapsed ? "collapsed" : ""}`}
                  >
                    ▾
                  </span>
                  <span className="workspace-group-name">
                    {group.name === NO_WORKSPACE_KEY ? t.noWorkspace : group.name}
                  </span>
                  <span className="workspace-group-count">{totalCount}</span>
                </button>

                {!isGroupCollapsed && (
                  <div className="workspace-group-items">
                    {visibleItems.map(renderItem)}

                    {hiddenCount > 0 && (
                      <button
                        className="see-all-btn"
                        onClick={() => toggleExpanded(group.name)}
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
