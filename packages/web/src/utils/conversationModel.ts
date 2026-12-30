import type {
  DeprecatedModelReplacement,
  ModelCatalog,
  ModelConfigOption,
  TrajectoryStep,
} from "../types";

export interface DetectedConversationModel {
  model: string;
  stepKey: string;
}

export interface ExtractModelOptions {
  catalog?: ModelCatalog;
  conversationPlanExecute?: boolean;
}

function trimmedNonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function normalizeModelId(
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

export function isOrchestratorModelConfig(entry: ModelConfigOption): boolean {
  return (
    (entry.modelId ?? "").toLowerCase().includes("orchestrator") ||
    /\borchestrator\b/i.test(entry.label)
  );
}

export function resolveOrchestratorModelForPlanExecute(
  baseModel: string | null,
  catalog?: ModelCatalog,
): string | null {
  if (!catalog || catalog.models.length === 0) return baseModel;
  const normalizedBase = baseModel
    ? normalizeModelId(baseModel, catalog.deprecatedModelReplacements)
    : null;
  const orchestrators = catalog.models.filter(isOrchestratorModelConfig);
  if (orchestrators.length === 0) return normalizedBase;
  if (
    normalizedBase &&
    orchestrators.some((m) => m.modelOrAlias.model === normalizedBase)
  ) {
    return normalizedBase;
  }

  const baseConfig = normalizedBase
    ? catalog.models.find((m) => m.modelOrAlias.model === normalizedBase)
    : undefined;

  if (baseConfig) {
    const baseText = `${baseConfig.label} ${baseConfig.modelId ?? ""}`;
    for (const orch of orchestrators) {
      const match = /\(([^)]+)\)/.exec(orch.label);
      const family = match?.[1]?.trim();
      if (!family) continue;
      const escaped = family.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const familyRe = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
      if (familyRe.test(baseText)) {
        return orch.modelOrAlias.model;
      }
    }
  }

  if (
    catalog.desktopDefaultModel &&
    orchestrators.some(
      (m) => m.modelOrAlias.model === catalog.desktopDefaultModel,
    )
  ) {
    return catalog.desktopDefaultModel;
  }
  if (
    normalizedBase &&
    catalog.models.some((m) => m.modelOrAlias.model === normalizedBase)
  ) {
    return normalizedBase;
  }
  return orchestrators[0].modelOrAlias.model;
}

/**
 * Extract the model identifier from a single trajectory step.
 * Checks user-requested/planned model first (covers USER_INPUT steps even
 * before the first model response arrives), then model execution metadata.
 */
export function extractModelFromStep(step: TrajectoryStep): string | null {
  const plannerConfig = step.userInput?.userConfig?.plannerConfig;
  const candidate =
    plannerConfig?.requestedModel?.model ??
    plannerConfig?.planModel ??
    step.metadata?.generatorModel ??
    step.metadata?.modelUsage?.model;

  return trimmedNonEmpty(candidate);
}

/**
 * Scan steps from newest to oldest by turn segments delimited by USER_INPUT
 * steps to find the conversation's latest active model.
 * - Prefers each turn's USER_INPUT model so internal execution models
 *   (e.g. MODEL_PLACEHOLDER_M669) or sub-models never override the user choice.
 * - Maps Desktop plan-execute turns to the matching Orchestrator option when
 *   a model catalog is supplied.
 * - Filters unknown internal execution model IDs when catalog models are known.
 * - Returns a stable `stepKey` tied to that step so prepending older pages or
 *   streaming execution steps does not falsely invalidate a manual override.
 */
export function extractLatestModelFromSteps(
  steps: TrajectoryStep[],
  options?: ExtractModelOptions,
): DetectedConversationModel | null {
  const catalog = options?.catalog;
  const hasCatalog = Boolean(catalog && catalog.models.length > 0);
  const hasKnownModel = (modelId: string) =>
    !hasCatalog ||
    catalog!.models.some((m) => m.modelOrAlias.model === modelId);

  const buildResult = (
    step: TrajectoryStep,
    model: string,
  ): DetectedConversationModel => {
    const stepIndex = step.metadata?.sourceTrajectoryStepInfo?.stepIndex;
    const createdAt = step.metadata?.createdAt ?? "";
    const stepKey = `${stepIndex ?? ""}:${createdAt}:${model}`;
    return { model, stepKey };
  };

  const resolveUserStepModel = (
    step: TrajectoryStep,
  ): DetectedConversationModel | null => {
    const plannerConfig = step.userInput?.userConfig?.plannerConfig;
    const raw =
      trimmedNonEmpty(plannerConfig?.requestedModel?.model) ??
      trimmedNonEmpty(plannerConfig?.planModel);
    if (!raw) return null;

    const normalized = normalizeModelId(
      raw,
      catalog?.deprecatedModelReplacements,
    );
    const stepPlanExecute = Boolean(
      step.userInput?.userAgentSpec?.builtinAgent?.defaultAgent?.planExecute ||
        plannerConfig?.planExecuteConfig?.executionModel,
    );
    const resolved = stepPlanExecute
      ? resolveOrchestratorModelForPlanExecute(normalized, catalog)
      : normalized;

    if (resolved && hasKnownModel(resolved)) {
      return buildResult(step, resolved);
    }
    return null;
  };

  const resolveExecutionStepModel = (
    step: TrajectoryStep,
    applyConversationPlanExecute: boolean,
  ): DetectedConversationModel | null => {
    const raw =
      trimmedNonEmpty(step.metadata?.generatorModel) ??
      trimmedNonEmpty(step.metadata?.modelUsage?.model);
    if (!raw) return null;

    const normalized = normalizeModelId(
      raw,
      catalog?.deprecatedModelReplacements,
    );
    if (!hasKnownModel(normalized)) return null;

    const resolved = applyConversationPlanExecute
      ? resolveOrchestratorModelForPlanExecute(normalized, catalog)
      : normalized;
    return resolved ? buildResult(step, resolved) : null;
  };

  let endIdx = steps.length - 1;
  while (endIdx >= 0) {
    let uiIdx = -1;
    for (let i = endIdx; i >= 0; i--) {
      if (
        steps[i].type === "CORTEX_STEP_TYPE_USER_INPUT" ||
        Boolean(steps[i].userInput)
      ) {
        uiIdx = i;
        break;
      }
    }

    if (uiIdx >= 0) {
      const userResult = resolveUserStepModel(steps[uiIdx]);
      if (userResult) return userResult;

      for (let i = endIdx; i > uiIdx; i--) {
        const execResult = resolveExecutionStepModel(
          steps[i],
          Boolean(options?.conversationPlanExecute),
        );
        if (execResult) return execResult;
      }
      endIdx = uiIdx - 1;
    } else {
      for (let i = endIdx; i >= 0; i--) {
        const execResult = resolveExecutionStepModel(
          steps[i],
          Boolean(options?.conversationPlanExecute),
        );
        if (execResult) return execResult;
      }
      break;
    }
  }

  return null;
}
