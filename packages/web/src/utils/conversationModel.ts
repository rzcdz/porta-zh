import type { TrajectoryStep } from "../types";

export interface DetectedConversationModel {
  model: string;
  stepKey: string;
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

  if (typeof candidate === "string") {
    const trimmed = candidate.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

/**
 * Scan steps from newest to oldest to find the conversation's latest active model.
 * Returns a stable `stepKey` tied to that latest step so prepending older pages
 * does not falsely invalidate a pending manual model override.
 */
export function extractLatestModelFromSteps(
  steps: TrajectoryStep[],
): DetectedConversationModel | null {
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    const model = extractModelFromStep(step);
    if (model) {
      const stepIndex = step.metadata?.sourceTrajectoryStepInfo?.stepIndex;
      const createdAt = step.metadata?.createdAt ?? "";
      const stepKey = `${stepIndex ?? ""}:${createdAt}:${model}`;
      return { model, stepKey };
    }
  }
  return null;
}
