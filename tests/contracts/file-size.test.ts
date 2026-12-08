import { describe, expect, it } from "vitest";
import { listSourceFiles, readSource } from "./_helpers";

/**
 * 单文件行数棘轮（ratchet）契约。
 *
 * `AGENTS.md` 一直写着「单文件膨胀到难以阅读时主动拆分」，但没有量化红线也没有
 * 自动化门禁时，每次增量改动往已有文件里再加百来行都显得无害，最终长出数千行的
 * 巨石文件。
 *
 * 规则分两档：
 * 1. 所有未登记的新文件与存量中小文件，硬上限 `DEFAULT_MAX_LINES`（800 行）。
 * 2. 已有超标文件登记在 `LEGACY_CEILINGS` 中，只允许随拆分下调或移出清单，
 *    禁止在原文件上继续膨胀。
 */
const DEFAULT_MAX_LINES = 800;

const LEGACY_CEILINGS: Record<string, number> = {
  "src/main/embedded/browser.ts": 8_880,
  "src/main/mcp/server.ts": 1_300,
  "src/main/index.ts": 5_335,
  "src/renderer/src/components/BrowserPage.vue": 4_450,
  "src/core/service.ts": 1_300,
  "src/renderer/src/components/IdentitiesPage.vue": 3_120,
  "src/renderer/src/i18n/messages.ts": 2_550,
  "src/renderer/src/components/SettingsPage.vue": 2_450,
  "src/shared/embedded.ts": 2_120,
  "src/core/cdp/inspect.ts": 1_655,
  "src/renderer/src/stores/workspace.ts": 1_250,
  "src/renderer/src/components/BookmarksPage.vue": 1_250,
  "src/shared/types.ts": 1_250,
  "src/shared/ipc.ts": 1_100,
  "src/renderer/src/App.vue": 1_080,
  "src/renderer/src/components/AccountRail.vue": 1_055,
  "src/renderer/src/components/NewTabPage.vue": 1_000,
  "src/main/embedded/cdp.ts": 950,
  "src/shared/flows.ts": 920,
  "src/renderer/src/components/PerformancePanel.vue": 920,
  "src/renderer/src/components/IdentityDialog.vue": 860,
  "src/main/embedded/guest-cdp.ts": 815,
};

function lineCount(relPath: string): number {
  const text = readSource(relPath);
  if (!text) return 0;
  return text.split("\n").length;
}

describe("source file size ratchet", () => {
  const files = listSourceFiles("src", [".ts", ".vue"]);

  it("enforces the 800-line ceiling on new files and locks legacy monolith ceilings", () => {
    const violations: string[] = [];
    for (const file of files) {
      const limit = LEGACY_CEILINGS[file] ?? DEFAULT_MAX_LINES;
      const lines = lineCount(file);
      if (lines > limit) {
        violations.push(`${file}: ${lines} lines (limit ${limit})`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("drops entries from LEGACY_CEILINGS once a file is deleted or split under 800 lines", () => {
    const existing = new Set(files);
    const stale: string[] = [];
    for (const [file] of Object.entries(LEGACY_CEILINGS)) {
      if (!existing.has(file)) {
        stale.push(`${file} (deleted)`);
        continue;
      }
      const lines = lineCount(file);
      if (lines <= DEFAULT_MAX_LINES) {
        stale.push(`${file} (${lines} <= ${DEFAULT_MAX_LINES}, remove from LEGACY_CEILINGS)`);
      }
    }
    expect(stale).toEqual([]);
  });
});
