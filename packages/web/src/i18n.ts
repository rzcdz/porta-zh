import { useSyncExternalStore } from "react";

export type Locale = "zh-CN" | "en";

const isTestEnv = Boolean(
  (import.meta as { env?: Record<string, unknown> }).env?.VITEST ||
    import.meta.env.MODE === "test",
);

export const DEFAULT_LOCALE: Locale = isTestEnv ? "en" : "zh-CN";

const STORAGE_KEY = "porta:settings";

const enMessages = {
    // App & Header
    newChat: "New Chat",
    session: "Session",
    startConversation: "Start a conversation",
    others: "Others",
    openMenu: "Open menu",
    targetEngine: "Target Engine",
    targetEngineTitle: "Switch Target AI Engine (Antigravity 2 vs Antigravity IDE)",
    allEngines: "🌐 All Engines",
    project: "Project",
    selectWorkspace: "Select workspace",

    // Sidebar
    delete: "Delete",
    search: "Search",
    automations: "Automations",
    settings: "Settings",
    moreOptions: "More options",
    expandSidebar: "Expand sidebar",
    collapseSidebar: "Collapse sidebar",
    connected: "Connected",
    disconnected: "Disconnected",
    noWorkspace: "No Project",
    groupByHeader: "Group by",
    groupByProject: "Project",
    groupByStatus: "Status",
    groupByNone: "None",
    statusGroupRunning: "Running",
    statusGroupIdle: "Idle",
    newChatInGroup: (name: string) => `New chat in ${name}`,
    showLess: "Show less",
    showAll: (count: number) => `Show all (${count})`,
    stepsCount: (count: number) => `${count} steps`,
    justNow: "just now",
    minutesAgo: (mins: number) => `${mins}m ago`,
    hoursAgo: (hours: number) => `${hours}h ago`,
    daysAgo: (days: number) => `${days}d ago`,
    searchPlaceholder: "Search conversations...",
    searchPrompt: "Type to search across all conversations",
    searchNoResults: (query: string) => `No results for "${query}"`,
    searchMatchCount: (count: number) =>
      `${count} match${count !== 1 ? "es" : ""}`,
    conversationsHeader: "Conversations",
    projectsHeader: "Projects",
    filterConversations: "Filter conversations",
    filterActive: "Active",
    filterAll: "Show archived",
    filterArchivedOnly: "Archived only",
    pin: "Pin",
    unpin: "Unpin",
    rename: "Rename",
    archive: "Archive",
    restore: "Restore",
    archivedBadge: "Archived",
    noArchivedConversations: "No archived conversations",
    noActiveConversations: "No active conversations",
    renamePlaceholder: "Enter title...",
    deleteConfirmTitle: "Delete conversation?",
    deleteConfirmBody:
      "This will permanently delete the conversation and all its messages. This action cannot be undone.",
    deleteConfirmAction: "Delete",
    deleteProject: "Delete project",
    deleteProjectInGroup: (name: string) => `Delete project ${name}`,
    deleteProjectConfirmTitle: "Delete project?",
    deleteProjectConfirmBody:
      "This will remove the project just like on desktop. Local files and folders on disk will not be deleted.",
    deleteProjectConversationsHint: (active: number, archived: number) => {
      const parts: string[] = [];
      if (active > 0) {
        parts.push(
          `${active} active conversation${active !== 1 ? "s" : ""}`,
        );
      }
      if (archived > 0) {
        parts.push(
          `${archived} archived conversation${archived !== 1 ? "s" : ""}`,
        );
      }
      return parts.length > 0
        ? `This project contains ${parts.join(" and ")}.`
        : "";
    },
    deleting: "Deleting...",
    deleteProjectFailed: "Failed to delete project",
    createProject: "New project",
    createProjectTitle: "New project",
    createProjectNameLabel: "Project name",
    createProjectNamePlaceholder: "e.g. My App (auto-filled from folder if empty)",
    createProjectFolderLabel: "Folder path (optional)",
    createProjectFolderPlaceholder: "e.g. D:\\Projects\\my-app",
    createProjectBrowse: "Browse",
    createProjectHideBrowse: "Hide",
    createProjectUseCurrentFolder: "Use this folder",
    createProjectParentDir: "Up one level",
    createProjectRoots: "Quick locations",
    createProjectEmptyDir: "No subfolders",
    createProjectAction: "Create",
    creatingProject: "Creating...",
    createProjectFailed: "Failed to create project",
    createProjectRequired: "Enter a project name or select a folder",
    batchSelectMode: "Batch select",
    batchSelectAll: "Select all",
    batchClearSelection: "Clear",
    batchSelectPrompt: "Select projects or conversations",
    batchSelectedSummary: (projects: number, conversations: number) => {
      const parts: string[] = [];
      if (projects > 0) {
        parts.push(`${projects} project${projects !== 1 ? "s" : ""}`);
      }
      if (conversations > 0) {
        parts.push(
          `${conversations} conversation${conversations !== 1 ? "s" : ""}`,
        );
      }
      return `${parts.join(", ")} selected`;
    },
    batchDeleteAction: (count: number) => `Delete selected (${count})`,
    batchDeleteConfirmTitle: "Delete selected items?",
    batchDeleteConfirmBody: (projects: number, conversations: number): string => {
      if (projects > 0 && conversations > 0) {
        return "Selected conversations will be permanently deleted, and selected projects will be removed just like on desktop. Local files on disk will not be deleted.";
      }
      if (projects > 0) {
        return "Selected projects will be removed just like on desktop. Local files and folders on disk will not be deleted.";
      }
      return "Selected conversations and all their messages will be permanently deleted. This action cannot be undone.";
    },
    batchDeleteMoreItems: (count: number) => `+${count} more`,
    batchDeletePartialError: (count: number) =>
      `${count} item${count !== 1 ? "s" : ""} failed to delete.`,
    selectProject: (name: string) => `Select project ${name}`,
    selectConversation: (title: string) => `Select conversation ${title}`,

    // ChatInput & ModelSelector
    plannerFastLabel: "Fast",
    plannerFastDesc: "Direct, single-step responses",
    plannerPlanLabel: "Plan",
    plannerPlanDesc: "Multi-step structured approach",
    selectPlannerMode: "Select planner mode",
    permissionPresetHeader: "This conversation",
    selectPermissionPreset: "Select execution permission mode",
    permRequestReviewLabel: "Request Review",
    permRequestReviewDesc: "Run commands in sandbox; ask before sensitive operations.",
    permAutoLabel: "Auto",
    permAutoDesc: "Automatically decide whether to execute commands.",
    permTurboLabel: "Turbo",
    permTurboDesc: "Run all commands without restriction.",
    sendMessagePlaceholder: "Send a message...",
    attachImage: "Attach image",
    previewImage: "Preview image",
    closePreview: "Close preview",
    removeAttachment: "Remove image",
    stopGeneration: "Stop generation",
    sendEnter: "Send (Enter)",
    processingImages: "Processing images...",
    unsupportedFileType: (type: string) =>
      `Unsupported file type: ${type || "unknown"}`,
    failedProcessAttachments: "Failed to process attachments",
    modelFallback: "Model",
    selectModel: "Select model",
    retryLoadingModels: "⟳ Retry loading models",
    suggestionsLoading: "Loading...",
    suggestionsEmpty: "No matching options",
    suggestionCatCommand: "Command",
    suggestionCatWorkflow: "Workflow",
    suggestionCatSkill: "Skill",
    suggestionCatFile: "File",
    suggestionCatFolder: "Folder",
    suggestionCatRule: "Rule",
    suggestionCatMcp: "MCP",
    suggestionCatConversation: "Chat",

    // SettingsPanel
    backToChat: "Back to chat",
    settingsTitle: "Settings",
    saved: "Saved",
    languageSection: "Language",
    languageLabel: "Interface Language",
    languageDesc: "Choose the display language for the Porta web interface.",
    languageZh: "简体中文",
    languageEn: "English",
    appearanceSection: "Appearance",
    themeLabel: "Theme",
    themeDesc: "Switch between dark, light, or system appearance.",
    themeDark: "Dark",
    themeLight: "Light",
    themeSystem: "System",
    autoTranslatePlanLabel: "Translate Implementation Plans",
    autoTranslatePlanDesc:
      "Translate emitted English plans/thinking to Chinese in real time (does not change AI thinking language).",
    planShowOriginal: "Original",
    planShowTranslated: "Translate",
    planTranslating: "Translating...",
    planTranslateOn: "On",
    planTranslateOff: "Off",
    targetAiEngineSection: "Target AI Engine",
    languageServerTargetLabel: "Language Server Target",
    languageServerTargetDesc:
      "Choose whether to connect to Antigravity 2, Antigravity IDE, or both.",
    modelSection: "Model",
    defaultModelLabel: "Default Model",
    defaultModelDesc:
      "The model used when you haven't explicitly selected one per-message. Changes apply to new messages only.",
    serverDefault: "Server default",
    failedLoadModels: "⚠ Failed to load models",
    visionTag: " [Vision]",
    recommendedTag: " (Recommended)",
    plannerSection: "Planner",
    defaultModeLabel: "Default Mode",
    defaultModeDesc:
      "Fast gives direct single-step responses. Plan uses a multi-step structured approach for complex tasks.",
    permissionPresetSection: "Execution Permissions",
    defaultPermissionPresetLabel: "Default Permission Mode",
    defaultPermissionPresetDesc:
      "Applied to new conversations. Individual conversations can override this from the input bar.",
    notificationsSection: "Notifications",
    browserNotificationsLabel: "Browser Notifications",
    browserNotificationsDesc: "Run completion and approval requests.",
    notificationUnsupported: "Unsupported",
    notificationBlocked: "Blocked",
    notificationOn: "On",
    notificationOff: "Off",
    resetSettings: "Reset all settings to defaults",
    quotaSection: "Quota",
    quotaRefresh: "Refresh",
    quotaRefreshing: "Refreshing...",
    quotaPlan: "Plan",
    quotaCredits: "AI Credits",
    quotaRemaining: "Remaining",
    quotaLoading: "Loading quota...",
    quotaLoadError: "Failed to load quota",
    quotaEmpty: "No quota data available",

    // Token statistics
    tokenContextLabel: "Context",
    tokenSessionTotal: "Total",
    tokenCompactions: (n: number) => `Compact×${n}`,
    tokenDetailsTitle: "Token Telemetry",
    tokenContextWindow: "Context Window",
    tokenLatestRequest: "Latest Request",
    tokenSessionTotals: "Session Totals",
    tokenUncached: "Uncached Input",
    tokenCacheRead: "Cache Read",
    tokenCacheWrite: "Cache Write",
    tokenOutput: "Output",
    tokenThinking: "Thinking",
    tokenReply: "Reply",
    tokenRequests: (n: number) => `${n} req${n !== 1 ? "s" : ""}`,
    tokenSpeed: "Speed",
    tokenLatency: "TTFT / Duration",
    tokenCacheHit: "Cache Hit",
    tokenCacheShort: "Cache",
    tokenNoData: "No token data recorded yet",
    tokenUsageSection: "Token Usage",
    tokenUsageLoading: "Loading token usage...",
    tokenUsageLoadError: "Failed to load token usage",
    tokenUsageEmpty: "No token usage recorded yet",
    tokenPeriodToday: "Today",
    tokenPeriodWeek: "This Week",
    tokenPeriodMonth: "This Month",
    tokenPeriodAllTime: "All Time",
    tokenByModel: "Usage by Model",
    tokenDailyTrend: "Last 14 Days",
    tokenUsageNote:
      "Totals are read directly from local Antigravity conversation DBs and include cache reads.",

    // ChatPanel
    liveImplementationPlan: "Live implementation plan",
    implementationPlan: "Implementation plan",
    liveBadge: "Live",
    hide: "Hide",
    view: "View",
    copyImplementationPlan: "Copy implementation plan",
    copy: "Copy",
    copied: "Copied",
    revert: "Revert",
    cancel: "Cancel",
    revertConfirmTitle: "Revert to this point?",
    revertConfirmBody: "This will undo all messages and steps after this point.",
    revertConfirmRestoreHint:
      "The message text will be restored to the input box for editing.",
    revertFileChangesLabel: "Revert file changes",
    revertConfirmAction: "Revert",
    imageNotFound: "⚠ Image not found",
    noMessagesYet: "No messages yet",
    scrollToBottom: "Scroll to bottom",

    // StepCards
    allowWritePath: "Allow write access to this path: ",
    allowReadPath: "Allow read access to this path: ",
    fileAccessRequested: "File access requested: ",
    directorySuffix: " (directory)",
    deny: "Deny",
    allow: "Allow",
    allowOnce: "Allow Once",
    allowThisConversation: "Allow This Conversation",
    allowWebAccess: "Allow web access to: ",
    allowToolAccess: "Allow tool access: ",
    permissionRequested: "Permission requested",
    permissionSendError: "Could not send the response. Please try again.",
    inputRequested: "Input requested",
    customAnswer: "Custom answer",
    skip: "Skip",
    submit: "Submit",
    toggleOutput: "Toggle output",
    waitingForApproval: "Waiting for approval",
    reject: "Reject",
    approve: "Approve",
    codeChange: "Code change",
    toggleDiff: "Toggle diff",
    toggleSubagentDetails: "Toggle subagent details",
    statusDone: "Done",
    statusInvalid: "Invalid",
    statusCanceled: "Canceled",
    statusFailed: "Failed",
    statusInterrupted: "Interrupted",
    statusGenerating: "Generating",
    statusQueued: "Queued",
    statusPending: "Pending",
    statusRunning: "Running",
    statusWaiting: "Waiting",

    // Automations
    automationsTitle: "Automations",
    scheduledRunsHeader: "Scheduled runs",
    automationNextRun: "Next run",
    automationModel: "Model",
    automationModelDefault: (label: string) => `${label} (default)`,
    automationModelUnspecified: "Unspecified",
    automationStatusRunning: "Active",
    automationStatusPaused: "Paused",
    automationStatusError: "Error",
    automationRunNow: "Run now",
    automationRunning: "Running...",
    automationTriggered: "Triggered",
    automationEnable: "Enable",
    automationDisable: "Disable",
    automationEnabling: "Enabling...",
    automationDisabling: "Disabling...",
    automationEnableBeforeRun: "Enable this task before running it",
    automationPluginManaged: "Managed by plugin",
    automationDeleteConfirmTitle: "Delete automation?",
    automationDeleteConfirmBody:
      "This will permanently remove this scheduled automation just like on desktop. This action cannot be undone.",
    automationLoading: "Loading automations...",
    automationLoadError: "Failed to load automations",
    automationRetry: "Retry",
    automationEmpty: "No scheduled automations yet",
    automationEmptyHint:
      "Scheduled tasks configured in Antigravity will appear here.",
    automationRunSuccess: (name: string) => `Triggered "${name}"`,
    automationActionFailed: "Action failed",
    scheduleCustom: "Custom schedule",
    scheduleHourly: "Hourly",
    scheduleHourlyAt: (mm: string) => `Hourly at :${mm}`,
    scheduleEveryMinutes: (n: number) => `Every ${n} min`,
    scheduleDailyAt: (hhmm: string) => `Daily at ${hhmm}`,
    scheduleWeekdaysAt: (hhmm: string) => `Weekdays at ${hhmm}`,
    scheduleWeeklyAt: (day: string, hhmm: string) => `Weekly on ${day} at ${hhmm}`,
    scheduleToday: "Today",
    scheduleTomorrow: "Tomorrow",
};

export type MessageCatalog = typeof enMessages;

const zhCnMessages: MessageCatalog = {
    // App & Header
    newChat: "新对话",
    session: "会话",
    startConversation: "开始新对话",
    others: "其他",
    openMenu: "打开菜单",
    targetEngine: "目标引擎",
    targetEngineTitle: "切换目标 AI 引擎（Antigravity 2 / Antigravity IDE）",
    allEngines: "🌐 全部引擎",
    project: "项目",
    selectWorkspace: "选择工作区",

    // Sidebar
    delete: "删除",
    search: "搜索",
    automations: "自动化",
    settings: "设置",
    moreOptions: "更多选项",
    expandSidebar: "展开侧边栏",
    collapseSidebar: "收起侧边栏",
    connected: "已连接",
    disconnected: "未连接",
    noWorkspace: "无工作组",
    groupByHeader: "分组方式",
    groupByProject: "按工作组",
    groupByStatus: "按状态",
    groupByNone: "不分组",
    statusGroupRunning: "运行中",
    statusGroupIdle: "空闲",
    newChatInGroup: (name: string) => `在 ${name} 中新建对话`,
    showLess: "收起",
    showAll: (count: number) => `显示全部 (${count})`,
    stepsCount: (count: number) => `${count} 步`,
    justNow: "刚刚",
    minutesAgo: (mins: number) => `${mins} 分钟前`,
    hoursAgo: (hours: number) => `${hours} 小时前`,
    daysAgo: (days: number) => `${days} 天前`,
    searchPlaceholder: "搜索历史对话...",
    searchPrompt: "输入关键词搜索全部对话",
    searchNoResults: (query: string) => `未找到与“${query}”相关的结果`,
    searchMatchCount: (count: number) => `${count} 处匹配`,
    conversationsHeader: "对话",
    projectsHeader: "项目",
    filterConversations: "筛选会话",
    filterActive: "活跃会话",
    filterAll: "显示已归档",
    filterArchivedOnly: "仅已归档",
    pin: "置顶",
    unpin: "取消置顶",
    rename: "重命名",
    archive: "归档",
    restore: "恢复",
    archivedBadge: "已归档",
    noArchivedConversations: "暂无已归档会话",
    noActiveConversations: "暂无活跃会话",
    renamePlaceholder: "输入会话标题...",
    deleteConfirmTitle: "删除此会话？",
    deleteConfirmBody: "删除后将永久移除该会话及其全部消息记录，且无法恢复。",
    deleteConfirmAction: "确认删除",
    deleteProject: "删除项目",
    deleteProjectInGroup: (name: string) => `删除项目 ${name}`,
    deleteProjectConfirmTitle: "删除此项目？",
    deleteProjectConfirmBody:
      "删除效果将与电脑端保持一致。本地磁盘上的文件夹和代码文件不会被删除。",
    deleteProjectConversationsHint: (active: number, archived: number) => {
      const parts: string[] = [];
      if (active > 0) parts.push(`${active} 个活跃对话`);
      if (archived > 0) parts.push(`${archived} 个已归档对话`);
      return parts.length > 0 ? `此项目包含${parts.join("和")}。` : "";
    },
    deleting: "删除中...",
    deleteProjectFailed: "删除项目失败",
    createProject: "新建项目",
    createProjectTitle: "新建项目",
    createProjectNameLabel: "项目名称",
    createProjectNamePlaceholder: "输入项目名称（选目录后可留空自动填充）",
    createProjectFolderLabel: "关联文件夹（可选）",
    createProjectFolderPlaceholder: "例如 D:\\Projects\\my-app",
    createProjectBrowse: "浏览目录",
    createProjectHideBrowse: "收起目录",
    createProjectUseCurrentFolder: "使用当前目录",
    createProjectParentDir: "返回上级",
    createProjectRoots: "常用位置",
    createProjectEmptyDir: "该目录下暂无子文件夹",
    createProjectAction: "创建项目",
    creatingProject: "创建中...",
    createProjectFailed: "创建项目失败",
    createProjectRequired: "请输入项目名称或选择文件夹",
    batchSelectMode: "批量选择",
    batchSelectAll: "全选",
    batchClearSelection: "取消全选",
    batchSelectPrompt: "选择要删除的项目或会话",
    batchSelectedSummary: (projects: number, conversations: number) => {
      const parts: string[] = [];
      if (projects > 0) parts.push(`${projects} 个项目`);
      if (conversations > 0) parts.push(`${conversations} 个会话`);
      return `已选 ${parts.join("、")}`;
    },
    batchDeleteAction: (count: number) => `删除所选 (${count})`,
    batchDeleteConfirmTitle: "确认批量删除？",
    batchDeleteConfirmBody: (projects: number, conversations: number): string => {
      if (projects > 0 && conversations > 0) {
        return "所选会话将被永久删除且无法恢复，所选项目的删除效果将与电脑端一致（本地磁盘文件不会被删除）。";
      }
      if (projects > 0) {
        return "所选项目的删除效果将与电脑端一致，本地磁盘上的文件夹和代码文件不会被删除。";
      }
      return "所选会话及其全部消息将被永久删除，且无法恢复。";
    },
    batchDeleteMoreItems: (count: number) => `以及另外 ${count} 项`,
    batchDeletePartialError: (count: number) =>
      `有 ${count} 项删除失败，失败项仍保持选中。`,
    selectProject: (name: string) => `选择项目 ${name}`,
    selectConversation: (title: string) => `选择会话 ${title}`,

    // ChatInput & ModelSelector
    plannerFastLabel: "快速",
    plannerFastDesc: "直接单步快速回复",
    plannerPlanLabel: "规划",
    plannerPlanDesc: "多步结构化规划执行",
    selectPlannerMode: "选择规划模式",
    permissionPresetHeader: "此对话",
    selectPermissionPreset: "选择执行权限模式",
    permRequestReviewLabel: "请求评审",
    permRequestReviewDesc: "在沙箱中运行命令；敏感操作前询问。",
    permAutoLabel: "自动",
    permAutoDesc: "由系统自动决定是否执行命令。",
    permTurboLabel: "极速",
    permTurboDesc: "无限制运行所有命令。",
    sendMessagePlaceholder: "输入消息...",
    attachImage: "添加图片",
    previewImage: "预览图片",
    closePreview: "关闭预览",
    removeAttachment: "移除图片",
    stopGeneration: "停止生成",
    sendEnter: "发送 (Enter)",
    processingImages: "正在处理图片...",
    unsupportedFileType: (type: string) =>
      `不支持的文件类型：${type || "未知"}`,
    failedProcessAttachments: "处理附件失败",
    modelFallback: "模型",
    selectModel: "选择模型",
    retryLoadingModels: "⟳ 重新加载模型列表",
    suggestionsLoading: "加载中...",
    suggestionsEmpty: "无匹配项",
    suggestionCatCommand: "命令",
    suggestionCatWorkflow: "工作流",
    suggestionCatSkill: "技能",
    suggestionCatFile: "文件",
    suggestionCatFolder: "文件夹",
    suggestionCatRule: "规则",
    suggestionCatMcp: "MCP",
    suggestionCatConversation: "对话",

    // SettingsPanel
    backToChat: "返回对话",
    settingsTitle: "设置",
    saved: "已保存",
    languageSection: "语言",
    languageLabel: "界面语言",
    languageDesc: "选择 Porta 网页端的显示语言。",
    languageZh: "简体中文",
    languageEn: "English",
    appearanceSection: "外观",
    themeLabel: "主题",
    themeDesc: "选择深色、浅色或跟随系统外观。",
    themeDark: "深色",
    themeLight: "浅色",
    themeSystem: "跟随系统",
    autoTranslatePlanLabel: "实时翻译实施计划",
    autoTranslatePlanDesc:
      "将思考输出到会话后的英文计划实时翻译为中文（不影响 AI 思考语言）。",
    planShowOriginal: "原文",
    planShowTranslated: "译文",
    planTranslating: "翻译中...",
    planTranslateOn: "已开启",
    planTranslateOff: "已关闭",
    targetAiEngineSection: "目标 AI 引擎",
    languageServerTargetLabel: "语言服务器目标",
    languageServerTargetDesc:
      "选择连接 Antigravity 2、Antigravity IDE 或全部引擎。",
    modelSection: "模型",
    defaultModelLabel: "默认模型",
    defaultModelDesc:
      "当消息未单独指定模型时使用的默认模型，仅对新发送的消息生效。",
    serverDefault: "跟随服务端默认",
    failedLoadModels: "⚠ 加载模型失败",
    visionTag: " [支持图片]",
    recommendedTag: " (推荐)",
    plannerSection: "规划模式",
    defaultModeLabel: "默认模式",
    defaultModeDesc:
      "快速模式直接单步回复；规划模式适用于复杂任务的结构化分步执行。",
    permissionPresetSection: "执行权限",
    defaultPermissionPresetLabel: "默认执行权限模式",
    defaultPermissionPresetDesc:
      "用于新对话的默认权限模式，单个对话可在输入框右下角单独切换。",
    notificationsSection: "通知",
    browserNotificationsLabel: "浏览器通知",
    browserNotificationsDesc: "任务完成或需要权限审批时推送通知。",
    notificationUnsupported: "不支持",
    notificationBlocked: "已拦截",
    notificationOn: "已开启",
    notificationOff: "已关闭",
    resetSettings: "恢复所有默认设置",
    quotaSection: "额度信息",
    quotaRefresh: "刷新",
    quotaRefreshing: "刷新中...",
    quotaPlan: "当前套餐",
    quotaCredits: "AI 积分",
    quotaRemaining: "剩余",
    quotaLoading: "正在加载额度信息...",
    quotaLoadError: "加载额度信息失败",
    quotaEmpty: "暂无额度信息",

    // Token statistics
    tokenContextLabel: "上下文",
    tokenSessionTotal: "累计",
    tokenCompactions: (n: number) => `压缩×${n}`,
    tokenDetailsTitle: "会话 Token 统计",
    tokenContextWindow: "上下文窗口",
    tokenLatestRequest: "最近一次请求",
    tokenSessionTotals: "本会话累计",
    tokenUncached: "未缓存输入",
    tokenCacheRead: "缓存读取",
    tokenCacheWrite: "缓存写入",
    tokenOutput: "输出",
    tokenThinking: "思考",
    tokenReply: "回复",
    tokenRequests: (n: number) => `${n} 次请求`,
    tokenSpeed: "生成速度",
    tokenLatency: "首字 / 总耗时",
    tokenCacheHit: "缓存命中率",
    tokenCacheShort: "缓存",
    tokenNoData: "当前会话暂无 Token 记录",
    tokenUsageSection: "Token 用量统计",
    tokenUsageLoading: "正在统计 Token 用量...",
    tokenUsageLoadError: "加载 Token 统计失败",
    tokenUsageEmpty: "暂无历史 Token 记录",
    tokenPeriodToday: "今日",
    tokenPeriodWeek: "本周",
    tokenPeriodMonth: "本月",
    tokenPeriodAllTime: "全部",
    tokenByModel: "按模型分布",
    tokenDailyTrend: "近 14 天趋势",
    tokenUsageNote:
      "数据直接读取本地 Antigravity 对话库，总量包含缓存读取，与桌面端统计口径一致。",

    // ChatPanel
    liveImplementationPlan: "实时实施计划",
    implementationPlan: "实施计划",
    liveBadge: "进行中",
    hide: "收起",
    view: "查看",
    copyImplementationPlan: "复制实施计划",
    copy: "复制",
    copied: "已复制",
    revert: "撤回到此处",
    cancel: "取消",
    revertConfirmTitle: "撤回到此消息？",
    revertConfirmBody: "此操作将撤销该消息之后的所有回复和步骤记录。",
    revertConfirmRestoreHint: "该消息的内容将恢复到输入框中，方便你修改重发。",
    revertFileChangesLabel: "还原文件更改",
    revertConfirmAction: "确认撤回",
    imageNotFound: "⚠ 图片无法加载",
    noMessagesYet: "暂无消息",
    scrollToBottom: "回到底部",

    // StepCards
    allowWritePath: "允许写入此路径：",
    allowReadPath: "允许读取此路径：",
    fileAccessRequested: "请求访问文件：",
    directorySuffix: "（目录）",
    deny: "拒绝",
    allow: "允许",
    allowOnce: "仅本次允许",
    allowThisConversation: "本会话内允许",
    allowWebAccess: "允许访问网页：",
    allowToolAccess: "允许使用工具：",
    permissionRequested: "请求权限",
    permissionSendError: "发送审批结果失败，请重试。",
    inputRequested: "需要你的输入",
    customAnswer: "自定义回复",
    skip: "跳过",
    submit: "提交",
    toggleOutput: "展开/收起输出",
    waitingForApproval: "等待审批",
    reject: "拒绝",
    approve: "批准",
    codeChange: "代码变更",
    toggleDiff: "展开/收起差异",
    toggleSubagentDetails: "展开/收起子代理详情",
    statusDone: "已完成",
    statusInvalid: "无效",
    statusCanceled: "已取消",
    statusFailed: "失败",
    statusInterrupted: "已中断",
    statusGenerating: "生成中",
    statusQueued: "排队中",
    statusPending: "等待中",
    statusRunning: "运行中",
    statusWaiting: "等待确认",

    // Automations
    automationsTitle: "自动化",
    scheduledRunsHeader: "定时运行",
    automationNextRun: "下次运行",
    automationModel: "使用模型",
    automationModelDefault: (label: string) => `${label}（默认）`,
    automationModelUnspecified: "未指定",
    automationStatusRunning: "运行中",
    automationStatusPaused: "已停用",
    automationStatusError: "异常",
    automationRunNow: "立即运行",
    automationRunning: "运行中...",
    automationTriggered: "已触发",
    automationEnable: "启用",
    automationDisable: "停用",
    automationEnabling: "启用中...",
    automationDisabling: "停用中...",
    automationEnableBeforeRun: "请先启用该任务后再立即运行",
    automationPluginManaged: "由插件统一管理",
    automationDeleteConfirmTitle: "删除此定时任务？",
    automationDeleteConfirmBody: "删除效果将与电脑端保持一致，移除后无法恢复。",
    automationLoading: "正在加载定时任务...",
    automationLoadError: "加载定时任务失败",
    automationRetry: "重试",
    automationEmpty: "暂无定时任务",
    automationEmptyHint: "在 Antigravity 中创建的定时任务将显示在这里。",
    automationRunSuccess: (name: string) => `已触发「${name}」立即运行`,
    automationActionFailed: "操作失败",
    scheduleCustom: "自定义计划",
    scheduleHourly: "每小时",
    scheduleHourlyAt: (mm: string) => `每小时 :${mm}`,
    scheduleEveryMinutes: (n: number) => `每 ${n} 分钟`,
    scheduleDailyAt: (hhmm: string) => `每天 ${hhmm}`,
    scheduleWeekdaysAt: (hhmm: string) => `工作日 ${hhmm}`,
    scheduleWeeklyAt: (day: string, hhmm: string) => `每周${day} ${hhmm}`,
    scheduleToday: "今天",
    scheduleTomorrow: "明天",
};

const MESSAGES: Record<Locale, MessageCatalog> = {
  en: enMessages,
  "zh-CN": zhCnMessages,
};

function readInitialLocale(): Locale {
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { language?: unknown };
        if (parsed.language === "zh-CN" || parsed.language === "en") {
          return parsed.language;
        }
      }
    }
  } catch {
    // Ignore storage read errors and fall back to default
  }
  return DEFAULT_LOCALE;
}

let currentLocale: Locale = readInitialLocale();
const listeners = new Set<() => void>();

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(next: Locale): void {
  if (typeof document !== "undefined") {
    document.documentElement.lang = next;
  }
  if (currentLocale === next) return;
  currentLocale = next;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useI18n(): { locale: Locale; t: MessageCatalog } {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, getLocale);
  return { locale, t: MESSAGES[locale] };
}
