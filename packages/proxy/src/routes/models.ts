/**
 * /api/models route
 */

import type { Hono } from "hono";
import { extractTargetAppDataDir, rpcAny } from "../routing.js";
import { getDesktopLastSelectedModel } from "../metadata.js";
import { handleRPCError } from "../errors.js";

interface RawModelConfig {
  label?: string;
  modelOrAlias?: { model?: string };
  modelId?: string;
  quotaInfo?: {
    remainingFraction?: number;
    resetTime?: string;
  };
}

interface RawCreditInfo {
  creditType?: string;
  creditAmount?: string;
  minimumCreditAmountForUsage?: string;
}

interface RawUserStatusResponse {
  userStatus?: {
    email?: string;
    userTier?: {
      name?: string;
      availableCredits?: RawCreditInfo[];
    };
    planStatus?: {
      planInfo?: {
        planName?: string;
      };
    };
    cascadeModelConfigData?: {
      clientModelConfigs?: RawModelConfig[];
    };
  };
}

interface RawQuotaBucket {
  bucketId?: string;
  displayName?: string;
  window?: string;
  remainingFraction?: number;
  resetTime?: string;
}

interface RawQuotaGroup {
  displayName?: string;
  description?: string;
  buckets?: RawQuotaBucket[];
}

interface RawQuotaSummaryResponse {
  response?: {
    groups?: RawQuotaGroup[];
  };
}

function mapQuotaModels(rawModels: RawModelConfig[] | undefined) {
  return (rawModels ?? []).map((m) => ({
    label: m.label ?? m.modelId ?? m.modelOrAlias?.model ?? "Unknown",
    model: m.modelOrAlias?.model ?? "",
    ...(m.modelId ? { modelId: m.modelId } : {}),
    remainingFraction:
      typeof m.quotaInfo?.remainingFraction === "number"
        ? m.quotaInfo.remainingFraction
        : 1,
    ...(m.quotaInfo?.resetTime ? { resetTime: m.quotaInfo.resetTime } : {}),
  }));
}

interface DeprecatedModelReplacement {
  newModelId?: string;
  oldModelEnum?: string;
  newModelEnum?: string;
}

interface RawModelConfigData {
  clientModelConfigs?: RawModelConfig[];
  deprecatedModelReplacements?: Record<string, DeprecatedModelReplacement>;
  [key: string]: unknown;
}

function normalizeModelEnum(
  model: string,
  replacements?: Record<string, DeprecatedModelReplacement>,
): string {
  if (!replacements) return model;
  for (const entry of Object.values(replacements)) {
    if (entry?.oldModelEnum === model && entry.newModelEnum) {
      return entry.newModelEnum;
    }
  }
  return model;
}

export function registerModelRoutes(app: Hono): void {
  app.get("/api/models", async (c) => {
    try {
      const targetApp = extractTargetAppDataDir(c);
      const [data, rawDesktopModel] = await Promise.all([
        rpcAny<RawModelConfigData>("GetCascadeModelConfigData", {}, targetApp),
        getDesktopLastSelectedModel(targetApp),
      ]);
      const normalizedDesktopModel = rawDesktopModel
        ? normalizeModelEnum(rawDesktopModel, data?.deprecatedModelReplacements)
        : undefined;
      const isDesktopModelValid = Boolean(
        normalizedDesktopModel &&
          (data?.clientModelConfigs ?? []).some(
            (m) => m.modelOrAlias?.model === normalizedDesktopModel,
          ),
      );
      return c.json({
        ...data,
        ...(isDesktopModelValid
          ? { desktopDefaultModel: normalizedDesktopModel }
          : {}),
      });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });

  app.get("/api/quota", async (c) => {
    const targetApp = extractTargetAppDataDir(c);
    try {
      let planName: string | undefined;
      let email: string | undefined;
      let availableCredits: RawCreditInfo[] = [];
      let rawModels: RawModelConfig[] | undefined;

      const [statusSettled, summarySettled] = await Promise.allSettled([
        rpcAny<RawUserStatusResponse>("GetUserStatus", {}, targetApp),
        rpcAny<RawQuotaSummaryResponse>(
          "RetrieveUserQuotaSummary",
          {
            metadata: {
              ideName: "antigravity",
              extensionName: "antigravity",
              locale: "en",
            },
          },
          targetApp,
        ),
      ]);

      if (statusSettled.status === "fulfilled") {
        const userStatus = statusSettled.value.userStatus;
        planName =
          userStatus?.userTier?.name ||
          userStatus?.planStatus?.planInfo?.planName;
        email = userStatus?.email;
        availableCredits = userStatus?.userTier?.availableCredits ?? [];
        rawModels = userStatus?.cascadeModelConfigData?.clientModelConfigs;
      }

      const groups =
        summarySettled.status === "fulfilled"
          ? (summarySettled.value.response?.groups ?? []).map((g) => ({
              displayName: g.displayName ?? "",
              ...(g.description ? { description: g.description } : {}),
              buckets: (g.buckets ?? []).map((b) => ({
                bucketId: b.bucketId ?? "",
                displayName: b.displayName ?? "",
                window: b.window ?? "",
                remainingFraction:
                  typeof b.remainingFraction === "number"
                    ? b.remainingFraction
                    : 1,
                ...(b.resetTime ? { resetTime: b.resetTime } : {}),
              })),
            }))
          : [];

      if (!rawModels || rawModels.length === 0) {
        const modelData = await rpcAny<{
          clientModelConfigs?: RawModelConfig[];
        }>("GetCascadeModelConfigData", {}, targetApp);
        rawModels = modelData.clientModelConfigs ?? [];
      }

      return c.json({
        ...(planName ? { planName } : {}),
        ...(email ? { email } : {}),
        availableCredits,
        groups,
        models: mapQuotaModels(rawModels),
      });
    } catch (err) {
      return handleRPCError(c, err);
    }
  });
}
