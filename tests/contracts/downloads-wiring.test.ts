import { describe, expect, it } from "vitest";
import { readSource, readTreeSources } from "./_helpers";

const browser = readTreeSources("src/main/embedded", [".ts"]);
const downloads = readSource("src/main/downloads.ts");
const main = readTreeSources("src/main", [".ts"]);

describe("download wiring contract", () => {
  it("hooks every session the embedded surface configures", () => {
    // Downloads are session state: a partition that is configured but never
    // handed to the manager downloads without appearing anywhere.
    expect(browser).toMatch(/(?:this|store|host)\.options\.onSessionReady\?\.\(target\)/);
    expect(downloads).toMatch(/"will-download"/);
  });

  it("keeps one manager in the main process, not one per surface", () => {
    // The list has to survive the browser being closed and reopened, so it
    // cannot live inside EmbeddedBrowser.
    expect(main).toMatch(/const downloads = new DownloadManager\(broadcastDownloads\)/);
    expect(main).toMatch(/onSessionReady: \(ses\) => downloads\.attach\(ses\)/);
  });

  it("routes every toolbar action through one IPC call", () => {
    expect(main).toMatch(/handle\(IPC\.downloadsAct/);
    expect(main).toMatch(/shell\.openPath/);
    expect(main).toMatch(/shell\.showItemInFolder/);
  });
});
