import { describe, expect, it } from "vitest";
import { readSource, readTreeSources } from "./_helpers";

const main = readTreeSources("src/main", [".ts"]);
const headless = readSource("src/core/launch/headless.ts");

describe("platform guards", () => {
  it("waits for the async clipboard write before arming the clear timer", () => {
    // Electron 45's clipboard is promise-based (W3C model); a fire-and-forget
    // write can still be in flight when the 30s clear compares against it.
    expect(main).toContain("await clipboard.writeText(password)");
    expect(main).toContain("clipboard.readText().then((current) =>");
  });

  it("only reaches for taskkill on Windows", () => {
    // Spawning it elsewhere raises an async ENOENT that try/catch cannot see.
    expect(headless).toMatch(/process\.platform === "win32"[\s\S]{0,240}taskkill/);
  });
});
