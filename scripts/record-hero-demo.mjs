/**
 * Deterministic frame-by-frame recorder for the landing page's interactive
 * DOM + SVG browser showcase (`site/index.html?record=1`).
 *
 * Uses the repository's already-installed Electron binary in hidden offscreen
 * mode (no visible window pops on desktop, no Playwright browser download) and
 * encodes palette-optimized GIFs (plus optional MP4 via `--mp4`) with ffmpeg:
 *
 *   pnpm demo:record                 # exports ZH + EN GIFs into docs/screenshots/
 *   pnpm demo:record -- --mp4        # also exports MP4 clips into release/
 *   pnpm demo:record -- --lang=zh    # single language only
 *   pnpm demo:record -- --audit=dir  # saves 4 keyframe PNGs for visual audit
 */
import { spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { electronPlatformArgs, resolveElectronBinary } from "./lib/e2e-electron.mjs";

const ROOT = resolve(".");
const SITE_DIR = resolve(ROOT, "site");
const OUT_DIR = resolve(ROOT, "docs", "screenshots");

const args = process.argv.slice(2);
const wantMp4 = args.includes("--mp4");
const langArg = args.find((a) => a.startsWith("--lang="))?.split("=")[1];
const auditDirArg = args.find((a) => a.startsWith("--audit="))?.split("=")[1];
const langs = langArg === "zh" || langArg === "en" ? [langArg] : ["zh", "en"];

const WIDTH = 960;
const HEIGHT = 616;
const FPS = 15;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function startSiteServer() {
  const version = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
  const indexHtml = readFileSync(join(SITE_DIR, "index.html"), "utf8").replaceAll(
    "__VERSION__",
    version,
  );
  return new Promise((resolveServer, rejectServer) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/" || url.pathname === "/index.html") {
        res.writeHead(200, { "content-type": MIME[".html"] });
        res.end(indexHtml);
        return;
      }
      const target = resolve(SITE_DIR, url.pathname.slice(1));
      if (!target.startsWith(SITE_DIR)) {
        res.writeHead(403).end("forbidden");
        return;
      }
      try {
        const body = readFileSync(target);
        res.writeHead(200, { "content-type": MIME[extname(target)] ?? "application/octet-stream" });
        res.end(body);
      } catch {
        res.writeHead(404).end("not found");
      }
    });
    server.on("error", rejectServer);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        rejectServer(new Error("failed to bind loopback port"));
        return;
      }
      resolveServer({ server, port: addr.port });
    });
  });
}

function runCommand(cmd, cmdArgs) {
  return new Promise((resolveCmd, rejectCmd) => {
    const child = spawn(cmd, cmdArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let stdout = "";
    child.stdout?.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr?.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", rejectCmd);
    child.on("close", (code) => {
      if (code === 0) resolveCmd({ stdout, stderr });
      else rejectCmd(new Error(`${cmd} exited ${code}:\n${stderr || stdout}`));
    });
  });
}

function buildElectronCaptureApp(workDir) {
  mkdirSync(workDir, { recursive: true });
  const pkgPath = join(workDir, "package.json");
  const mainPath = join(workDir, "main.cjs");
  writeFileSync(pkgPath, JSON.stringify({ name: "ensemble-demo-recorder", main: "main.cjs" }));
  writeFileSync(
    mainPath,
    `
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const config = JSON.parse(process.env.DEMO_RECORD_CONFIG);
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: config.width,
    height: config.height,
    show: false,
    useContentSize: true,
    frame: false,
    backgroundColor: "#0b0d10",
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.webContents.setFrameRate(60);

  for (const job of config.jobs) {
    fs.mkdirSync(job.framesDir, { recursive: true });
    await win.loadURL(job.url);
    await win.webContents.executeJavaScript(\`
      (async () => {
        if (document.fonts && document.fonts.ready) await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return window.__ensembleDemo ? window.__ensembleDemo.duration : 13.5;
      })()
    \`);
    const duration = await win.webContents.executeJavaScript(
      "window.__ensembleDemo ? window.__ensembleDemo.duration : 13.5"
    );
    const totalFrames = Math.round(duration * config.fps);
    for (let i = 0; i < totalFrames; i += 1) {
      const sec = i / config.fps;
      await win.webContents.executeJavaScript(\`
        new Promise((resolve) => {
          window.__ensembleDemo.seek(\${sec});
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        })
      \`);
      const image = await win.webContents.capturePage();
      const png = image.toPNG();
      const file = path.join(job.framesDir, "frame-" + String(i).padStart(4, "0") + ".png");
      fs.writeFileSync(file, png);
    }
    if (job.auditDir) {
      fs.mkdirSync(job.auditDir, { recursive: true });
      const auditPoints = [
        ["01-admin", 0.5],
        ["02-member", 2.0],
        ["03-split", 6.5],
        ["04-ai-mcp", 12.0],
      ];
      for (const [name, sec] of auditPoints) {
        await win.webContents.executeJavaScript(\`
          new Promise((resolve) => {
            window.__ensembleDemo.seek(\${sec});
            requestAnimationFrame(() => requestAnimationFrame(resolve));
          })
        \`);
        const image = await win.webContents.capturePage();
        fs.writeFileSync(path.join(job.auditDir, job.lang + "-" + name + ".png"), image.toPNG());
      }
    }
    console.log("CAPTURED " + job.lang + " " + totalFrames + " frames");
  }

  win.destroy();
  app.quit();
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
`,
  );
  return workDir;
}

async function encodeGif(framesDir, outPath) {
  const pattern = join(framesDir, "frame-%04d.png");
  const filter = `fps=${FPS},split[s0][s1];[s0]palettegen=max_colors=128:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`;
  await runCommand("ffmpeg", [
    "-y",
    "-framerate",
    String(FPS),
    "-i",
    pattern,
    "-lavfi",
    filter,
    "-loop",
    "0",
    outPath,
  ]);
}

async function encodeMp4(framesDir, outPath) {
  const pattern = join(framesDir, "frame-%04d.png");
  await runCommand("ffmpeg", [
    "-y",
    "-framerate",
    String(FPS),
    "-i",
    pattern,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "20",
    "-movflags",
    "+faststart",
    outPath,
  ]);
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const tempRoot = mkdtempSync(join(tmpdir(), "ensemble-demo-"));
  const { server, port } = await startSiteServer();

  try {
    const appDir = buildElectronCaptureApp(join(tempRoot, "app"));
    const jobs = langs.map((lang) => ({
      lang,
      url: `http://127.0.0.1:${port}/?record=1&lang=${lang}`,
      framesDir: join(tempRoot, `frames-${lang}`),
      ...(auditDirArg ? { auditDir: resolve(auditDirArg) } : {}),
    }));

    const electronBin = resolveElectronBinary();
    const electronArgs = [...electronPlatformArgs(), appDir];
    const env = {
      ...process.env,
      DEMO_RECORD_CONFIG: JSON.stringify({
        width: WIDTH,
        height: HEIGHT,
        fps: FPS,
        jobs,
      }),
    };
    delete env.ELECTRON_RUN_AS_NODE;

    await new Promise((resolveRun, rejectRun) => {
      const child = spawn(electronBin, electronArgs, { env, stdio: "inherit" });
      child.on("error", rejectRun);
      child.on("close", (code) => {
        if (code === 0) resolveRun();
        else rejectRun(new Error(`Electron recorder exited ${code}`));
      });
    });

    for (const job of jobs) {
      const gifName = job.lang === "zh" ? "hero-demo.gif" : "hero-demo-en.gif";
      const gifPath = join(OUT_DIR, gifName);
      await encodeGif(job.framesDir, gifPath);
      const kb = (statSync(gifPath).size / 1024).toFixed(1);
      console.log(`GIF ready: ${gifPath} (${kb} KB)`);

      if (wantMp4) {
        const mp4Dir = resolve(ROOT, "release");
        mkdirSync(mp4Dir, { recursive: true });
        const mp4Path = join(mp4Dir, job.lang === "zh" ? "hero-demo.mp4" : "hero-demo-en.mp4");
        await encodeMp4(job.framesDir, mp4Path);
        const mp4Kb = (statSync(mp4Path).size / 1024).toFixed(1);
        console.log(`MP4 ready: ${mp4Path} (${mp4Kb} KB)`);
      }
    }
  } finally {
    server.close();
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
