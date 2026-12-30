import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import {
  Routes,
  Route,
  useParams,
  useNavigate,
  Navigate,
  useLocation,
} from "react-router-dom";
import { Sidebar } from "./components/Sidebar";
import { ChatHeader } from "./components/ChatHeader";
import { ChatPanel } from "./components/ChatPanel";
import { ChatInput } from "./components/ChatInput";
import { SettingsPanel } from "./components/SettingsPanel";
import { AutomationsPanel } from "./components/AutomationsPanel";
import {
  WorkspaceSelector,
  type SelectableTarget,
} from "./components/WorkspaceSelector";
import { IconFolder } from "./components/Icons";
import { useConversations } from "./hooks/useConversations";
import { usePolling } from "./hooks/usePolling";
import { useWorkspaces, slugFromUri } from "./hooks/useWorkspaces";
import { useDraftText } from "./hooks/useDraftText";
import { useChatActions } from "./hooks/useChatActions";
import { useClientSettings } from "./hooks/useClientSettings";
import { api } from "./api/client";
import { useI18n } from "./i18n";
import { isUnconfirmedOptimisticMessage } from "./utils/optimisticMessages";
import {
  getCustomTitleIds,
  resolveConversationTitle,
} from "./utils/conversationTitle";
import type { DetectedConversationModel } from "./utils/conversationModel";
import type {
  AskQuestionEntry,
  BatchDeleteResult,
  HealthResponse,
  MediaAttachment,
  ModelCatalog,
  PermissionPreset,
} from "./types";
import type { PlannerType } from "./components/ChatInput";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<RootRedirect />} />
      <Route path="/:projectSlug/settings" element={<ChatView />} />
      <Route path="/:projectSlug/automations" element={<ChatView />} />
      <Route path="/:projectSlug" element={<ChatView />} />
      <Route path="/:projectSlug/:chatId" element={<ChatView />} />
    </Routes>
  );
}

// ── Root redirect: go to the first workspace's new-chat page ──

function RootRedirect() {
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    api
      .getWorkspaces()
      .then((data) => {
        const first = data.workspaceInfos?.[0];
        if (first) {
          setTarget(`/${slugFromUri(first.workspaceUri)}`);
        } else {
          setTarget("/unknown");
        }
      })
      .catch(() => {
        // If the API fails, stay put — ChatView will handle empty state
        // We still need to bounce the user to ChatView, though.
        setTarget("/unknown");
      });
  }, []);

  if (target) return <Navigate to={target} replace />;
  return null; // Loading…
}

// ── Main Chat View ──

function ChatView() {
  const { locale, t } = useI18n();
  const [customTitleIds, setCustomTitleIds] = useState<Set<string>>(() =>
    getCustomTitleIds(),
  );
  const { projectSlug, chatId } = useParams<{
    projectSlug: string;
    chatId: string;
  }>();
  const navigate = useNavigate();
  const location = useLocation();
  const isSettingsPage = location.pathname.endsWith("/settings");
  const isAutomationsPage = location.pathname.endsWith("/automations");
  const activeId = chatId ?? null;
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 480);
  const isMobile = () => window.innerWidth <= 480;
  const {
    conversations,
    projects,
    defaultPermissionPreset: desktopDefaultPermissionPreset,
    loading,
    refresh,
    optimisticRemove,
    optimisticPatch,
    clearOptimisticPatch,
  } = useConversations(15_000);
  const { data: health, refresh: refreshHealth } = usePolling<HealthResponse>(
    api.health,
    30_000,
  );

  // ── Hooks ──
  const { currentWorkspaceUri } = useWorkspaces(conversations, projectSlug);
  const { draftText, handleDraftChange } = useDraftText(activeId);
  const { settings, updateSettings } = useClientSettings();

  // Resolve the selected project target for new conversations.
  // URL query `?projectId=<id>` takes priority (set when clicking "+" on a
  // project group header or switching in WorkspaceSelector).
  const queryProjectId = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return params.get("projectId");
  }, [location.search]);

  const activeConv = conversations.find((c) => c.id === activeId);

  const selectedProject = useMemo(() => {
    if (queryProjectId === "none" || projectSlug === "standalone") {
      return null;
    }
    if (queryProjectId) {
      return projects.find((p) => p.id === queryProjectId) ?? null;
    }
    if (projectSlug) {
      const lowerSlug = projectSlug.toLowerCase();
      return (
        projects.find(
          (p) =>
            p.id === projectSlug ||
            p.name.toLowerCase() === lowerSlug ||
            p.folderUris.some(
              (uri) => slugFromUri(uri).toLowerCase() === lowerSlug,
            ),
        ) ?? null
      );
    }
    return null;
  }, [queryProjectId, projectSlug, projects]);

  const currentProjectId: string | null = selectedProject?.id ?? null;
  const effectiveWorkspaceUri =
    selectedProject?.folderUris[0] ??
    (currentProjectId === null ? undefined : currentWorkspaceUri);

  const selectableTargets = useMemo<SelectableTarget[]>(() => {
    const items: SelectableTarget[] = projects.map((p) => ({
      key: p.id,
      label: p.name,
      projectId: p.id,
      folderUri: p.folderUris[0],
    }));
    items.push({
      key: "none",
      label: t.noWorkspace,
      projectId: null,
    });
    return items;
  }, [projects, t.noWorkspace]);

  const [modelCatalog, setModelCatalog] = useState<ModelCatalog | null>(null);

  const previousTargetApp = useRef(settings.targetApp);
  useEffect(() => {
    if (previousTargetApp.current === settings.targetApp) return;
    previousTargetApp.current = settings.targetApp;
    setModelCatalog(null);
    refresh();
    refreshHealth();
  }, [refresh, refreshHealth, settings.targetApp]);

  const isRunning = activeConv?.summary.status === "CASCADE_RUN_STATUS_RUNNING";
  const connected = !!health && health.languageServers.length > 0;

  const {
    optimisticMessages,
    setOptimisticMessages,
    confirmOptimisticMessages,
    stepsRefreshKey,
    hardRefreshKey,
    handleSend: doSend,
    handleStop,

    handleRevert: rawHandleRevert,
    handleDelete,
    handleRename: rawHandleRename,
    handleTogglePin,
    handleToggleArchive,
    handlePermissionPresetChange,
    chatUrl,
    triggerSoftRefresh,
  } = useChatActions({
    activeId,
    currentWorkspaceUri: effectiveWorkspaceUri,
    currentProjectId,
    projectSlug: selectedProject?.folderUris[0]
      ? slugFromUri(selectedProject.folderUris[0])
      : selectedProject
        ? encodeURIComponent(selectedProject.name)
        : currentProjectId === null
          ? "standalone"
          : projectSlug,
    refresh,
    conversations,
    optimisticRemove,
    optimisticPatch,
    clearOptimisticPatch,
  });

  const handleRename = useCallback(
    async (id: string, title: string) => {
      setCustomTitleIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      await rawHandleRename(id, title);
    },
    [rawHandleRename],
  );

  // Wire handleRevert to also update draft text
  const handleRevert = useCallback(
    async (stepIndex: number, draftContent?: string, revertFiles = false) => {
      await rawHandleRevert(stepIndex, draftContent, revertFiles);
      if (draftContent) {
        handleDraftChange(draftContent);
      }
    },
    [rawHandleRevert, handleDraftChange],
  );

  // ── Send: always grant file access ──
  const handleSend = useCallback(
    async (
      text: string,
      model: string | null,
      media?: MediaAttachment[],
      plannerType?: PlannerType,
    ) => {
      doSend(text, model, media, plannerType, true);
    },
    [doSend],
  );

  // ── Per-file permission response ──
  const handleFilePermission = useCallback(
    async (
      trajectoryId: string,
      stepIndex: number,
      allow: boolean,
      scope: number,
      absolutePathUri: string,
    ) => {
      if (!activeId) return;
      try {
        await api.filePermission(
          activeId,
          trajectoryId,
          stepIndex,
          allow,
          scope,
          absolutePathUri,
        );
        // WS activate signal (emitted by proxy) handles real-time push.
        // Soft refresh as insurance — non-destructive merge, no screen blank.
        triggerSoftRefresh();
        refresh();
      } catch (err) {
        console.error("Failed to respond to file permission:", err);
      }
    },
    [activeId, refresh, triggerSoftRefresh],
  );

  // ── Command action (approve/reject proposed command) ──
  const handleCommandAction = useCallback(
    async (
      trajectoryId: string,
      stepIndex: number,
      approved: boolean,
    ) => {
      if (!activeId) return;
      try {
        await api.commandAction(
          activeId,
          trajectoryId,
          stepIndex,
          approved,
        );
        triggerSoftRefresh();
        refresh();
      } catch (err) {
        console.error("Failed to respond to command action:", err);
        throw err; // Propagate so CommandCard can restore buttons
      }
    },
    [activeId, refresh, triggerSoftRefresh],
  );

  // ── Ask question response (Antigravity choice prompts) ──
  const handleAskQuestion = useCallback(
    async (
      trajectoryId: string,
      stepIndex: number,
      responses: AskQuestionEntry[],
      cancelled = false,
    ) => {
      if (!activeId) return;
      try {
        await api.askQuestion(
          activeId,
          trajectoryId,
          stepIndex,
          responses,
          cancelled,
        );
        triggerSoftRefresh();
        refresh();
      } catch (err) {
        console.error("Failed to respond to question:", err);
        throw err;
      }
    },
    [activeId, refresh, triggerSoftRefresh],
  );

  // ── Navigate helpers ──
  const navigateToNewInProject = useCallback(
    (projectId: string | null, folderUri?: string) => {
      if (projectId === null) {
        navigate("/standalone?projectId=none");
      } else {
        const proj = projects.find((p) => p.id === projectId);
        const uri = folderUri ?? proj?.folderUris[0];
        const slug = uri
          ? slugFromUri(uri)
          : encodeURIComponent(proj?.name ?? projectId);
        navigate(`/${slug}?projectId=${encodeURIComponent(projectId)}`);
      }
      setOptimisticMessages([]);
      if (isMobile()) setSidebarOpen(false);
    },
    [navigate, projects, setOptimisticMessages],
  );

  const handleNew = useCallback(() => {
    navigateToNewInProject(currentProjectId, selectedProject?.folderUris[0]);
  }, [navigateToNewInProject, currentProjectId, selectedProject]);

  const handleCreateProject = useCallback(
    async (payload: { name?: string; folderPath?: string }) => {
      const created = await api.createProject(payload);
      await refresh();
      const uri = created.folderUris?.[0];
      const slug = uri
        ? slugFromUri(uri)
        : encodeURIComponent(created.name || created.id);
      navigate(`/${slug}?projectId=${encodeURIComponent(created.id)}`);
      setOptimisticMessages([]);
      if (isMobile()) setSidebarOpen(false);
    },
    [navigate, refresh, setOptimisticMessages],
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      await api.deleteProject(projectId);
      const activeConvProjectId =
        activeConv?.summary.projectId ??
        activeConv?.summary.trajectoryMetadata?.projectId;
      const shouldNavigateAway =
        activeConvProjectId === projectId || currentProjectId === projectId;
      if (shouldNavigateAway) {
        const remaining = projects.filter((p) => p.id !== projectId);
        const nextProject = remaining[0];
        if (nextProject) {
          const uri = nextProject.folderUris[0];
          const slug = uri
            ? slugFromUri(uri)
            : encodeURIComponent(nextProject.name);
          navigate(`/${slug}?projectId=${encodeURIComponent(nextProject.id)}`);
        } else {
          navigate("/standalone?projectId=none");
        }
        setOptimisticMessages([]);
      }
      await refresh();
    },
    [
      activeConv,
      currentProjectId,
      projects,
      navigate,
      refresh,
      setOptimisticMessages,
    ],
  );

  const handleBatchDelete = useCallback(
    async (payload: {
      projectIds: string[];
      conversationIds: string[];
    }): Promise<BatchDeleteResult> => {
      const result = await api.batchDelete(payload);
      const deletedConvSet = new Set(result.deletedConversationIds);
      const deletedProjSet = new Set(result.deletedProjectIds);
      const activeConvProjectId =
        activeConv?.summary.projectId ??
        activeConv?.summary.trajectoryMetadata?.projectId;
      const shouldNavigateAway =
        (activeId !== null && deletedConvSet.has(activeId)) ||
        (!!activeConvProjectId && deletedProjSet.has(activeConvProjectId)) ||
        (currentProjectId !== null && deletedProjSet.has(currentProjectId));
      if (shouldNavigateAway) {
        const remaining = projects.filter((p) => !deletedProjSet.has(p.id));
        const nextProject = remaining[0];
        if (nextProject) {
          const uri = nextProject.folderUris[0];
          const slug = uri
            ? slugFromUri(uri)
            : encodeURIComponent(nextProject.name);
          navigate(`/${slug}?projectId=${encodeURIComponent(nextProject.id)}`);
        } else {
          navigate("/standalone?projectId=none");
        }
        setOptimisticMessages([]);
      }
      await refresh();
      return result;
    },
    [
      activeId,
      activeConv,
      currentProjectId,
      projects,
      navigate,
      refresh,
      setOptimisticMessages,
    ],
  );

  const [newChatPermissionPreset, setNewChatPermissionPreset] =
    useState<PermissionPreset | null>(null);

  const activeConvProjectId =
    activeConv?.summary.projectId ??
    activeConv?.summary.trajectoryMetadata?.projectId;
  const activeConvProject = activeConvProjectId
    ? projects.find((p) => p.id === activeConvProjectId)
    : undefined;

  const activePermissionPreset: PermissionPreset = activeId
    ? (activeConv?.summary.annotations?.permissionPreset ??
        activeConvProject?.permissionPreset ??
        desktopDefaultPermissionPreset ??
        settings.defaultPermissionPreset ??
        "AGENT_PERMISSION_PRESET_REQUEST_REVIEW")
    : (newChatPermissionPreset ??
        selectedProject?.permissionPreset ??
        desktopDefaultPermissionPreset ??
        settings.defaultPermissionPreset ??
        "AGENT_PERMISSION_PRESET_REQUEST_REVIEW");

  const handleSelectPermissionPreset = useCallback(
    (preset: PermissionPreset) => {
      if (activeId) {
        void handlePermissionPresetChange(activeId, preset);
      } else {
        setNewChatPermissionPreset(preset);
        updateSettings({ defaultPermissionPreset: preset });
      }
    },
    [activeId, handlePermissionPresetChange, updateSettings],
  );

  const [detectedModels, setDetectedModels] = useState<
    Record<string, DetectedConversationModel>
  >({});
  const [conversationModelOverrides, setConversationModelOverrides] = useState<
    Record<string, { model: string; atStepKey: string | null }>
  >({});

  const handleDetectedModel = useCallback(
    (id: string, detected: DetectedConversationModel) => {
      setDetectedModels((prev) => {
        const existing = prev[id];
        if (
          existing &&
          existing.model === detected.model &&
          existing.stepKey === detected.stepKey
        ) {
          return prev;
        }
        return { ...prev, [id]: detected };
      });
      setConversationModelOverrides((prev) => {
        const override = prev[id];
        if (!override || override.atStepKey === detected.stepKey) {
          return prev;
        }
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
    [],
  );

  const activeDetectedModel = activeId ? detectedModels[activeId] : undefined;
  const activeModelOverride = activeId
    ? conversationModelOverrides[activeId]
    : undefined;
  const activeModel: string | null = activeId
    ? activeModelOverride &&
      activeModelOverride.atStepKey === (activeDetectedModel?.stepKey ?? null)
      ? activeModelOverride.model
      : (activeDetectedModel?.model ?? settings.defaultModel)
    : settings.defaultModel;

  const handleSelectModel = useCallback(
    (model: string) => {
      if (activeId) {
        setConversationModelOverrides((prev) => ({
          ...prev,
          [activeId]: {
            model,
            atStepKey: detectedModels[activeId]?.stepKey ?? null,
          },
        }));
      } else {
        updateSettings({ defaultModel: model });
      }
    },
    [activeId, detectedModels, updateSettings],
  );

  const headerProjectName = activeId
    ? activeConv?.summary.projectName ??
      (activeConv?.summary.projectId
        ? projects.find((p) => p.id === activeConv.summary.projectId)?.name
        : undefined) ??
      t.noWorkspace
    : selectedProject?.name ?? t.noWorkspace;

  // Header info
  const headerTitle = isAutomationsPage
    ? t.automationsTitle
    : isSettingsPage
      ? t.settingsTitle
      : activeId
        ? activeConv
          ? resolveConversationTitle(
              activeConv.summary,
              locale,
              customTitleIds.has(activeConv.id),
            )
          : t.session
        : t.newChat;

  // ── Mobile Swipe Gestures ──
  const touchStartX = useRef(0);
  const touchStartY = useRef(0);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  }, []);

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      if (!isMobile()) return;
      const touchEndX = e.changedTouches[0].clientX;
      const touchEndY = e.changedTouches[0].clientY;

      const dx = touchEndX - touchStartX.current;
      const dy = touchEndY - touchStartY.current;

      // Must be primarily horizontal
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 40) {
        if (dx > 0 && touchStartX.current < 30) {
          // Swipe right from the far left edge → open
          setSidebarOpen(true);
        } else if (dx < 0 && sidebarOpen) {
          // Swipe left anywhere → close
          setSidebarOpen(false);
        }
      }
    },
    [sidebarOpen],
  );

  return (
    <div
      className="app-layout"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <Sidebar
        conversations={conversations}
        projects={projects}
        activeId={activeId}
        onSelect={(id) => {
          setOptimisticMessages([]);
          navigate(chatUrl(id));
          refresh();
          if (isMobile()) setSidebarOpen(false);
        }}
        onNew={handleNew}
        onNewInProject={navigateToNewInProject}
        onCreateProject={handleCreateProject}
        onDelete={handleDelete}
        onDeleteProject={handleDeleteProject}
        onBatchDelete={handleBatchDelete}
        onRename={handleRename}
        onTogglePin={handleTogglePin}
        onToggleArchive={handleToggleArchive}
        onAutomations={() => {
          navigate(`/${projectSlug ?? "unknown"}/automations`);
          if (isMobile()) setSidebarOpen(false);
        }}
        isAutomationsActive={isAutomationsPage}
        onSettings={() => {
          navigate(`/${projectSlug ?? "unknown"}/settings`);
          if (isMobile()) setSidebarOpen(false);
        }}
        isSettingsActive={isSettingsPage}
        loading={loading}
        connected={connected}
        isOpen={sidebarOpen}
        onToggle={() => setSidebarOpen((v) => !v)}
      />
      {/* Mobile backdrop: tap to close sidebar */}
      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <div className="main-panel">
        <ChatHeader
          title={headerTitle}
          projectName={headerProjectName}
          targetApp={settings.targetApp}
          onTargetAppChange={(app) => updateSettings({ targetApp: app })}
          onMenuToggle={() => setSidebarOpen(true)}
        />
        {isAutomationsPage ? (
          <AutomationsPanel
            onBack={() => navigate(`/${projectSlug ?? "unknown"}`)}
            targetApp={settings.targetApp}
          />
        ) : isSettingsPage ? (
          <SettingsPanel
            settings={settings}
            onUpdate={updateSettings}
            onBack={() => navigate(`/${projectSlug ?? "unknown"}`)}
          />
        ) : activeId ? (
          <ChatPanel
            key={`${activeId}:${settings.targetApp}`}
            cascadeId={activeId}
            targetApp={settings.targetApp}
            onRevert={handleRevert}
            onFilePermission={handleFilePermission}
            onCommandAction={handleCommandAction}
            onAskQuestion={handleAskQuestion}
            onConfirmOptimistic={confirmOptimisticMessages}
            optimisticMessages={optimisticMessages}
            refreshKey={stepsRefreshKey}
            hardRefreshKey={hardRefreshKey}
            totalStepCount={activeConv?.summary.stepCount}
            isConversationRunning={isRunning}
            browserNotificationsEnabled={settings.browserNotificationsEnabled}
            autoTranslatePlan={settings.autoTranslatePlan !== false}
            conversationTitle={headerTitle}
            onSidebarRefresh={refresh}
            onDetectedModel={handleDetectedModel}
            modelCatalog={modelCatalog}
            conversationPlanExecute={activeConv?.summary.annotations?.planExecute}
            lastUserInputStepIndex={activeConv?.summary.lastUserInputStepIndex}
          />
        ) : (
          <div
            className="chat-area"
            onTouchMove={() => {
              const el = document.activeElement;
              if (
                el instanceof HTMLTextAreaElement ||
                el instanceof HTMLInputElement
              ) {
                el.blur();
              }
            }}
          >
            <div className="chat-area-inner">
              {optimisticMessages.map((msg, i) => (
                <div
                  key={msg.optimisticId ?? i}
                  className={`message ${msg.role}${isUnconfirmedOptimisticMessage(msg) ? " unconfirmed" : ""}`}
                >
                  <div className="chat-block message-body">
                    <p>{msg.content}</p>
                  </div>
                </div>
              ))}
              {optimisticMessages.some(isUnconfirmedOptimisticMessage) && (
                <div className="message assistant">
                  <div className="chat-block message-body">
                    <div className="typing-indicator">
                      <span />
                      <span />
                      <span />
                    </div>
                  </div>
                </div>
              )}
            </div>
            {optimisticMessages.length === 0 && (
              <div className="chat-empty">
                <div className="chat-empty-icon">
                  <svg
                    width="48"
                    height="48"
                    viewBox="0 0 24 24"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <defs>
                      <linearGradient
                        id="chatGrad"
                        x1="0%"
                        y1="0%"
                        x2="100%"
                        y2="100%"
                      >
                        <stop offset="0%" stopColor="var(--accent)" />
                        <stop offset="50%" stopColor="#a78bfa" />
                        <stop offset="100%" stopColor="#f472b6" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M12 2C6.48 2 2 5.92 2 10.67c0 2.72 1.47 5.15 3.78 6.73L4.5 21.5l4.33-2.17c1.02.28 2.09.43 3.17.43 5.52 0 10-3.92 10-8.76S17.52 2 12 2z"
                      fill="url(#chatGrad)"
                      opacity="0.25"
                    />
                    <path
                      d="M12 2C6.48 2 2 5.92 2 10.67c0 2.72 1.47 5.15 3.78 6.73L4.5 21.5l4.33-2.17c1.02.28 2.09.43 3.17.43 5.52 0 10-3.92 10-8.76S17.52 2 12 2z"
                      stroke="url(#chatGrad)"
                      strokeWidth="1.5"
                      fill="none"
                    />
                  </svg>
                </div>
                <div className="chat-empty-text">{t.startConversation}</div>
                {selectableTargets.length > 0 ? (
                  <WorkspaceSelector
                    targets={selectableTargets}
                    selectedKey={currentProjectId ?? "none"}
                    onSelect={(target) => {
                      navigateToNewInProject(target.projectId, target.folderUri);
                    }}
                  />
                ) : (
                  <div className="chat-empty-project">
                    <IconFolder size={13} /> {headerProjectName}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {!isSettingsPage && !isAutomationsPage && (
          <ChatInput
            onSend={handleSend}
            onStop={handleStop}
            isRunning={isRunning}
            disabled={!connected}
            draft={draftText}
            onDraftChange={handleDraftChange}
            defaultModel={activeModel}
            onModelChange={handleSelectModel}
            onModelsLoaded={setModelCatalog}
            defaultPlannerType={settings.defaultPlannerType}
            permissionPreset={activePermissionPreset}
            onPermissionPresetChange={handleSelectPermissionPreset}
            workspaceUri={
              activeConv?.summary.workspaces?.[0]?.workspaceFolderAbsoluteUri ??
              effectiveWorkspaceUri
            }
            cascadeId={activeId}
            targetApp={settings.targetApp}
            tokenRefreshKey={stepsRefreshKey}
          />
        )}
      </div>
    </div>
  );
}
