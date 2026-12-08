/**
 * Flows: reusable, site-scoped sequences of UI steps.
 *
 * Split into cohesive submodules (`flows/model.ts`, `flows/helpers.ts`,
 * `flows/validate.ts`); this entry file re-exports the entire public surface
 * unchanged.
 */

export {
  describeLoginOutcome,
  flowFilePaths,
  interpolate,
  interpolateStep,
  resolveFlowUrl,
  resolveParams,
  summarizeStep,
} from "./flows/helpers";
export {
  clampFlowTimeout,
  FLOW_ACTION_GROUPS,
  FLOW_ACTIONS,
  FLOW_KEYS,
  FLOW_SCRIPT_MAX_CHARS,
  FLOW_TEXT_FIELDS,
  FLOW_TIMEOUT_DEFAULT_MS,
  FLOW_TIMEOUT_MAX_MS,
  type Flow,
  type FlowAction,
  type FlowActionGroupId,
  type FlowDraft,
  type FlowParam,
  type FlowRunResult,
  type FlowStep,
  type FlowStepResult,
  type FlowTarget,
  isValidPressKey,
  type StepSummary,
  WAIT_CONDITIONS,
  type WaitCondition,
} from "./flows/model";
export { validateFlow, validateStep } from "./flows/validate";
