import type { AppSettings, McpPatch, McpStatus, SettingsPatch } from "@shared/types";
import type { Ref } from "vue";
import { tr } from "../i18n";
import type { ToastMessage } from "./workspace";
import type { RunTask } from "./workspaceRuntimeActions";

export interface WorkspaceSettingsContext {
  run: RunTask;
  applySettings: (next: AppSettings) => void;
  notify: (text: string, tone?: ToastMessage["tone"]) => void;
  toPlain: <T>(value: T) => T;
  mcp: Ref<McpStatus | null>;
}

export function createWorkspaceSettingsActions(ctx: WorkspaceSettingsContext) {
  const { run, applySettings, notify, toPlain, mcp } = ctx;

  async function scanEngines() {
    return run("scan", async () => {
      const engines = await window.ensemble.scanEngines();
      notify(tr("app.toastScanDone", { count: engines.length }), "success");
      return engines;
    });
  }

  async function addManualEngine() {
    return run("scan", async () => {
      const engines = await window.ensemble.addManualEngine();
      notify(tr("app.toastManualAdded"), "success");
      return engines;
    });
  }

  async function removeManualEngine(exePath: string) {
    return run("scan", () => window.ensemble.removeManualEngine(exePath));
  }

  async function saveSettings(patch: SettingsPatch) {
    return run("settings", () => window.ensemble.saveSettings(toPlain(patch)));
  }

  /*
   * Profile actions.
   *
   * All four return the settings object, and the caller patches `snapshot` from
   * it rather than waiting for the broadcast: the profile page renders the new
   * row immediately, and a broadcast that arrives a frame later would otherwise
   * make the list flicker back to its old contents. That return value is also
   * how a caller tells success from failure — `run` answers `undefined` when the
   * write threw — so the callback has to hand the settings back.
   */
  async function createProfile(name: string) {
    return run("profile", async () => {
      const next = await window.ensemble.createProfile(name);
      applySettings(next);
      notify(tr("app.toastProfileCreated"));
      return next;
    });
  }

  async function renameProfile(id: string, name: string) {
    return run("profile", async () => {
      const next = await window.ensemble.renameProfile(id, name);
      applySettings(next);
      return next;
    });
  }

  async function deleteProfile(id: string) {
    return run("profile", async () => {
      const next = await window.ensemble.deleteProfile(id);
      applySettings(next);
      notify(tr("app.toastProfileDeleted"));
      return next;
    });
  }

  async function setDefaultProfile(id: string) {
    return run("profile", async () => {
      const next = await window.ensemble.setDefaultProfile(id);
      applySettings(next);
      return next;
    });
  }

  /** The merge invitation's state, read fresh when the settings page opens. */
  async function profileMergeStatus() {
    return run("profile", () => window.ensemble.profileMergeStatus());
  }

  async function mergeProfilesToDefault() {
    return run("profile", async () => {
      const next = await window.ensemble.mergeProfilesToDefault();
      applySettings(next);
      notify(tr("app.toastProfilesMerged"));
      return next;
    });
  }

  async function keepProfiles() {
    return run("profile", async () => {
      const next = await window.ensemble.keepProfiles();
      applySettings(next);
      return next;
    });
  }

  /**
   * Fires the connectivity probes for the proxy settings.
   *
   * Returns the raw results rather than toasting: the settings page renders
   * each line with its latency, and a failure there is information, not an
   * accident to be dismissed.
   */
  async function testProxyConnectivity() {
    return run("settings", () => window.ensemble.testProxyConnectivity());
  }

  async function exportWorkspace(options: { includeSecrets: boolean; passphrase?: string }) {
    return run("transfer", () => window.ensemble.exportWorkspace(toPlain(options)));
  }

  async function pickImport() {
    return run("transfer", () => window.ensemble.pickImport());
  }

  async function applyImport(passphrase?: string) {
    return run("transfer", async () => {
      const result = await window.ensemble.applyImport(passphrase);
      notify(
        tr("app.toastImportDone", { added: result.added, updated: result.updated }),
        "success",
      );
      return result;
    });
  }

  async function mcpStatus() {
    mcp.value = await window.ensemble.mcpStatus();
    return mcp.value;
  }

  async function updateMcp(patch: McpPatch) {
    const next = await run("mcp", () => window.ensemble.updateMcp(toPlain(patch)));
    if (next) mcp.value = next;
    return next;
  }

  return {
    scanEngines,
    addManualEngine,
    removeManualEngine,
    saveSettings,
    createProfile,
    renameProfile,
    deleteProfile,
    setDefaultProfile,
    profileMergeStatus,
    mergeProfilesToDefault,
    keepProfiles,
    testProxyConnectivity,
    exportWorkspace,
    pickImport,
    applyImport,
    mcpStatus,
    updateMcp,
  };
}
