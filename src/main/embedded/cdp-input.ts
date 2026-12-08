import { buildPressHitExpression } from "@core/cdp/inspect";

/**
 * Where the press was about to land, read at press time.
 *
 * Produced by `clickAt` in the window between the pointer move and
 * `mousePressed` — the same instant Chromium resolves its own hit test — so it
 * is the trusted baseline for whether the click went to the target. `null` means
 * the page could not answer at that moment (a dialog up, a navigation mid-flight)
 * and the click was still dispatched; the caller then falls back to the
 * post-release read alone.
 */
export interface ClickPressHit {
  onTarget: boolean;
  tag?: string;
  text?: string;
}

/** Minimal transport surface needed by the shared CDP input dispatchers. */
export interface CdpCommandSender {
  send<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    options?: { timeoutMs?: number },
  ): Promise<T>;
  evaluate<T>(
    expression: string,
    options?: { awaitPromise?: boolean; timeoutMs?: number },
  ): Promise<T>;
}

/**
 * Editing commands carried on the keyDown for known modifier combinations.
 *
 * Keyed by `${modifiers}:${key}` — the same bit field the caller passes. These
 * run through the input pipeline (see the note in `dispatchPressWithModifiers`),
 * which is what makes the combination's effect visible to the IME commit that a
 * later `Input.insertText` performs. Kept to the combinations Chromium maps to
 * plain editing commands on every platform; anything else (browser-level
 * shortcuts, tab management) stays with the keydown's own default handling.
 */
export const EDIT_COMMANDS_BY_COMBO: Record<string, string[]> = {
  "2:a": ["selectAll"],
  "2:c": ["copy"],
  "2:x": ["cut"],
  "2:v": ["paste"],
  "2:z": ["undo"],
  "10:z": ["redo"],
};

/**
 * Chromium's modifier bit field, as the key each bit stands for.
 *
 * The numbers are the protocol's, not ours: `Input.dispatchKeyEvent` and
 * `Input.dispatchMouseEvent` both take this mask, so a click that holds Ctrl and
 * a keypress that holds Ctrl agree because they read from the same table. A
 * second copy of these values anywhere else would drift the moment one of them
 * was fixed.
 */
export const MODIFIER_KEYS: Array<{ mask: number; key: string; code: string; keyCode: number }> = [
  { mask: 1, key: "Alt", code: "AltLeft", keyCode: 18 },
  { mask: 2, key: "Control", code: "ControlLeft", keyCode: 17 },
  { mask: 4, key: "Meta", code: "MetaLeft", keyCode: 91 },
  { mask: 8, key: "Shift", code: "ShiftLeft", keyCode: 16 },
];

/**
 * Key names a flow may press.
 *
 * Kept next to the dispatcher rather than in `shared/` because the codes are
 * Chromium's, not the product's: a second copy elsewhere would drift.
 */
export const KEY_TABLE: Record<
  string,
  { key: string; code: string; keyCode: number; text?: string }
> = {
  Enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  Delete: { key: "Delete", code: "Delete", keyCode: 46 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  " ": { key: " ", code: "Space", keyCode: 32, text: " " },
};

/**
 * Puts files into a file input.
 *
 * The node id is resolved here rather than taken from the caller: `Runtime`
 * object ids belong to one execution context, and a navigation invalidates
 * them, so an id passed in from an earlier call is a coin flip. Resolving and
 * using it in the same command is the only ordering that cannot race.
 */
export async function dispatchSetFiles(
  sender: CdpCommandSender,
  selector: string,
  paths: string[],
): Promise<void> {
  const response = await sender.send<{ result?: { objectId?: string } }>("Runtime.evaluate", {
    expression: `document.querySelector(${JSON.stringify(selector)})`,
  });
  const objectId = response?.result?.objectId;
  if (!objectId) throw new Error(`找不到文件输入框：${selector}`);
  /*
   * `backendNodeId`, not `nodeId`: `DOM.requestNode` only answers for nodes the
   * DOM agent has already pushed to the client, which requires `DOM.enable`
   * and a document snapshot. `DOM.describeNode` resolves a remote object's node
   * directly, so it works on the first call and on every page.
   */
  const node = await sender.send<{ node?: { backendNodeId?: number } }>("DOM.describeNode", {
    objectId,
  });
  const backendNodeId = node?.node?.backendNodeId;
  if (!backendNodeId) throw new Error(`找不到文件输入框：${selector}`);
  await sender.send("DOM.setFileInputFiles", { files: paths, backendNodeId });
}

/**
 * Drags between two points with intermediate moves.
 *
 * The count is not arbitrary: sortable lists decide "dropped above or below"
 * from the last few moves, and a two-step drag reads as "teleported". Six moves
 * is enough for those handlers to see a direction while staying one round trip
 * per step — the whole drag is a few hundred milliseconds, which is also what a
 * person's drag looks like.
 */
export async function dispatchDragSequence(
  sender: CdpCommandSender,
  from: { x: number; y: number },
  to: { x: number; y: number },
  startMove?: () => Promise<void>,
): Promise<void> {
  if (startMove) {
    await startMove();
  } else {
    await sender.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x, y: from.y });
  }
  await sender.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: from.x,
    y: from.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  const steps = 6;
  for (let step = 1; step <= steps; step += 1) {
    const x = Math.round(from.x + ((to.x - from.x) * step) / steps);
    const y = Math.round(from.y + ((to.y - from.y) * step) / steps);
    // `buttons: 1` on every move is what makes it a drag rather than a hover:
    // HTML5 drag handlers and `dragover` only fire while a button is held.
    await sender.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
      button: "left",
      buttons: 1,
    });
  }
  await sender.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: to.x,
    y: to.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

/**
 * Answers the page's open JavaScript dialog.
 *
 * `Page.handleJavaScriptDialog` is the only way: the dialog lives in the
 * browser's own UI, so no key event reaches it and no `Runtime.evaluate` runs
 * while it is up (the page is blocked waiting for the answer). Passing
 * `promptText` on an `alert`/`confirm` is harmless; Chromium ignores it.
 */
export async function dispatchHandleDialog(
  sender: CdpCommandSender,
  accept: boolean,
  promptText?: string,
): Promise<void> {
  await sender.send(
    "Page.handleJavaScriptDialog",
    {
      accept,
      ...(promptText === undefined ? {} : { promptText }),
    },
    // Bounded, and shorter than the default ceiling: the command that *opened*
    // the dialog is still waiting for its reply, and Chromium answers one
    // session's commands in order — so this can queue behind that straggler.
    // An unbounded wait would report success after 30 seconds of nothing.
    { timeoutMs: 5_000 },
  );
}

/**
 * Moves to (x, y), captures the press-time hit target, and dispatches press/release.
 */
export async function dispatchClickSequence(
  sender: CdpCommandSender,
  x: number,
  y: number,
): Promise<ClickPressHit | null> {
  // A move first: Chromium resolves the hit target from the last pointer
  // position, so dispatching press/release at a spot the mouse never visited
  // can land on nothing and the page's own handler never runs.
  await sender.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
  /*
   * Read the hit at the instant the press is about to happen. After
   * `mouseReleased` a page that swaps its DOM in the click's handler makes the
   * read-back see the replacement element, which reported misses for clicks
   * that landed and worked. A read failure here must not cancel the click:
   * a dialog opening between the move and this evaluate leaves the press
   * perfectly valid, only unverifiable at press time.
   */
  let pressHit: ClickPressHit | null = null;
  try {
    pressHit = await sender.evaluate<ClickPressHit>(buildPressHitExpression(x, y));
  } catch {
    pressHit = null;
  }
  await sender.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x,
    y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await sender.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x,
    y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  return pressHit;
}

/**
 * Presses a key with modifiers held, in the order a person does it.
 *
 * Chromium derives the modifier state from which keys are down, so the mask on
 * the target event alone is not enough: the browser's own state would still say
 * nothing is held. Pressing the modifier keys first, then the target with the
 * mask, then releasing in reverse, is what makes `ctrlKey` / `shiftKey` true on
 * the keydown handlers that read them.
 *
 * Known editing combinations additionally carry `commands` on the keyDown so
 * the input pipeline (which the next `Input.insertText` IME commit reads from)
 * sees the editing action too.
 */
export async function dispatchPressWithModifiers(
  sender: CdpCommandSender,
  key: string,
  code: string,
  keyCode: number,
  modifiers: number,
): Promise<void> {
  const commands = EDIT_COMMANDS_BY_COMBO[`${modifiers}:${key}`];
  const held = MODIFIER_KEYS.filter((entry) => (modifiers & entry.mask) !== 0);
  for (const modifier of held) {
    await sender.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      key: modifier.key,
      code: modifier.code,
      windowsVirtualKeyCode: modifier.keyCode,
      nativeVirtualKeyCode: modifier.keyCode,
      modifiers,
    });
  }
  await sender.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
    modifiers,
    ...(commands ? { commands } : {}),
  });
  await sender.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
    modifiers,
  });
  for (const modifier of [...held].reverse()) {
    await sender.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: modifier.key,
      code: modifier.code,
      windowsVirtualKeyCode: modifier.keyCode,
      nativeVirtualKeyCode: modifier.keyCode,
      modifiers: modifiers & ~modifier.mask,
    });
  }
}

export async function dispatchKeyPress(
  sender: CdpCommandSender,
  key: string,
  code: string,
  keyCode: number,
): Promise<void> {
  await sender.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
  });
  await sender.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
  });
}

/**
 * Selects the focused field's contents using Chromium's `selectAll` editing command.
 */
export async function dispatchSelectAll(sender: CdpCommandSender): Promise<void> {
  await sender.send("Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "a",
    code: "KeyA",
    modifiers: 2,
    windowsVirtualKeyCode: 65,
    nativeVirtualKeyCode: 65,
    commands: ["selectAll"],
  });
  await sender.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "a",
    code: "KeyA",
    modifiers: 2,
    windowsVirtualKeyCode: 65,
    nativeVirtualKeyCode: 65,
  });
}

/**
 * Presses a key by its human name (Enter, Escape, Tab, …).
 *
 * `Input.dispatchKeyEvent` needs four fields that have to agree with each
 * other — key, code, virtual key code, and a text payload for keys that
 * produce one.
 */
export async function dispatchNamedKey(
  sender: CdpCommandSender,
  entry: { key: string; code: string; keyCode: number; text?: string },
): Promise<void> {
  await sender.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: entry.key,
    code: entry.code,
    windowsVirtualKeyCode: entry.keyCode,
    nativeVirtualKeyCode: entry.keyCode,
    ...(entry.text ? { text: entry.text, unmodifiedText: entry.text } : {}),
  });
  await sender.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: entry.key,
    code: entry.code,
    windowsVirtualKeyCode: entry.keyCode,
    nativeVirtualKeyCode: entry.keyCode,
  });
}
