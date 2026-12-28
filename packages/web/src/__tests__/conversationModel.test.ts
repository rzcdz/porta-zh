import { describe, expect, it } from "vitest";
import {
  extractLatestModelFromSteps,
  extractModelFromStep,
} from "../utils/conversationModel";
import type { TrajectoryStep } from "../types";

describe("conversationModel", () => {
  it("extracts planModel from desktop-created USER_INPUT step 0", () => {
    const step: TrajectoryStep = {
      type: "CORTEX_STEP_TYPE_USER_INPUT",
      metadata: {
        createdAt: "2026-12-28T11:11:43.333Z",
        sourceTrajectoryStepInfo: { trajectoryId: "t1" },
      },
      userInput: {
        items: [{ text: "hello" }],
        userConfig: {
          plannerConfig: {
            planModel: "MODEL_PLACEHOLDER_M533",
          },
        },
      },
    };

    expect(extractModelFromStep(step)).toBe("MODEL_PLACEHOLDER_M533");
    expect(extractLatestModelFromSteps([step])).toEqual({
      model: "MODEL_PLACEHOLDER_M533",
      stepKey: ":2026-12-28T11:11:43.333Z:MODEL_PLACEHOLDER_M533",
    });
  });

  it("prefers requestedModel over planModel when both exist", () => {
    const step: TrajectoryStep = {
      type: "CORTEX_STEP_TYPE_USER_INPUT",
      userInput: {
        items: [{ text: "hi" }],
        userConfig: {
          plannerConfig: {
            planModel: "MODEL_PLACEHOLDER_M532",
            requestedModel: { model: "MODEL_PLACEHOLDER_M557" },
          },
        },
      },
    };

    expect(extractModelFromStep(step)).toBe("MODEL_PLACEHOLDER_M557");
  });

  it("extracts generatorModel and modelUsage.model from model steps", () => {
    const genStep: TrajectoryStep = {
      type: "CORTEX_STEP_TYPE_RUN_COMMAND",
      metadata: {
        createdAt: "2026-12-28T11:12:00.000Z",
        generatorModel: "MODEL_PLACEHOLDER_M533",
        sourceTrajectoryStepInfo: { stepIndex: 4 },
      },
    };
    const usageOnlyStep: TrajectoryStep = {
      type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
      metadata: {
        createdAt: "2026-12-28T11:12:05.000Z",
        modelUsage: { model: "MODEL_PLACEHOLDER_M532" },
        sourceTrajectoryStepInfo: { stepIndex: 5 },
      },
    };

    expect(extractModelFromStep(genStep)).toBe("MODEL_PLACEHOLDER_M533");
    expect(extractModelFromStep(usageOnlyStep)).toBe("MODEL_PLACEHOLDER_M532");
  });

  it("returns the latest model when a conversation switches models mid-thread", () => {
    const steps: TrajectoryStep[] = [
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: { createdAt: "2026-12-28T11:00:00Z" },
        userInput: {
          items: [{ text: "turn 1" }],
          userConfig: { plannerConfig: { planModel: "MODEL_PLACEHOLDER_M532" } },
        },
      },
      {
        type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
        metadata: {
          createdAt: "2026-12-28T11:00:05Z",
          generatorModel: "MODEL_PLACEHOLDER_M532",
          sourceTrajectoryStepInfo: { stepIndex: 1 },
        },
      },
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: {
          createdAt: "2026-12-28T11:05:00Z",
          sourceTrajectoryStepInfo: { stepIndex: 2 },
        },
        userInput: {
          items: [{ text: "turn 2" }],
          userConfig: { plannerConfig: { planModel: "MODEL_PLACEHOLDER_M533" } },
        },
      },
    ];

    expect(extractLatestModelFromSteps(steps)).toEqual({
      model: "MODEL_PLACEHOLDER_M533",
      stepKey: "2:2026-12-28T11:05:00Z:MODEL_PLACEHOLDER_M533",
    });
  });

  it("keeps stepKey stable when older steps are prepended", () => {
    const latestStep: TrajectoryStep = {
      type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
      metadata: {
        createdAt: "2026-12-28T11:10:00Z",
        generatorModel: "MODEL_PLACEHOLDER_M533",
        sourceTrajectoryStepInfo: { stepIndex: 50 },
      },
    };
    const olderStep: TrajectoryStep = {
      type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
      metadata: {
        createdAt: "2026-12-28T10:00:00Z",
        generatorModel: "MODEL_PLACEHOLDER_M532",
        sourceTrajectoryStepInfo: { stepIndex: 1 },
      },
    };

    const before = extractLatestModelFromSteps([latestStep]);
    const after = extractLatestModelFromSteps([olderStep, latestStep]);
    expect(after).toEqual(before);
  });

  it("returns null when no steps contain model info", () => {
    expect(extractLatestModelFromSteps([])).toBeNull();
    expect(
      extractLatestModelFromSteps([
        { type: "CORTEX_STEP_TYPE_GENERIC", metadata: {} },
      ]),
    ).toBeNull();
  });
});
