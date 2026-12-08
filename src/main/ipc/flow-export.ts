// 流程导出 Playwright .spec.ts 的主进程文件对话框封装。
import { writeFileSync } from "node:fs";
import {
  exportFlowToPlaywright,
  playwrightEnvVars,
  playwrightSpecFilename,
} from "@core/flows/playwright-export";
import type { WorkspaceService } from "@core/service";
import { type BrowserWindow, dialog } from "electron";

export interface FlowPlaywrightExportOutcome {
  canceled: boolean;
  path?: string;
  envVars?: string[];
}

export async function exportFlowPlaywrightWithDialog(
  workspace: WorkspaceService,
  flowId: string,
  owner: BrowserWindow | null,
): Promise<FlowPlaywrightExportOutcome> {
  const flow = workspace.snapshot().flows.find((item) => item.id === flowId);
  if (!flow) throw new Error("流程不存在");
  const site = workspace.findSite(flow.siteId);
  const code = exportFlowToPlaywright(flow, {
    ...(site ? { baseUrl: site.baseUrl, siteName: site.name } : {}),
  });
  const dialogOptions: Electron.SaveDialogOptions = {
    title: "导出 Playwright 测试脚本",
    defaultPath: playwrightSpecFilename(flow.name),
    filters: [
      { name: "Playwright Test", extensions: ["spec.ts", "ts"] },
      { name: "All Files", extensions: ["*"] },
    ],
  };
  const chosen = owner
    ? await dialog.showSaveDialog(owner, dialogOptions)
    : await dialog.showSaveDialog(dialogOptions);
  if (chosen.canceled || !chosen.filePath) {
    return { canceled: true };
  }
  writeFileSync(chosen.filePath, code, "utf8");
  return {
    canceled: false,
    path: chosen.filePath,
    envVars: playwrightEnvVars(flow),
  };
}
