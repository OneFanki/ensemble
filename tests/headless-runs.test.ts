import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readTreeSources } from "./contracts/_helpers";

/**
 * Guards the headless contract of automated runs.
 *
 * The e2e suites and the screenshot pass drive a real app, and a real app window
 * keeps surfacing in front of whoever is working at the machine — a full pass
 * spawns it dozens of times, so the window kept jumping over unrelated work.
 * `ENSEMBLE_HEADLESS=1` is the switch every script now sets.
 *
 * Two things are easy to break and invisible in a passing suite:
 *
 * 1. A window created with `show: false` and never shown stops producing
 *    compositor frames, so `Page.captureScreenshot` hangs instead of returning
 *    pixels — every screenshot and every frozen overlay silently stops working.
 *    The window therefore has to be shown off-screen, not left hidden.
 * 2. Any new always-on-top surface (overlay, focus label, detached DevTools) has
 *    to respect the switch, or it appears on the user's desktop even though the
 *    main window is parked.
 *
 * Parsing the source is the cheap way to cover all of them at once; there is no
 * runtime getter for "was this window ever shown".
 */
const mainSource = readTreeSources("src/main", [".ts"]);
const browserSource = readTreeSources("src/main/embedded", [".ts"]);

describe("headless runs", () => {
  it("reads the switch from the environment", () => {
    expect(mainSource).toContain('process.env["ENSEMBLE_HEADLESS"]');
    expect(mainSource).toMatch(/const headless = /);
  });

  it("parks the main window off every display instead of hiding it", () => {
    // Hidden-and-never-shown is the tempting implementation and it breaks every
    // screenshot; the parking helper is what keeps the compositor running.
    expect(mainSource).toContain("function parkWindowOffscreen");
    expect(mainSource).toMatch(/parkWindowOffscreen\(ctx\.mainWindow\)/);
    expect(mainSource).toContain("setSkipTaskbar(true)");
    expect(mainSource).toContain("showInactive()");
  });

  it("suppresses every surface that would appear on the desktop", () => {
    // The overlay (always on top), the focus label (flashes over a window) and
    // the tray icon are all visible artifacts of a run nobody is watching.
    expect(mainSource).toMatch(/function syncOverlay[\s\S]{0,300}?if \(headless\) return/);
    expect(mainSource).toMatch(/function flashFocusLabel[\s\S]{0,300}?if \(headless\) return/);
    // A spawned window skips the tray too: the primary's tray is the one that
    // lists every window.
    expect(mainSource).toMatch(/if \(!headless && !isSpawnedWindow\) \{\s*createTray\(\);/);
    expect(mainSource).toMatch(/function showMainWindow[\s\S]{0,200}?if \(headless\) return/);
  });

  it("keeps the renderer told which page to show", () => {
    // `focusPage` is the only path that both raises the window and asks the
    // renderer to switch to the browser page. Skipping the raise must not skip
    // the second half, or a headless run would drive pages the UI never shows.
    expect(browserSource).toMatch(
      /if \((?:this|store)\.options\.headless\) \{\s*(?:this|store)\.options\.onShowPage\?\.\(\);\s*return;/,
    );
  });

  it("docks the DevTools panel instead of opening a desktop window", () => {
    // The panel renders into a `WebContentsView` this app owns, beside the page
    // inside the same cell. That is also what keeps a headless run clean: there
    // is no second window to hide, because there is no second window. A
    // regression here would put a real DevTools window on someone's desktop
    // during every automated pass.
    expect(browserSource).toContain('openDevTools({ mode: "detach" })');
    expect(browserSource).toMatch(
      /async function openDevToolsImpl[\s\S]*?new WebContentsView\([\s\S]*?setDevToolsWebContents\(view\.webContents\)/,
    );
    // No detached window of ours: the only `BrowserWindow` references left are
    // the host window and the app-icon plumbing.
    expect(browserSource).not.toMatch(/new BrowserWindow\(/);
  });
});

describe("automation scripts", () => {
  // Listed, not discovered: a discovered list would include whatever happens to
  // be in the folder, and the point is that no script may forget the switch.
  const scripts = [
    "capture-screenshots.mjs",
    "smoke-packaged-mcp.mjs",
    "e2e-autofill.mjs",
    "e2e-ai-frames.mjs",
    "e2e-batch-launch.mjs",
    "e2e-browser-views.mjs",
    "e2e-dom-resolver.mjs",
    "e2e-embedded.mjs",
    "e2e-empty-slot.mjs",
    "e2e-flows.mjs",
    "e2e-instances.mjs",
    "e2e-console-overlap.mjs",
    "e2e-chrome-geometry.mjs",
    "e2e-drag-pin.mjs",
    "e2e-tab-switch.mjs",
    "e2e-chrome-click.mjs",
    "e2e-login-capture.mjs",
    "e2e-mcp-tools.mjs",
    "e2e-mcp-tenant-setup.mjs",
    "e2e-overlay-freeze.mjs",
    "e2e-placement.mjs",
    "e2e-restore-surface.mjs",
    "e2e-tab-reorder.mjs",
    "e2e-toast-geometry.mjs",
    "e2e-ui-regressions.mjs",
    "e2e-v1-upgrade.mjs",
    "e2e-zoom-devtools.mjs",
  ];

  it("every script that starts the app asks for a headless run", () => {
    for (const name of scripts) {
      const text = readFileSync(join(process.cwd(), "scripts", name), "utf8");
      expect(text.includes("spawn("), `${name} is expected to start the app`).toBe(true);
      expect(text, `${name} must pass ENSEMBLE_HEADLESS`).toContain("ENSEMBLE_HEADLESS");
    }
  });

  it("exempts only the suites that need a real window, and the runner skips exactly those", () => {
    // `e2e-minimize` and `e2e-popout` start the app *with* a window on purpose:
    // a headless run parks it at opacity 0, where `minimize()` is a no-op, and
    // those suites are exactly about what a really minimised window does
    // (popout checks screenshots of a minimised popout). They are the only
    // exemptions, pinned here so a new script cannot excuse itself by copying
    // their pattern.
    //
    // `e2e-ai-frames` used to be listed with them, on the belief that the
    // compositor's cull of an off-window page needs a shown window. Measured on
    // Electron 45: headless reproduces it (about 1fps outside the window, about
    // 60fps once the node intersects it), so the suite runs headless like the
    // rest. Minimise/occlusion throttling still needs a real window; that is not
    // what it asserts.
    for (const name of ["e2e-minimize.mjs", "e2e-popout.mjs"]) {
      const text = readFileSync(join(process.cwd(), "scripts", name), "utf8");
      expect(text).not.toContain("ENSEMBLE_HEADLESS");
      expect(text).toContain("minimize()");
    }
    const exempt = readdirSync(join(process.cwd(), "scripts"))
      .filter((name) => name.startsWith("e2e-") && name.endsWith(".mjs"))
      .filter((name) => {
        const source = readFileSync(join(process.cwd(), "scripts", name), "utf8");
        return source.includes("spawn(") && !source.includes("ENSEMBLE_HEADLESS");
      });
    expect(exempt).toEqual(["e2e-minimize.mjs", "e2e-popout.mjs"]);

    /*
      The default runner must skip every suite that would put a window on the
      desktop: those two, plus `e2e-external-launch`, which opens the system
      browser. The list in the runner and the facts on disk drifted once — the
      two window suites were known to need a window but never registered — and
      `pnpm e2e:all` popped real windows over whatever the user was doing.
    */
    const runner = readFileSync(join(process.cwd(), "scripts", "run-all-e2e.mjs"), "utf8");
    const skipList = [...runner.matchAll(/"(e2e-[a-z0-9-]+\.mjs)"/g)].map((match) => match[1]!);
    expect([...skipList].sort()).toEqual([...exempt, "e2e-external-launch.mjs"].sort());
  });
});
