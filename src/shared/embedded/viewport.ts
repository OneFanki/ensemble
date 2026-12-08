import type { EmbeddedDevice, EmbeddedViewport, StageRect } from "./types";

/**
 * Zoom levels a Ctrl +/- step moves through, in percent.
 *
 * Mirrors Chrome's list so two keystrokes land on the same factor a real browser
 * would pick, rather than drifting through arbitrary percentages.
 */
export const ZOOM_STEPS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200] as const;

/**
 * Index of the step next to `percent` in `direction`.
 *
 * A value between steps (for example after the default setting changed) snaps to
 * the neighbouring step instead of skipping one, so a single keystroke always
 * produces a visible change.
 */
export function neighborZoomStep(percent: number, direction: "in" | "out"): number {
  if (direction === "in") {
    const index = ZOOM_STEPS.findIndex((step) => step > percent);
    return index < 0 ? ZOOM_STEPS.length - 1 : index;
  }
  for (let index = ZOOM_STEPS.length - 1; index >= 0; index -= 1) {
    const step = ZOOM_STEPS[index];
    if (step !== undefined && step < percent) return index;
  }
  return 0;
}

/** Default clamp used by both the setting and the per-page override. */
export function clampZoom(percent: number): number {
  if (!Number.isFinite(percent)) return 100;
  return Math.min(200, Math.max(50, Math.round(percent)));
}

/** The narrowest real device width; below 320 nothing renders meaningfully. */
export const VIEWPORT_MIN = 320;
/** 4K is the widest screen worth simulating. */
export const VIEWPORT_MAX_WIDTH = 3840;
export const VIEWPORT_MAX_HEIGHT = 2160;

/**
 * Common devices and desktop sizes, ordered small → large. These are the menu's
 * one-tap answers; anything else goes through the custom input.
 *
 * These are **viewports**, not devices: they change how big the page thinks it
 * is and nothing else. The page still sees a desktop browser — no touch, desktop
 * UA, `pointer: fine`. `DEVICE_PRESETS` below is the other half.
 */
export const VIEWPORT_PRESETS: Array<EmbeddedViewport & { name: string }> = [
  { name: "320 × 640", width: 320, height: 640 },
  { name: "390 × 844", width: 390, height: 844 },
  { name: "768 × 1024", width: 768, height: 1024 },
  { name: "1024 × 768", width: 1024, height: 768 },
  { name: "1280 × 720", width: 1280, height: 720 },
  { name: "1366 × 768", width: 1366, height: 768 },
  { name: "1920 × 1080", width: 1920, height: 1080 },
];

/**
 * Desktop sizes worth one click in the device panel's desktop mode.
 *
 * They are plain viewports: no touch, no UA. The list is short because a desktop
 * test is almost always "does this layout hold at the width we ship", and the
 * custom row covers everything else.
 */
export const DESKTOP_RESOLUTIONS: Array<EmbeddedViewport & { name: string }> = [
  { name: "1024 × 768", width: 1024, height: 768 },
  { name: "1280 × 720", width: 1280, height: 720 },
  { name: "1366 × 768", width: 1366, height: 768 },
  { name: "1440 × 900", width: 1440, height: 900 },
  { name: "1920 × 1080", width: 1920, height: 1080 },
];

/**
 * Devices worth one click.
 *
 * Sizes are the CSS-pixel viewports Chrome's own device list uses, so a layout
 * checked here matches what the same page shows in Chrome's responsive mode.
 * The list is short on purpose: every entry is a claim about a device somebody
 * actually opens this app to test, and a long list makes the menu unusable.
 */
export const DEVICE_PRESETS: EmbeddedDevice[] = [
  {
    name: "iPhone 15",
    width: 393,
    height: 852,
    dpr: 3,
    touch: true,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  },
  {
    name: "iPhone SE",
    width: 375,
    height: 667,
    dpr: 2,
    touch: true,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1",
  },
  {
    name: "Pixel 8",
    width: 412,
    height: 915,
    dpr: 2.625,
    touch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  },
  {
    name: "Galaxy S24",
    width: 360,
    height: 780,
    dpr: 3,
    touch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  },
  {
    name: "iPad mini",
    width: 744,
    height: 1133,
    dpr: 2,
    touch: true,
    userAgent:
      "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  },
];

/** Device pixel ratios a browser will actually report; outside this is a typo. */
export const DEVICE_DPR_MIN = 1;
export const DEVICE_DPR_MAX = 5;

/**
 * Rejects a hand-typed device the same way `normalizeViewportSize` rejects a
 * size: a wrong value is reported, never silently corrected.
 *
 * The UA is capped rather than validated — there is no such thing as an invalid
 * UA string, only one too long to be worth storing, and a device with junk in
 * that field is harmless (a site simply treats it as unknown).
 */
export function normalizeDevice(input: {
  width: unknown;
  height: unknown;
  dpr: unknown;
  touch: unknown;
  userAgent?: unknown;
  name?: unknown;
}): EmbeddedDevice | undefined {
  const size = normalizeViewportSize(input.width, input.height);
  if (!size) return undefined;
  const dpr = typeof input.dpr === "number" ? input.dpr : Number(input.dpr);
  if (!Number.isFinite(dpr) || dpr < DEVICE_DPR_MIN || dpr > DEVICE_DPR_MAX) return undefined;
  const userAgent =
    typeof input.userAgent === "string" && input.userAgent.trim()
      ? input.userAgent.trim().slice(0, 400)
      : undefined;
  const name =
    typeof input.name === "string" && input.name.trim()
      ? input.name.trim().slice(0, 80)
      : undefined;
  return {
    ...size,
    dpr: Math.round(dpr * 1000) / 1000,
    touch: input.touch === true,
    ...(userAgent ? { userAgent } : {}),
    ...(name ? { name } : {}),
  };
}

/**
 * Rejects anything that is not a whole number inside the supported range.
 * Silent clamping would hide a fat-fingered width, so callers get `undefined`
 * and report the usable range instead.
 */
export function normalizeViewportSize(
  width: unknown,
  height: unknown,
): EmbeddedViewport | undefined {
  const ok = (value: unknown, max: number): value is number =>
    typeof value === "number" && Number.isInteger(value) && value >= VIEWPORT_MIN && value <= max;
  if (!ok(width, VIEWPORT_MAX_WIDTH) || !ok(height, VIEWPORT_MAX_HEIGHT)) return undefined;
  return { width, height };
}

/**
 * The rect a fixed-viewport page occupies inside its cell: scaled down to fit
 * (never up), centred, plus the scale to apply as the page's zoom factor so the
 * CSS viewport stays exactly the requested size.
 *
 * With bounds `w·f × h·f` and zoom `f`, the page lays out at
 * `bounds / zoom = w × h` — the scripts and stylesheets see the real target,
 * the user sees a proportionally scaled preview of it.
 */
export function viewportFitRect(
  cell: StageRect,
  size: EmbeddedViewport,
): { rect: StageRect; scale: number } {
  const scale = Math.min(1, cell.width / size.width, cell.height / size.height);
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));
  return {
    rect: {
      x: cell.x + Math.round((cell.width - width) / 2),
      y: cell.y + Math.round((cell.height - height) / 2),
      width,
      height,
    },
    scale,
  };
}

/** Which edge of the page frame a drag started on. */
export type PageResizeEdge = "e" | "s" | "se";

export interface PageResizeStep {
  /** The size the page should be set to. */
  width: number;
  height: number;
  /** The scale the page will actually be fitted at in that size. */
  scale: number;
  /** Where the page will be drawn, centred on the box it started in. */
  rect: StageRect;
}

/**
 * Converts a pointer drag on a page's edge into a new fixed viewport size.
 *
 * Two things make this more than a subtraction:
 *
 * - **The page is centred.** Moving the right edge 10px right makes the page
 *   20px wider because both edges move; the edge under the pointer is what must
 *   stay put, not the page's origin.
 * - **A page larger than its cell is fitted down.** That is why the size is
 *   capped at what still fits at the scale the gesture started with: past that
 *   point the fit would shrink the page while the pointer keeps moving, so the
 *   edge would slide out from under the pointer and the page would visibly get
 *   smaller in the axis that was not dragged. The frame would then outline a
 *   rectangle the page does not occupy.
 *
 * Shrinking is not capped the same way. Once the page fits entirely, the scale
 * rises back towards 1 and the page grows into the freed space; using the new
 * scale for the returned rect keeps the frame on the page instead of leaving it
 * wherever the old scale would have put it.
 */
export function resizePageToPointer(
  gesture: {
    size: EmbeddedViewport;
    /** The fitted page rect when the drag started. */
    rect: StageRect;
    /** The box the page is fitted into. */
    cell: StageRect;
    /** Pointer position when the drag started, in the same space as `rect`. */
    pointer: { x: number; y: number };
  },
  edge: PageResizeEdge,
  pointer: { x: number; y: number },
): PageResizeStep {
  const { size, rect, cell } = gesture;
  const startScale = Math.min(1, cell.width / size.width, cell.height / size.height);
  const scale = startScale > 0 && Number.isFinite(startScale) ? startScale : 1;
  const centreX = rect.x + rect.width / 2;
  const centreY = rect.y + rect.height / 2;
  const edgeX = rect.x + rect.width;
  const edgeY = rect.y + rect.height;
  const deltaX = pointer.x - gesture.pointer.x;
  const deltaY = pointer.y - gesture.pointer.y;

  // The largest size that still fits at the starting scale. Rounding down is
  // deliberate: one extra CSS pixel can push the fit over the cell and change
  // the scale, which is the jump this function exists to prevent. The epsilon
  // keeps `cell.height / (cell.height / size.height)` from flooring to one less
  // than the size already on screen.
  const limitWidth = Math.max(
    VIEWPORT_MIN,
    Math.min(VIEWPORT_MAX_WIDTH, Math.floor(cell.width / scale + 1e-6)),
  );
  const limitHeight = Math.max(
    VIEWPORT_MIN,
    Math.min(VIEWPORT_MAX_HEIGHT, Math.floor(cell.height / scale + 1e-6)),
  );

  let width = size.width;
  let height = size.height;
  if (edge === "e" || edge === "se") {
    const wanted = ((edgeX + deltaX - centreX) * 2) / scale;
    width = Math.min(limitWidth, Math.max(VIEWPORT_MIN, Math.round(wanted)));
  }
  if (edge === "s" || edge === "se") {
    const wanted = ((edgeY + deltaY - centreY) * 2) / scale;
    height = Math.min(limitHeight, Math.max(VIEWPORT_MIN, Math.round(wanted)));
  }

  const fitted = Math.min(1, cell.width / width, cell.height / height);
  const nextScale = fitted > 0 && Number.isFinite(fitted) ? fitted : scale;
  const displayWidth = Math.max(1, Math.round(width * nextScale));
  const displayHeight = Math.max(1, Math.round(height * nextScale));
  return {
    width,
    height,
    scale: nextScale,
    rect: {
      x: Math.round(centreX - displayWidth / 2),
      y: Math.round(centreY - displayHeight / 2),
      width: displayWidth,
      height: displayHeight,
    },
  };
}

/**
 * Whether the system pointer is over one page's visible rectangle.
 *
 * This decides when Chromium's mouse-to-touch conversion may run. That
 * conversion installs a window-level touch cursor, so "inside" has to be exact:
 * a page's rect is stage-relative while the pointer and the window are in screen
 * space, and the stage's own origin has to be added before comparing them.
 *
 * The far edges are half-open so two adjacent pages cannot both claim a pointer
 * sitting exactly on their shared boundary.
 */
export function pointerInsidePage(
  pointer: { x: number; y: number },
  contentOrigin: { x: number; y: number },
  stage: StageRect,
  page: StageRect,
): boolean {
  const windowX = pointer.x - contentOrigin.x;
  const windowY = pointer.y - contentOrigin.y;
  const left = stage.x + page.x;
  const top = stage.y + page.y;
  return (
    windowX >= left && windowX < left + page.width && windowY >= top && windowY < top + page.height
  );
}
