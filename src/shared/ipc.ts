/**
 * IPC channel registry and preload bridge contract (`EnsembleApi`).
 *
 * Split into cohesive submodules (`ipc/channels.ts`, `ipc/workspace-api.ts`,
 * `ipc/embedded-api.ts`); this entry file re-exports the entire public surface
 * unchanged.
 */

import type { EmbeddedIpcApi } from "./ipc/embedded-api";
import type { WorkspaceIpcApi } from "./ipc/workspace-api";

export { IPC } from "./ipc/channels";
export type { EmbeddedIpcApi } from "./ipc/embedded-api";
export type {
  AccountsExportOutcome,
  AccountsImportApplyOutcome,
  AccountsImportPickOutcome,
  ApprovalRequest,
  ExportOutcome,
  FlowRunOutcome,
  HttpAuthChallenge,
  ImportPickOutcome,
  WorkspaceIpcApi,
} from "./ipc/workspace-api";

export interface EnsembleApi extends WorkspaceIpcApi, EmbeddedIpcApi {}
