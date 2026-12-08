/**
 * Exports an Ensemble declarative {@link Flow} into a standalone `@playwright/test`
 * TypeScript spec file.
 *
 * ## Why this lives in `core`
 *
 * Pure data-to-source translation with zero Electron dependency, so it can be
 * unit-tested directly in Node and shared by the GUI export button, MCP tools,
 * and future CLI commands.
 *
 * ## Security boundary
 *
 * Exported specs NEVER embed real passwords or secret parameters. `secret: true`
 * flow params and `login` steps read from environment variables (`process.env.*`)
 * so the resulting `.spec.ts` can be committed straight into a CI repository.
 */
import { DEVICE_PRESETS } from "@shared/embedded";
import {
  type Flow,
  type FlowParam,
  type FlowStep,
  type FlowTarget,
  flowFilePaths,
} from "@shared/flows";

export interface PlaywrightExportOptions {
  /** Base URL of the site this flow belongs to (used to resolve relative URLs). */
  baseUrl?: string;
  /** Optional site display name for header comments. */
  siteName?: string;
}

const INTERPOLATION_RE = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

/** Builds a safe `.spec.ts` filename from a flow's display name. */
export function playwrightSpecFilename(flowName: string): string {
  const slug = flowName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "ensemble-flow"}.spec.ts`;
}

/** Converts a flow parameter name to an uppercase environment variable name. */
function envVarName(name: string): string {
  const clean = name
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  return `ENSEMBLE_${clean || "PARAM"}`;
}

/** Lists every environment variable referenced by the exported spec (secrets & login). */
export function playwrightEnvVars(flow: Flow): string[] {
  const names = new Set<string>();
  for (const param of flow.params) {
    names.add(envVarName(param.name));
  }
  if (flow.steps.some((step) => step.action === "login")) {
    names.add("ENSEMBLE_USERNAME");
    names.add("ENSEMBLE_PASSWORD");
  }
  return [...names];
}

/** Emits a JS string literal or template literal resolving `{{var}}` placeholders against `vars`. */
function exprForText(raw: string): string {
  if (!INTERPOLATION_RE.test(raw)) {
    INTERPOLATION_RE.lastIndex = 0;
    return JSON.stringify(raw);
  }
  INTERPOLATION_RE.lastIndex = 0;
  let out = "`";
  let last = 0;
  for (const match of raw.matchAll(INTERPOLATION_RE)) {
    const start = match.index ?? 0;
    if (start > last) out += escapeTemplateChunk(raw.slice(last, start));
    const key = match[1]!;
    out += `\${vars[${JSON.stringify(key)}] ?? ""}`;
    last = start + match[0].length;
  }
  if (last < raw.length) out += escapeTemplateChunk(raw.slice(last));
  out += "`";
  return out;
}

function escapeTemplateChunk(chunk: string): string {
  return chunk.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
}

function resolveUrlExpr(rawUrl: string, baseUrl?: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return exprForText(baseUrl || "/");
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("{{")) {
    return exprForText(trimmed);
  }
  if (!baseUrl) return exprForText(trimmed);
  const base = baseUrl.replace(/\/+$/, "");
  const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return exprForText(`${base}${path}`);
}

/** Builds a Playwright locator expression matching Ensemble's locator precedence. */
export function playwrightLocatorExpr(target: FlowTarget): string {
  let base: string;
  if (target.selector) {
    base = `page.locator(${exprForText(target.selector)})`;
  } else if (target.label) {
    base = target.exact
      ? `page.getByLabel(${exprForText(target.label)}, { exact: true })`
      : `page.getByLabel(${exprForText(target.label)})`;
  } else if (target.role) {
    const opts: string[] = [];
    if (target.text) opts.push(`name: ${exprForText(target.text)}`);
    if (target.exact) opts.push("exact: true");
    base =
      opts.length > 0
        ? `page.getByRole(${JSON.stringify(target.role)} as never, { ${opts.join(", ")} })`
        : `page.getByRole(${JSON.stringify(target.role)} as never)`;
  } else if (target.text) {
    base = target.exact
      ? `page.getByText(${exprForText(target.text)}, { exact: true })`
      : `page.getByText(${exprForText(target.text)})`;
  } else {
    base = `page.locator("body")`;
  }

  if (target.nth === undefined) return base;
  if (target.nth === 0) return `${base}.first()`;
  if (target.nth === -1) return `${base}.last()`;
  return `${base}.nth(${target.nth})`;
}

function endpointLocatorExpr(step: FlowStep, end: "from" | "to"): string {
  const selector = end === "from" ? step.fromSelector : step.toSelector;
  const text = end === "from" ? step.fromText : step.toText;
  if (selector) return `page.locator(${exprForText(selector)})`;
  if (text) return `page.getByText(${exprForText(text)})`;
  return `page.locator("body")`;
}

function hasTarget(step: FlowStep): boolean {
  return Boolean(step.selector || step.label || step.text || step.role);
}

function emitVarsInit(params: FlowParam[]): string[] {
  if (params.length === 0) return ["  const vars: Record<string, string> = {};"];
  const lines = ["  const vars: Record<string, string> = {"];
  for (const param of params) {
    const env = envVarName(param.name);
    const fallback = param.secret ? "" : (param.default ?? "");
    const comment = param.secret ? " // secret: supply via environment variable" : "";
    lines.push(
      `    ${JSON.stringify(param.name)}: process.env.${env} ?? ${JSON.stringify(fallback)},${comment}`,
    );
  }
  lines.push("  };");
  return lines;
}

function emitStepLines(
  step: FlowStep,
  options: { baseUrl?: string; usesCdp: { value: boolean } },
): string[] {
  const loc = playwrightLocatorExpr(step);
  const timeoutOpt = step.timeoutMs !== undefined ? `{ timeout: ${step.timeoutMs} }` : "";

  switch (step.action) {
    case "navigate":
      return [`await page.goto(${resolveUrlExpr(step.url ?? "", options.baseUrl)});`];
    case "back":
      return ["await page.goBack();"];
    case "forward":
      return ["await page.goForward();"];
    case "reload":
      return ["await page.reload();"];
    case "click":
      return [`await ${loc}.click();`];
    case "hover":
      return [`await ${loc}.hover();`];
    case "fill":
      return [`await ${loc}.fill(${exprForText(step.value ?? "")});`];
    case "type": {
      const lines = [`await ${loc}.pressSequentially(${exprForText(step.value ?? "")});`];
      if (step.submit) lines.push(`await ${loc}.press("Enter");`);
      return lines;
    }
    case "select":
      return [`await ${loc}.selectOption({ label: ${exprForText(step.option ?? "")} });`];
    case "press":
      return [`await page.keyboard.press(${exprForText((step.key ?? "").trim())});`];
    case "check":
      return step.checked === false ? [`await ${loc}.uncheck();`] : [`await ${loc}.check();`];
    case "setFiles": {
      const paths = flowFilePaths(step.value);
      const list = paths.map((item) => exprForText(item)).join(", ");
      return [`await ${loc}.setInputFiles([${list}]);`];
    }
    case "drag":
      return [
        `await ${endpointLocatorExpr(step, "from")}.dragTo(${endpointLocatorExpr(step, "to")});`,
      ];
    case "scroll": {
      const lines: string[] = [];
      if (hasTarget(step)) lines.push(`await ${loc}.scrollIntoViewIfNeeded();`);
      if (step.deltaX !== undefined || step.deltaY !== undefined) {
        lines.push(`await page.mouse.wheel(${step.deltaX ?? 0}, ${step.deltaY ?? 0});`);
      }
      return lines.length > 0 ? lines : ["await page.mouse.wheel(0, 300);"];
    }
    case "dialog": {
      const accept = step.accept !== false;
      const action = accept
        ? step.value !== undefined
          ? `dialog.accept(${exprForText(step.value)})`
          : "dialog.accept()"
        : "dialog.dismiss()";
      return [
        `// Note: in Playwright, register page.once("dialog", ...) BEFORE the action that triggers it.`,
        `page.once("dialog", (dialog) => void ${action});`,
      ];
    }
    case "wait": {
      const cond = step.condition ?? "visible";
      switch (cond) {
        case "visible":
          return [
            timeoutOpt
              ? `await expect(${loc}).toBeVisible(${timeoutOpt});`
              : `await expect(${loc}).toBeVisible();`,
          ];
        case "hidden":
          return [
            timeoutOpt
              ? `await expect(${loc}).toBeHidden(${timeoutOpt});`
              : `await expect(${loc}).toBeHidden();`,
          ];
        case "text":
          return [
            timeoutOpt
              ? `await expect(page.getByText(${exprForText(step.expect ?? "")})).toBeVisible(${timeoutOpt});`
              : `await expect(page.getByText(${exprForText(step.expect ?? "")})).toBeVisible();`,
          ];
        case "url": {
          const urlTarget = exprForText(step.expect ?? "");
          return [
            timeoutOpt
              ? `await page.waitForURL((u) => u.href.includes(${urlTarget}), ${timeoutOpt});`
              : `await page.waitForURL((u) => u.href.includes(${urlTarget}));`,
          ];
        }
        case "value":
          return [
            timeoutOpt
              ? `await expect(${loc}).toHaveValue(${exprForText(step.expect ?? "")}, ${timeoutOpt});`
              : `await expect(${loc}).toHaveValue(${exprForText(step.expect ?? "")});`,
          ];
        case "network-idle":
          return [
            timeoutOpt
              ? `await page.waitForLoadState("networkidle", ${timeoutOpt});`
              : `await page.waitForLoadState("networkidle");`,
          ];
        case "load":
          return [
            timeoutOpt
              ? `await page.waitForLoadState("load", ${timeoutOpt});`
              : `await page.waitForLoadState("load");`,
          ];
        case "response": {
          const checks: string[] = [];
          if (step.expect) checks.push(`res.url().includes(${exprForText(step.expect)})`);
          if (step.status !== undefined) checks.push(`res.status() === ${step.status}`);
          const pred = checks.length > 0 ? checks.join(" && ") : "res.ok()";
          return [
            timeoutOpt
              ? `await page.waitForResponse((res) => ${pred}, ${timeoutOpt});`
              : `await page.waitForResponse((res) => ${pred});`,
          ];
        }
      }
      return [];
    }
    case "read": {
      const readExpr = `((await ${loc}.innerText()).trim())`;
      return step.as
        ? [`vars[${JSON.stringify(step.as)}] = ${readExpr};`]
        : [`await ${loc}.innerText();`];
    }
    case "readAttr": {
      const attr = (step.value ?? "").split(",")[0]?.trim();
      const expr = attr
        ? `(await ${loc}.getAttribute(${JSON.stringify(attr)})) ?? ""`
        : `await ${loc}.inputValue()`;
      return step.as
        ? [`vars[${JSON.stringify(step.as)}] = ${expr};`]
        : [`await ${loc}.${attr ? `getAttribute(${JSON.stringify(attr)})` : "inputValue()"};`];
    }
    case "readConsole":
      return [`// Ensemble readConsole: attach page.on("console", ...) at test start if needed.`];
    case "readRequests":
      return [`// Ensemble readRequests: attach page.on("response", ...) at test start if needed.`];
    case "snapshot":
      return [
        step.as
          ? `vars[${JSON.stringify(step.as)}] = await page.locator("body").ariaSnapshot();`
          : `await page.locator("body").ariaSnapshot();`,
      ];
    case "screenshot": {
      const file = `${step.as || "screenshot"}.png`;
      const call = hasTarget(step)
        ? `await ${loc}.screenshot({ path: ${JSON.stringify(file)} });`
        : `await page.screenshot({ path: ${JSON.stringify(file)} });`;
      return step.as
        ? [call, `vars[${JSON.stringify(step.as)}] = ${JSON.stringify(file)};`]
        : [call];
    }
    case "evaluate": {
      const body = (step.value ?? "").trim() || "undefined";
      const call = `await page.evaluate(() => (${body}))`;
      return step.as ? [`vars[${JSON.stringify(step.as)}] = String(${call} ?? "");`] : [`${call};`];
    }
    case "viewport": {
      if (step.width !== undefined && step.height !== undefined) {
        return [`await page.setViewportSize({ width: ${step.width}, height: ${step.height} });`];
      }
      return ["// Reset viewport to default (configure in playwright.config.ts)."];
    }
    case "device": {
      const name = step.value?.trim() ?? "";
      const preset = DEVICE_PRESETS.find((item) => item.name === name);
      if (preset) {
        return [
          `// Device preset: ${preset.name}`,
          `await page.setViewportSize({ width: ${preset.width}, height: ${preset.height} });`,
        ];
      }
      return [`// Device preset: ${name || "clear"}`];
    }
    case "emulation":
      return [`// Environment emulation: ${step.value ?? "{}"}`];
    case "login":
      return [
        "// Ensemble login step: credentials are never exported into test source.",
        "// Use Playwright storageState or supply ENSEMBLE_USERNAME / ENSEMBLE_PASSWORD in CI.",
        `// await page.getByLabel("Username").fill(process.env.ENSEMBLE_USERNAME ?? "");`,
        `// await page.getByLabel("Password").fill(process.env.ENSEMBLE_PASSWORD ?? "");`,
      ];
    case "script": {
      const body = (step.value ?? "").trim();
      const indented = body
        .split(/\r?\n/)
        .map((line) => `  ${line}`)
        .join("\n");
      const lines = ["// Orchestration script step", "const scriptResult = await (async () => {"];
      if (indented) lines.push(indented);
      lines.push("})();");
      if (step.as) lines.push(`vars[${JSON.stringify(step.as)}] = String(scriptResult ?? "");`);
      return lines;
    }
    case "cdp": {
      options.usesCdp.value = true;
      const method = JSON.stringify((step.method ?? "").trim());
      const params = JSON.stringify(step.params ?? {});
      return [`await cdp.send(${method} as never, ${params});`];
    }
  }
}

/**
 * Generates a standalone Playwright `@playwright/test` spec for a saved Flow.
 */
export function exportFlowToPlaywright(flow: Flow, options: PlaywrightExportOptions = {}): string {
  const usesCdp = { value: false };
  const stepBlocks: string[] = [];

  for (let i = 0; i < flow.steps.length; i += 1) {
    const step = flow.steps[i]!;
    const heading = step.note?.trim()
      ? `// Step ${i + 1}: ${step.note.trim()}`
      : `// Step ${i + 1}: ${step.action}`;
    const rawLines = emitStepLines(step, { baseUrl: options.baseUrl, usesCdp });
    if (step.optional) {
      stepBlocks.push(
        [
          `  ${heading} (optional)`,
          "  try {",
          ...rawLines.map((line) => `    ${line}`),
          "  } catch {",
          "    // optional step",
          "  }",
        ].join("\n"),
      );
    } else {
      stepBlocks.push([`  ${heading}`, ...rawLines.map((line) => `  ${line}`)].join("\n"));
    }
  }

  const header: string[] = [
    `// Generated by Ensemble from flow: ${flow.name}`,
    ...(options.siteName ? [`// Site: ${options.siteName}`] : []),
    ...(flow.description ? [`// ${flow.description}`] : []),
    'import { expect, test } from "@playwright/test";',
    "",
    `test(${JSON.stringify(flow.name)}, async ({ page }) => {`,
    ...emitVarsInit(flow.params),
    ...(usesCdp.value ? ["  const cdp = await page.context().newCDPSession(page);"] : []),
    "",
  ];

  return `${header.join("\n")}${stepBlocks.join("\n\n")}\n});\n`;
}
