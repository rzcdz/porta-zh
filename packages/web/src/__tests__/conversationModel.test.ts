import { describe, expect, it } from "vitest";
import {
  extractLatestModelFromSteps,
  extractModelFromStep,
} from "../utils/conversationModel";
import type { ModelCatalog, TrajectoryStep } from "../types";

const testCatalog: ModelCatalog = {
  models: [
    {
      label: "Gemini Neon (High)",
      modelId: "gemini-4-neon-high",
      modelOrAlias: { model: "MODEL_PLACEHOLDER_M532" },
    },
    {
      label: "Gemini Neon (XHigh)",
      modelId: "gemini-4-neon-xhigh",
      modelOrAlias: { model: "MODEL_PLACEHOLDER_M535" },
    },
    {
      label: "Gemini Neon (Medium)",
      modelId: "gemini-4-neon-medium",
      modelOrAlias: { model: "MODEL_PLACEHOLDER_M533" },
    },
    {
      label: "Gemini Carbon (High)",
      modelId: "gemini-4-carbon-high",
      modelOrAlias: { model: "MODEL_PLACEHOLDER_M427" },
    },
    {
      label: "Gemini Helium (Medium)",
      modelId: "gemini-helium-medium",
      modelOrAlias: { model: "MODEL_PLACEHOLDER_M557" },
    },
    {
      label: "Orchestrator (Neon)",
      modelId: "gemini-pro-orchestrator-neon",
      modelOrAlias: { model: "MODEL_PLACEHOLDER_M537" },
    },
    {
      label: "Orchestrator (Carbon)",
      modelId: "gemini-pro-orchestrator",
      modelOrAlias: { model: "MODEL_PLACEHOLDER_M667" },
    },
  ],
  deprecatedModelReplacements: {
    "gemini-pro-orchestrator-g1-pro": {
      newModelId: "gemini-pro-orchestrator-neon",
      oldModelEnum: "MODEL_PLACEHOLDER_M668",
      newModelEnum: "MODEL_PLACEHOLDER_M537",
    },
  },
  desktopDefaultModel: "MODEL_PLACEHOLDER_M537",
};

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

  it("maps Desktop planExecute Neon turn (@测试 shape) to Orchestrator (Neon)", () => {
    const steps: TrajectoryStep[] = [
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: { createdAt: "2026-12-30T05:41:24.363Z" },
        userInput: {
          items: [{ text: "嗨" }],
          userAgentSpec: {
            builtinAgent: {
              defaultAgent: { surface: "AGENT_SURFACE_HUB", planExecute: true },
            },
          },
          userConfig: {
            plannerConfig: {
              planModel: "MODEL_PLACEHOLDER_M535",
              planExecuteConfig: { executionModel: "MODEL_PLACEHOLDER_M533" },
            },
          },
        },
      },
      {
        type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
        metadata: {
          createdAt: "2026-12-30T05:41:26.000Z",
          generatorModel: "MODEL_PLACEHOLDER_M535",
          sourceTrajectoryStepInfo: { stepIndex: 1 },
        },
      },
    ];

    expect(
      extractLatestModelFromSteps(steps, {
        catalog: testCatalog,
        conversationPlanExecute: true,
      }),
    ).toEqual({
      model: "MODEL_PLACEHOLDER_M537",
      stepKey: ":2026-12-30T05:41:24.363Z:MODEL_PLACEHOLDER_M537",
    });
  });

  it("maps Desktop planExecute Carbon turn to Orchestrator (Carbon)", () => {
    const steps: TrajectoryStep[] = [
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: { createdAt: "2026-12-30T06:00:00Z" },
        userInput: {
          items: [{ text: "plan" }],
          userAgentSpec: {
            builtinAgent: { defaultAgent: { planExecute: true } },
          },
          userConfig: {
            plannerConfig: {
              planModel: "MODEL_PLACEHOLDER_M427",
              planExecuteConfig: { executionModel: "MODEL_PLACEHOLDER_M557" },
            },
          },
        },
      },
    ];

    expect(
      extractLatestModelFromSteps(steps, { catalog: testCatalog }),
    ).toEqual({
      model: "MODEL_PLACEHOLDER_M667",
      stepKey: ":2026-12-30T06:00:00Z:MODEL_PLACEHOLDER_M667",
    });
  });

  it("keeps Orchestrator (Neon) during Desktop planExecute mid-execution (44279763 shape)", () => {
    const steps: TrajectoryStep[] = [
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: {
          createdAt: "2026-12-21T07:58:31Z",
          sourceTrajectoryStepInfo: { stepIndex: 34 },
        },
        userInput: {
          items: [{ text: "do it" }],
          userAgentSpec: {
            builtinAgent: {
              defaultAgent: { surface: "AGENT_SURFACE_HUB", planExecute: true },
            },
          },
          userConfig: {
            plannerConfig: {
              planModel: "MODEL_PLACEHOLDER_M533",
              planExecuteConfig: { executionModel: "MODEL_PLACEHOLDER_M557" },
            },
          },
        },
      },
      {
        type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
        metadata: {
          createdAt: "2026-12-21T07:58:40Z",
          generatorModel: "MODEL_PLACEHOLDER_M557",
          sourceTrajectoryStepInfo: { stepIndex: 35 },
        },
      },
    ];

    expect(
      extractLatestModelFromSteps(steps, {
        catalog: testCatalog,
        conversationPlanExecute: true,
      }),
    ).toEqual({
      model: "MODEL_PLACEHOLDER_M537",
      stepKey: "34:2026-12-21T07:58:31Z:MODEL_PLACEHOLDER_M537",
    });
  });

  it("keeps Orchestrator (Neon) when execution phase uses internal M669 worker (d10ba159 / 04de2b1e shape)", () => {
    const steps: TrajectoryStep[] = [
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: {
          createdAt: "2026-12-30T05:00:17Z",
          sourceTrajectoryStepInfo: { stepIndex: 50 },
        },
        userInput: {
          items: [{ text: "continue" }],
          userConfig: {
            plannerConfig: { planModel: "MODEL_PLACEHOLDER_M537" },
          },
        },
      },
      {
        type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
        metadata: {
          createdAt: "2026-12-30T05:02:00Z",
          generatorModel: "MODEL_PLACEHOLDER_M669",
          sourceTrajectoryStepInfo: { stepIndex: 80 },
        },
      },
    ];

    const res = extractLatestModelFromSteps(steps, { catalog: testCatalog });
    expect(res).toEqual({
      model: "MODEL_PLACEHOLDER_M537",
      stepKey: "50:2026-12-30T05:00:17Z:MODEL_PLACEHOLDER_M537",
    });

    // Streaming another M669 step keeps stepKey stable
    const resAfterStream = extractLatestModelFromSteps(
      [
        ...steps,
        {
          type: "CORTEX_STEP_TYPE_RUN_COMMAND",
          metadata: {
            createdAt: "2026-12-30T05:02:05Z",
            generatorModel: "MODEL_PLACEHOLDER_M669",
            sourceTrajectoryStepInfo: { stepIndex: 81 },
          },
        },
      ],
      { catalog: testCatalog },
    );
    expect(resAfterStream).toEqual(res);
  });

  it("skips unknown M669 in sidecar Orchestrator without userConfig (0f5da3ab / deb98c6b shape)", () => {
    const steps: TrajectoryStep[] = [
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: { createdAt: "2026-12-30T05:30:17Z" },
        userInput: { items: [{ text: "run scheduled report" }] },
      },
      {
        type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
        metadata: {
          createdAt: "2026-12-30T05:31:00Z",
          generatorModel: "MODEL_PLACEHOLDER_M537",
          sourceTrajectoryStepInfo: { stepIndex: 44 },
        },
      },
      {
        type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
        metadata: {
          createdAt: "2026-12-30T05:32:00Z",
          generatorModel: "MODEL_PLACEHOLDER_M669",
          sourceTrajectoryStepInfo: { stepIndex: 60 },
        },
      },
    ];

    expect(
      extractLatestModelFromSteps(steps, {
        catalog: testCatalog,
        conversationPlanExecute: true,
      }),
    ).toEqual({
      model: "MODEL_PLACEHOLDER_M537",
      stepKey: "44:2026-12-30T05:31:00Z:MODEL_PLACEHOLDER_M537",
    });
  });

  it("preserves non-orchestrator Gemini Neon (XHigh) (7a044bc2 shape)", () => {
    const steps: TrajectoryStep[] = [
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: {
          createdAt: "2026-12-30T03:05:00Z",
          sourceTrajectoryStepInfo: { stepIndex: 65 },
        },
        userInput: {
          items: [{ text: "check" }],
          userConfig: { plannerConfig: { planModel: "MODEL_PLACEHOLDER_M535" } },
        },
      },
    ];

    expect(
      extractLatestModelFromSteps(steps, { catalog: testCatalog }),
    ).toEqual({
      model: "MODEL_PLACEHOLDER_M535",
      stepKey: "65:2026-12-30T03:05:00Z:MODEL_PLACEHOLDER_M535",
    });
  });

  it("honors explicit switch away from Orchestrator even when annotations.planExecute is stale true", () => {
    const steps: TrajectoryStep[] = [
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: {
          createdAt: "2026-12-30T05:41:00Z",
          sourceTrajectoryStepInfo: { stepIndex: 0 },
        },
        userInput: {
          items: [{ text: "first" }],
          userAgentSpec: {
            builtinAgent: { defaultAgent: { planExecute: true } },
          },
          userConfig: {
            plannerConfig: {
              planModel: "MODEL_PLACEHOLDER_M535",
              planExecuteConfig: { executionModel: "MODEL_PLACEHOLDER_M533" },
            },
          },
        },
      },
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: {
          createdAt: "2026-12-30T05:50:00Z",
          sourceTrajectoryStepInfo: { stepIndex: 10 },
        },
        userInput: {
          items: [{ text: "switch model" }],
          userConfig: {
            plannerConfig: { requestedModel: { model: "MODEL_PLACEHOLDER_M532" } },
          },
        },
      },
    ];

    expect(
      extractLatestModelFromSteps(steps, {
        catalog: testCatalog,
        conversationPlanExecute: true,
      }),
    ).toEqual({
      model: "MODEL_PLACEHOLDER_M532",
      stepKey: "10:2026-12-30T05:50:00Z:MODEL_PLACEHOLDER_M532",
    });
  });

  it("remaps deprecated model enums using deprecatedModelReplacements", () => {
    const steps: TrajectoryStep[] = [
      {
        type: "CORTEX_STEP_TYPE_USER_INPUT",
        metadata: { createdAt: "2026-12-30T05:00:00Z" },
        userInput: {
          items: [{ text: "legacy" }],
          userConfig: { plannerConfig: { planModel: "MODEL_PLACEHOLDER_M668" } },
        },
      },
    ];

    expect(
      extractLatestModelFromSteps(steps, { catalog: testCatalog }),
    ).toEqual({
      model: "MODEL_PLACEHOLDER_M537",
      stepKey: ":2026-12-30T05:00:00Z:MODEL_PLACEHOLDER_M537",
    });
  });
});
