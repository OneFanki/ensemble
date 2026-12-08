import { z } from "zod";
import {
  PERF_SAMPLE_INTERVAL_MAX_MS,
  PERF_SAMPLE_INTERVAL_MIN_MS,
  PERF_WINDOW_MAX_MS,
  PERF_WINDOW_MIN_MS,
} from "./embedded";
import { LOCALE_SETTINGS } from "./locale";
import { FLOW_ACTIONS, FLOW_SCRIPT_MAX_CHARS, WAIT_CONDITIONS } from "./flows";

const httpUrl = z
  .string()
  .trim()
  .min(1)
  .refine((value) => /^https?:\/\/[^\s]+$/i.test(value), "必须是 http(s) 地址");

const pathValue = z
  .string()
  .trim()
  .refine((value) => value === "" || value.startsWith("/"), "路径必须以 / 开头");

const localPath = z.string().trim().startsWith("/");

const loginFieldSchema = z.object({
  label: z.string().trim().max(60),
  value: z.string().trim().max(200),
});

const slotRectSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().min(0.05).max(1),
    height: z.number().min(0.05).max(1),
  })
  .refine((slot) => slot.x + slot.width <= 1.001 && slot.y + slot.height <= 1.001, {
    message: "窗口必须落在屏幕范围内",
  });

export const siteDraftSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(80),
  baseUrl: httpUrl,
  loginPath: localPath,
  authCheckPath: pathValue.optional(),
  /** Body substring that reads as "signed out" on a 200 response. */
  authCheckSignedOut: z.string().trim().min(1).max(200).optional(),
  /** localStorage key that holds the session token, for header-token sites. */
  authTokenKey: z.string().trim().min(1).max(120).optional(),
  /** Header name the token is sent as; defaults to "token". */
  authTokenHeader: z.string().trim().min(1).max(60).optional(),
  defaultEngineId: z.string().optional(),
  autoSubmit: z.boolean().optional(),
  // Capped so a paste of the wrong thing cannot be stored as a "password"; no
  // minimum, because a site may genuinely use a short one.
  password: z.string().max(512).optional(),
  clearSitePassword: z.boolean().optional(),
});

export const identityDraftSchema = z.object({
  id: z.string().optional(),
  siteId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  username: z.string().trim().min(1).max(200),
  role: z.string().trim().min(1).max(60),
  color: z.enum(["amber", "teal", "violet", "rose", "blue", "slate"]),
  engineId: z.string().optional(),
  startPath: pathValue.optional(),
  passwordMode: z.enum(["inherit", "custom", "reference"]),
  credentialFrom: z.string().min(1).optional(),
  password: z.string().max(500).optional(),
  captureToken: z.string().min(1).max(80).optional(),
  extraFields: z.array(loginFieldSchema).max(6).optional(),
  note: z.string().max(1000).optional(),
});

export const viewDraftSchema = z.object({
  id: z.string().optional(),
  siteId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  identityIds: z.array(z.string().min(1)).min(1).max(8),
  layoutId: z.string().min(1).max(64),
  slotAssignments: z.record(z.string(), z.number().int().min(0).max(15)),
  paths: z.record(z.string(), pathValue),
});

export const layoutPresetDraftSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(60),
  slots: z.array(slotRectSchema).min(1).max(12),
});

const flowTargetShape = {
  selector: z.string().max(500).optional(),
  label: z.string().max(120).optional(),
  text: z.string().max(200).optional(),
  role: z.string().max(40).optional(),
  exact: z.boolean().optional(),
  nth: z.number().int().min(-50).max(50).optional(),
};

/**
 * One flow step.
 *
 * The shape is deliberately flat: a discriminated union of thirty variants
 * would read better in code and be worse for the one consumer that matters — a
 * model writing these steps from a tool schema. Every field is optional here and
 * the cross-field rules live in `validateFlow`, so a missing `value` produces
 * "第 2 步（fill）需要 value" instead of a zod path nobody can act on.
 */
export const flowStepSchema = z.object({
  // Derived from the one list, not repeated: a step type added to FLOW_ACTIONS
  // and forgotten here is rejected with a zod message no caller can act on.
  action: z.enum(FLOW_ACTIONS),
  ...flowTargetShape,
  note: z.string().max(200).optional(),
  /*
   * The script step's body is the largest thing that lands in `value`. This
   * schema is only the transport bound against abuse — deliberately wider
   * than the business cap (`FLOW_SCRIPT_MAX_CHARS`), because zod's refusal is
   * a JSON path nobody can act on, while `validateFlow` names the step and
   * the overshoot in words the caller can fix. MCP callers hit the same
   * `validateFlow`, so both surfaces get the readable message first.
   */
  value: z.string().max(FLOW_SCRIPT_MAX_CHARS * 2).optional(),
  url: z.string().max(2000).optional(),
  option: z.string().max(200).optional(),
  key: z.string().max(40).optional(),
  condition: z.enum(WAIT_CONDITIONS).optional(),
  expect: z.string().max(500).optional(),
  status: z.number().int().min(100).max(599).optional(),
  timeoutMs: z.number().int().min(100).max(600_000).optional(),
  optional: z.boolean().optional(),
  // `read` 的结果与 `script` 的返回值都落在这里。
  as: z.string().max(60).optional(),
  deltaX: z.number().int().min(-100_000).max(100_000).optional(),
  deltaY: z.number().int().min(-100_000).max(100_000).optional(),
  checked: z.boolean().optional(),
  // `drag` 的两个端点，字段名与 MCP 的 `drag_browser_element` 一致。
  fromSelector: z.string().max(500).optional(),
  fromText: z.string().max(200).optional(),
  toSelector: z.string().max(500).optional(),
  toText: z.string().max(200).optional(),
  accept: z.boolean().optional(),
  ignoreCache: z.boolean().optional(),
  width: z.number().int().min(320).max(3840).optional(),
  height: z.number().int().min(320).max(2160).optional(),
  submit: z.boolean().optional(),
  /**
   * Raw CDP escape hatch; see `FLOW_ACTIONS` for why it is a separate tier.
   *
   * `params` is `unknown` on purpose: the protocol decides each field's shape,
   * and a schema here would be a second, wrong copy of it. The tier check at run
   * time is what constrains which commands these can reach.
   */
  method: z.string().trim().max(80).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});

export const flowParamSchema = z.object({
  name: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(80),
  required: z.boolean().optional(),
  secret: z.boolean().optional(),
  default: z.string().max(2000).optional(),
  description: z.string().max(300).optional(),
});

export const flowDraftSchema = z.object({
  id: z.string().optional(),
  siteId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  description: z.string().max(1000).optional(),
  params: z.array(flowParamSchema).max(20).optional(),
  steps: z.array(flowStepSchema).min(1).max(100),
});

/**
 * A bookmark is a name and an address.
 *
 * The address is left permissive here — a bare `example.com` is what people
 * paste — and normalised in `saveBookmark`, which is also where the http(s)
 * rule lives for every other caller.
 */
export const bookmarkDraftSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().max(120),
  url: z.string().trim().min(1).max(2000),
  // Empty string means "unfiled", which is the same as omitting it.
  folderId: z.string().trim().max(80).optional(),
});

export const bookmarkFolderDraftSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(60),
  // Empty string means "top level", which is the same as omitting it.
  parentId: z.string().trim().max(80).optional(),
});

export const settingsPatchSchema = z.object({
  theme: z.enum(["dark", "light", "system"]).optional(),
  locale: z.enum(LOCALE_SETTINGS).optional(),
  lastSiteId: z.string().optional(),
  // Every value `AppSettings["lastView"]` allows. The list had drifted: `bookmarks`
  // and `profiles` were in the type but not here, so saving either as the view to
  // restore failed validation and the interface reported a schema error; adding
  // `ai` without this would have broken it a third time. "views" left the list
  // when the saved-view pages were retired (P1-3): a stored "views" now falls
  // back to the browser page.
  lastView: z
    .enum([
      "browser",
      "messages",
      "ai",
      "sites",
      "identities",
      "flows",
      "tags",
      "bookmarks",
      "profiles",
    ])
    .optional(),
  lastViewId: z.string().optional(),
  restoreLastView: z.boolean().optional(),
  overlayEnabled: z.boolean().optional(),
  headlessCheckUa: z.enum(["desktop", "headless"]).optional(),
  focusLabelEnabled: z.boolean().optional(),
  launchIntervalMs: z.number().int().min(0).max(5000).optional(),
  layout: z.string().min(1).max(64).optional(),
  layoutExplicit: z.boolean().optional(),
  defaultEngineId: z.string().optional(),
  autoFillOnLaunch: z.boolean().optional(),
  autoSubmitLogin: z.boolean().optional(),
  browserZoom: z.number().int().min(50).max(200).optional(),
  /**
   * Workspace default for the built-in browser's fixed CSS viewport.
   *
   * `null` is the explicit "adaptive for everyone" answer and clears the field;
   * omitting the key leaves it untouched. Width/height go through the same
   * range check the page-level tool uses, so a stored default can never be a
   * size the UI would refuse to apply.
   */
  flowCdpExtended: z.boolean().optional(),
  browserViewport: z
    .object({
      width: z.number().int().min(320).max(3840),
      height: z.number().int().min(320).max(2160),
    })
    .nullable()
    .optional(),
  /**
   * Performance monitor cadence and reach.
   *
   * The same ranges the sampler enforces, so a value that reached disk is
   * always one the chart can draw. Both are optional: a settings file written
   * before these existed keeps its other values and picks up the defaults.
   */
  perfWindowMs: z
    .number()
    .int()
    .min(PERF_WINDOW_MIN_MS)
    .max(PERF_WINDOW_MAX_MS)
    .optional(),
  perfSampleIntervalMs: z
    .number()
    .int()
    .min(PERF_SAMPLE_INTERVAL_MIN_MS)
    .max(PERF_SAMPLE_INTERVAL_MAX_MS)
    .optional(),
  /**
   * 面板上被隐藏的指标名。
   *
   * 用字符串而不是枚举校验：指标清单会随版本增长，一个旧版本写下的名字在
   * 新版本里可能已经不存在，那时应当悄悄忽略而不是让整份设置校验失败。
   * 面板自己按当前清单过滤。
   */
  perfHiddenMetrics: z.array(z.string().max(40)).max(40).optional(),
  /**
   * Only http(s) templates with `%s` are accepted. A custom engine is stored
   * data that later becomes a navigation target, so the shape is checked at the
   * write boundary rather than when it is used.
   */
  searchEngineId: z.string().min(1).max(64).optional(),
  customSearchEngines: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        name: z.string().min(1).max(40),
        urlTemplate: z
          .string()
          .min(1)
          .max(1000)
          .refine((value) => /^https?:\/\//i.test(value) && value.includes("%s")),
      }),
    )
    .max(20)
    .optional(),
  /**
   * Preset id, not a URL. The new-tab surface must paint before any fetch, so
   * the set is closed and validated here; an unknown id falls back to the
   * default at render time rather than breaking the page.
   */
  newTabBackground: z.string().min(1).max(32).optional(),
  newTabBookmarks: z.boolean().optional(),
  closeToTray: z.boolean().optional(),
  guideVersion: z.number().int().min(0).max(999).optional(),
  autoCheckUpdates: z.boolean().optional(),
  dismissedUpdateVersion: z.string().max(32).optional(),
  proxyMode: z.enum(["system", "off", "manual"]).optional(),
  /**
   * Validated when saved, while the user is still looking at the field, rather
   * than at startup where an unusable value would silently do nothing. A
   * trailing slash is accepted because that is what people paste.
   */
  proxyUrl: z
    .string()
    .trim()
    .max(256)
    .refine((value) => value === "" || /^(https?|socks[45]?):\/\/[^\s/]+\/?$/i.test(value), {
      message: "代理地址形如 http://127.0.0.1:7890 或 socks5://127.0.0.1:1080",
    })
    .optional(),
  proxyBypass: z.string().max(512).optional(),
});

export const passwordOwnerSchema = z.object({
  kind: z.enum(["site", "identity"]),
  id: z.string().min(1),
});
