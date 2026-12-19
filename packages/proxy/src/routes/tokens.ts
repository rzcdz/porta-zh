/**
 * /api/tokens/* routes — native Antigravity SQLite token telemetry & usage history
 */

import type { Hono } from "hono";
import { extractTargetAppDataDir } from "../routing.js";
import {
  emptyConversationTokenStats,
  findConversationDbPath,
  isValidCascadeId,
  readConversationTokenStats,
  readTokenUsageSummary,
  resolveConversationDirs,
} from "../token-stats.js";

export function registerTokenRoutes(app: Hono): void {
  app.get("/api/tokens/conversations/:id", (c) => {
    const id = c.req.param("id");
    if (!isValidCascadeId(id)) {
      return c.json({ error: "Invalid conversation ID" }, 400);
    }
    try {
      const targetApp = extractTargetAppDataDir(c);
      const dirs = resolveConversationDirs(targetApp);
      const dbPath = findConversationDbPath(id, dirs);
      if (!dbPath) {
        return c.json(emptyConversationTokenStats(id), 200);
      }
      return c.json(readConversationTokenStats(dbPath, id), 200);
    } catch (err) {
      return c.json(
        { error: (err as Error).message || "Failed to read conversation tokens" },
        500,
      );
    }
  });

  app.get("/api/tokens/usage", (c) => {
    try {
      const targetApp = extractTargetAppDataDir(c);
      const dirs = resolveConversationDirs(targetApp);
      return c.json(readTokenUsageSummary(dirs), 200);
    } catch (err) {
      return c.json(
        { error: (err as Error).message || "Failed to aggregate token usage" },
        500,
      );
    }
  });
}
