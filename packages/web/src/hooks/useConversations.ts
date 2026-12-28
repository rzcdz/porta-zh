import { useMemo, useState, useCallback } from "react";
import { api } from "../api/client";
import { usePolling } from "./usePolling";
import type {
  ConversationSummary,
  ConversationsResponse,
  PermissionPreset,
  ProjectInfo,
} from "../types";

export interface ConversationEntry {
  id: string;
  summary: ConversationSummary;
}

export interface ConversationPatch {
  title?: string;
  archived?: boolean;
  pinned?: boolean;
  permissionPreset?: PermissionPreset;
}

export function useConversations(intervalMs = 15_000) {
  const { data, error, loading, refresh } = usePolling<ConversationsResponse>(
    api.conversations,
    intervalMs,
  );

  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [pendingPatches, setPendingPatches] = useState<
    Record<string, ConversationPatch>
  >({});

  const optimisticRemove = useCallback((id: string) => {
    setDeletedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const optimisticPatch = useCallback((id: string, patch: ConversationPatch) => {
    setPendingPatches((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? {}), ...patch },
    }));
  }, []);

  const clearOptimisticPatch = useCallback((id: string) => {
    setPendingPatches((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const conversations = useMemo<ConversationEntry[]>(() => {
    if (!data?.trajectorySummaries) return [];

    const finalArray = Object.entries(data.trajectorySummaries)
      .filter(([id]) => !deletedIds.has(id))
      .map(([id, rawSummary]) => {
        const patch = pendingPatches[id];
        if (!patch) return { id, summary: rawSummary };
        const mergedSummary: ConversationSummary = {
          ...rawSummary,
          ...(patch.title !== undefined ? { summary: patch.title } : {}),
          ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
          ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
          annotations: {
            ...(rawSummary.annotations ?? {}),
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.archived !== undefined
              ? { archived: patch.archived }
              : {}),
            ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
            ...(patch.permissionPreset !== undefined
              ? { permissionPreset: patch.permissionPreset }
              : {}),
          },
        };
        return { id, summary: mergedSummary };
      })
      .sort(
        (a, b) =>
          new Date(b.summary.lastModifiedTime).getTime() -
          new Date(a.summary.lastModifiedTime).getTime(),
      );

    return finalArray;
  }, [data, deletedIds, pendingPatches]);

  const projects = useMemo<ProjectInfo[]>(
    () => data?.projects ?? [],
    [data?.projects],
  );

  const defaultPermissionPreset = data?.defaultPermissionPreset;

  return {
    conversations,
    projects,
    defaultPermissionPreset,
    error,
    loading,
    refresh,
    optimisticRemove,
    optimisticPatch,
    clearOptimisticPatch,
  };
}
