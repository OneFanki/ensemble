// workspace 工具：自 server.ts 原样搬出，工厂签名统一为 (ctx: ToolContext) => ToolDefinition[]。
import { WRITABLE_SETTINGS, confirmProp, identityProps, object, string, writableSettingsProps } from "../schema-helpers";
import { WORKSPACE_SUMMARY_IDENTITY_MAX } from "../settings-audit";
import type { IdentityDraft, SiteDraft } from "@shared/types";

import { type ToolContext, type ToolDefinition } from "../types";

import { identityDraftSchema, settingsPatchSchema, siteDraftSchema } from "@shared/schemas";

import { sameOrigin } from "@core/util/url";

export function workspaceTools(ctx: ToolContext): ToolDefinition[] {
  const { findIdentity, findSite, identityDraftFrom, identitySummary, requireConfirm, service, siteSummary } = ctx;
  return [
    {
      name: "get_workspace_summary",
      description:
        "查看当前 Ensemble 工作区概览：站点（含各站点已录入的账号列表）、视图、外部浏览器窗口、内置浏览器里开着的页面与视图。账号信息不含密码；单个站点超过 20 个账号时只带前 20 个并标 identitiesTruncated，内置页面超过 30 个时只带前 30 个并标 tabsTruncated。要看某个页面的完整状态用 list_browser_tabs。",
      kind: "read",
      inputSchema: object({}),
      run: () => {
        const snapshot = service.snapshot();
        return {
          sites: snapshot.sites.map((site) => {
            const members = snapshot.identities.filter((identity) => identity.siteId === site.id);
            return {
              id: site.id,
              name: site.name,
              baseUrl: site.baseUrl,
              identityCount: members.length,
              identities: members.slice(0, WORKSPACE_SUMMARY_IDENTITY_MAX).map((identity) => ({
                id: identity.id,
                name: identity.name,
                username: identity.username,
              })),
              ...(members.length > WORKSPACE_SUMMARY_IDENTITY_MAX
                ? { identitiesTruncated: true }
                : {}),
              viewCount: snapshot.views.filter((view) => view.siteId === site.id).length,
            };
          }),
          views: snapshot.views.length,
          // 外部系统浏览器窗口。
          running: snapshot.instances.map((instance) => ({
            id: instance.id,
            label: instance.label,
            mode: instance.mode,
            identityId: instance.identityId ?? null,
          })),
          // 内置浏览器：AI 的页面都开在这里，概览不含它就只是工作区的一半。
          browser: ctx.browserOverview(),
          layoutPresets: [
            ...snapshot.layoutPresets.map((preset) => ({ id: preset.id, name: preset.name })),
            { id: "2x2", name: "2 × 2" },
          ],
        };
      },
    },
    {
      name: "update_settings",
      description:
        "修改应用的设置项。只接受不敏感的显示与启动偏好（主题、语言、布局、缩放、代理等）；凭据、密钥库和 MCP 端点自身的开关/端口/令牌/权限都不在可改范围内。参数就是设置项本身，只传要改的键；返回被改动的键及其新值。",
      kind: "write",
      inputSchema: {
        type: "object",
        description: `可改的项：${WRITABLE_SETTINGS.join(" / ")}`,
        properties: writableSettingsProps(),
        required: [],
        // Open on purpose: a key outside the whitelist must reach the tool so
        // the refusal can name what is allowed, instead of being rejected by
        // the client with a generic schema error.
        additionalProperties: true,
      },
      run: async (args) => {
        const keys = Object.keys(args);
        const allowed = WRITABLE_SETTINGS as readonly string[];
        // Whitelist before schema on purpose: a rejected key must learn *why*
        // and what is allowed. `settingsPatchSchema` would strip an unknown
        // key silently, or complain without either answer.
        const rejected = keys.filter((key) => !allowed.includes(key));
        if (rejected.length > 0) {
          throw new Error(
            `不允许通过 MCP 修改：${rejected.join(", ")}。可改的项：${WRITABLE_SETTINGS.join(", ")}。` +
              "凭据、密钥库和 MCP 端点自身的开关、端口、令牌与权限都不能由 AI 改——改权限等于给自己提权。",
          );
        }
        if (keys.length === 0) {
          throw new Error(`没有要修改的设置项。可改的项：${WRITABLE_SETTINGS.join(", ")}`);
        }
        const parsed = settingsPatchSchema.parse(args);
        // A proxy URL may legally carry `user:pass@host`, and the audit log is
        // a plain-text file whose redaction is keyed on field *names*. A
        // credential hidden inside `proxyUrl` would be written verbatim, so it
        // is refused here rather than logged: authentication for a proxy is a
        // person's job in Settings.
        if (typeof parsed.proxyUrl === "string" && parsed.proxyUrl) {
          let url: URL | undefined;
          try {
            url = new URL(parsed.proxyUrl);
          } catch {
            throw new Error(
              `代理地址无法解析：${parsed.proxyUrl}。形如 http://127.0.0.1:7890 或 socks5://127.0.0.1:1080`,
            );
          }
          if (url.username || url.password) {
            throw new Error(
              "代理地址不能包含用户名或密码：这类凭据不能经由 MCP 传递，请在设置页填写。",
            );
          }
        }
        const applied = ctx.updateSettings
          ? await ctx.updateSettings(parsed)
          : service.saveSettings(parsed);
        // Echo only the keys the caller touched. The full settings object is
        // not a secret store, but it is also not this call's business.
        const changed = applied as Record<string, unknown>;
        return {
          updated: Object.fromEntries(keys.map((key) => [key, changed[key] ?? args[key]])),
        };
      },
    },
    {
      name: "list_sites",
      description: "列出所有站点（被测目标作用域）。返回 { sites }。",
      kind: "read",
      inputSchema: object({}),
      // 列表类一律以集合名包装：裸数组没法在不破坏调用方的前提下加字段
      // （总数、截断标记），而同一个接口里有的包、有的不包，调用方得逐个记。
      run: () => ({ sites: service.snapshot().sites.map(siteSummary) }),
    },
    {
      name: "export_identities",
      description:
        "把选定的站点和账号打包成一个账号文件，用来分享给同事（不是整机迁移用的配置导出）。按 username 在站点内匹配，导入方不需要有相同的 id。传 passphrase 才会带上密码；返回值里永远不含明文密码，只报告文件路径与数量。",
      kind: "write",
      inputSchema: object(
        {
          siteIds: {
            type: "array",
            description: "要导出的站点 id；选中账号所属的站点会自动带上",
            items: { type: "string" },
          },
          identityIds: {
            type: "array",
            description: "要导出的账号 id；省略表示导出所选站点的全部账号",
            items: { type: "string" },
          },
          passphrase: string("给密码加密用的口令；省略则只导出账号资料"),
          note: string("写进文件里的备注，不会包含密码"),
        },
        [],
      ),
      run: (args) => {
        const siteIds = Array.isArray(args["siteIds"]) ? (args["siteIds"] as string[]) : [];
        const identityIds = Array.isArray(args["identityIds"])
          ? (args["identityIds"] as string[])
          : [];
        const passphrase =
          typeof args["passphrase"] === "string" ? args["passphrase"] : undefined;
        const note = typeof args["note"] === "string" ? args["note"] : undefined;
        if (!ctx.exportAccounts) throw new Error("导出账号不可用");
        return ctx.exportAccounts({
          siteIds,
          identityIds,
          ...(passphrase ? { passphrase } : {}),
          ...(note ? { note } : {}),
        });
      },
    },
    {
      name: "import_identities",
      description:
        "读取一个账号文件并合并进当前工作区。站点按 baseUrl 匹配、账号按 username 匹配，所以可以接收别人从另一台机器导出的账号。有密码时需传当时的口令。",
      kind: "write",
      inputSchema: object(
        {
          path: string("账号文件路径"),
          passphrase: string("导出时设置的密码口令"),
        },
        ["path"],
      ),
      run: (args) => {
        const filePath = String(args["path"] ?? "");
        const passphrase =
          typeof args["passphrase"] === "string" ? args["passphrase"] : undefined;
        if (!ctx.importAccounts) throw new Error("导入账号不可用");
        return ctx.importAccounts(filePath, passphrase);
      },
    },
    {
      name: "preview_identities",
      description:
        "预览一个账号文件会导入什么：站点数、账号数、是否带密码、哪些站点本地已有。不改动任何数据。",
      kind: "read",
      inputSchema: object({ path: string("账号文件路径") }, ["path"]),
      run: (args) => {
        if (!ctx.previewAccounts) throw new Error("预览账号文件不可用");
        return ctx.previewAccounts(String(args["path"] ?? ""));
      },
    },
    {
      name: "list_identities",
      description: "列出账号。可按 siteId 过滤。不会返回密码。返回 { identities }。",
      kind: "read",
      inputSchema: object({ siteId: string("只看该站点的账号") }),
      run: (args) => {
        const siteId = args["siteId"];
        return {
          identities: service
            .snapshot()
            .identities.filter((identity) => !siteId || identity.siteId === siteId)
            .map(identitySummary),
        };
      },
    },
    {
      name: "resolve_browser_target",
      description:
        "给定目标地址，回答「该用哪个账号打开」：返回匹配的站点、该站点已录入的账号与建议的 identityId。知道 URL 但不确定用谁时先调它，再把 identityId 交给 open_browser_tab；账号需要已登录时不要手填登录表单。",
      kind: "read",
      inputSchema: object(
        {
          url: string("目标地址"),
          identityId: string("已确定要用的账号 id；会校验它是否属于匹配的站点"),
        },
        ["url"],
      ),
      run: (args) => {
        const rawUrl = String(args["url"] ?? "");
        const requestedId =
          typeof args["identityId"] === "string" && args["identityId"]
            ? args["identityId"]
            : undefined;
        const snapshot = service.snapshot();
        // Origin 级匹配：字符串前缀会把 http://a.test.evil.com 误当成 a.test 的页面。
        const site = snapshot.sites.find((item) => sameOrigin(item.baseUrl, rawUrl));
        const identities = site
          ? snapshot.identities.filter((item) => item.siteId === site.id)
          : [];
        const requested = requestedId
          ? snapshot.identities.find((item) => item.id === requestedId)
          : undefined;
        if (requestedId && !requested) throw new Error(`账号不存在：${requestedId}`);
        /*
          建议用谁：调用方指定的账号确属匹配站点时回显它；地址没匹配到任何站点时
          沿用它（没有矛盾可言，调用方知道自己要哪个账号）；否则取该站点的
          第一个账号。
        */
        const recommendedIdentityId =
          requested && (!site || requested.siteId === site.id)
            ? requested.id
            : identities[0]?.id;
        // 只有「地址匹配到了站点，而指定的账号不属于它」才是矛盾，才提醒。
        const warning =
          requested && site && requested.siteId !== site.id
            ? `账号 ${requested.name} 不属于站点 ${site.name}，请确认后再用它打开。`
            : undefined;
        let nextStep: string;
        if (!site) {
          nextStep = requested
            ? `地址没有匹配到任何已录入站点：用 open_browser_tab 打开并传 identityId: "${requested.id}"，会按这个账号打开。`
            : "没有匹配到站点：可直接用 open_browser_tab 打开（落在一次性干净身份里，未登录）；若该地址需要登录且要保存，先用 create_site 录入站点再建账号。";
        } else if (identities.length === 0) {
          nextStep = `站点 ${site.name} 还没有录入账号：先用 create_identity（siteId: "${site.id}"）创建，或直接用 open_browser_tab 打开（落在一次性干净身份里，未登录）。`;
        } else if (requested && requested.siteId !== site.id) {
          // 指定的账号不属于匹配到的站点：两条路都成立，由调用方选。只报
          // 推荐的那个，等于替调用方把它点名的账号换掉了。
          nextStep =
            `用 open_browser_tab 打开该地址，二选一：传 identityId: "${recommendedIdentityId}"，以站点 ${site.name} 的账号打开；` +
            `或仍传 identityId: "${requested.id}"，用账号 ${requested.name} 打开（它在这个站点上没有登录状态，除非此前用它登录过）。`;
        } else {
          nextStep = `用 open_browser_tab 打开该地址并传 identityId: "${recommendedIdentityId}"。`;
        }
        return {
          matched: Boolean(site),
          ...(site ? { site: { id: site.id, name: site.name, baseUrl: site.baseUrl } } : {}),
          identities: identities.map((item) => ({
            id: item.id,
            name: item.name,
            username: item.username,
            role: item.role,
            ...(item.startPath ? { startPath: item.startPath } : {}),
          })),
          ...(recommendedIdentityId ? { recommendedIdentityId } : {}),
          nextStep,
          ...(warning ? { warning } : {}),
        };
      },
    },
    {
      name: "create_site",
      description:
        "创建被测站点。baseUrl 是容器或站点地址；loginPath 默认 /login。带 password 时会同时写入站点默认密码，省掉一次 set_password。额外登录字段（如租户名）属于账号，请用 create_identity 的 extraFields 传。",
      kind: "write",
      inputSchema: object(
        {
          name: string("站点名称，例如 订单服务-测试站点"),
          baseUrl: string("站点地址，例如 http://localhost:3000"),
          loginPath: string("登录入口，默认 /login"),
          authCheckPath: string("登录状态检测地址，可省略"),
          authCheckSignedOut: string(
            "未登录标记：200 响应 body 里出现该子串即视为未登录（API 信封式后端用），可省略",
          ),
          authTokenKey: string(
            "会话令牌在页面 localStorage 里的键名（私订请求头鉴权的站点用），可省略",
          ),
          authTokenHeader: string("令牌发送的请求头名，默认 token，可省略"),
          password: string("站点默认密码，写入加密凭据库后不回显"),
          autoSubmit: { type: "boolean", description: "填充后是否自动提交" },
        },
        ["name", "baseUrl"],
      ),
      run: async (args) => {
        const password = typeof args["password"] === "string" ? args["password"] : "";
        // The password rides on the draft rather than a follow-up
        // `setPassword`: same write, and a locked vault fails before the site
        // is stored instead of leaving one whose password silently did not land.
        const draft = siteDraftSchema.parse({
          name: args["name"],
          baseUrl: args["baseUrl"],
          loginPath: args["loginPath"] ?? "/login",
          autoSubmit: args["autoSubmit"] === true,
          ...(args["authCheckPath"] ? { authCheckPath: args["authCheckPath"] } : {}),
          ...(typeof args["authCheckSignedOut"] === "string" && args["authCheckSignedOut"].trim()
            ? { authCheckSignedOut: args["authCheckSignedOut"] }
            : {}),
          ...(typeof args["authTokenKey"] === "string" && args["authTokenKey"].trim()
            ? { authTokenKey: args["authTokenKey"] }
            : {}),
          ...(typeof args["authTokenHeader"] === "string" && args["authTokenHeader"].trim()
            ? { authTokenHeader: args["authTokenHeader"] }
            : {}),
          ...(password ? { password } : {}),
        });
        return siteSummary(await service.saveSite(draft));
      },
    },
    {
      name: "update_site",
      description:
        "修改站点。只传需要改的字段。",
      kind: "write",
      argumentAliases: { id: "siteId" },
      inputSchema: object(
        {
          siteId: string("站点 id"),
          name: string("新名称"),
          baseUrl: string("新站点地址"),
          loginPath: string("新登录入口"),
          authCheckPath: string("新检测地址"),
          authCheckSignedOut: string("新未登录标记（200 body 子串）；传空串清除"),
          authTokenKey: string("新令牌 localStorage 键名；传空串清除"),
          authTokenHeader: string("新令牌请求头名；传空串清除"),
          autoSubmit: { type: "boolean", description: "填充后是否自动提交" },
        },
        ["siteId"],
      ),
      run: async (args) => {
        const existing = findSite(args["siteId"]);
        const marker = args["authCheckSignedOut"];
        const tokenKey = args["authTokenKey"];
        const tokenHeader = args["authTokenHeader"];
        const draft: SiteDraft = {
          id: existing.id,
          name: typeof args["name"] === "string" ? args["name"] : existing.name,
          baseUrl: typeof args["baseUrl"] === "string" ? args["baseUrl"] : existing.baseUrl,
          loginPath:
            typeof args["loginPath"] === "string" ? args["loginPath"] : existing.loginPath,
          authCheckPath:
            typeof args["authCheckPath"] === "string"
              ? args["authCheckPath"]
              : existing.authCheckPath,
          authCheckSignedOut:
            typeof marker === "string"
              ? marker.trim() || undefined
              : existing.authCheckSignedOut,
          authTokenKey:
            typeof tokenKey === "string" ? tokenKey.trim() || undefined : existing.authTokenKey,
          authTokenHeader:
            typeof tokenHeader === "string"
              ? tokenHeader.trim() || undefined
              : existing.authTokenHeader,
          autoSubmit:
            typeof args["autoSubmit"] === "boolean" ? args["autoSubmit"] : existing.autoSubmit,
        };
        return siteSummary(await service.saveSite(siteDraftSchema.parse(draft)));
      },
    },
    {
      name: "create_identity",
      description:
        "录入一个账号。password 只写入加密凭据库，不会回显；不传则继承站点默认密码。",
      kind: "write",
      inputSchema: object({ siteId: string("所属站点 id"), ...identityProps() }, [
        "siteId",
        "name",
        "username",
      ]),
      run: async (args) => {
        const site = findSite(args["siteId"]);
        const draft = identityDraftFrom(site.id, args);
        const password = typeof args["password"] === "string" ? args["password"] : undefined;
        const identity = await service.saveIdentity(draft, password);
        return identitySummary(identity);
      },
    },
    {
      name: "create_identities",
      description:
        "批量录入账号。每项字段与 create_identity 相同（不含 siteId）。部分失败会在 failures 里返回，不影响已成功的条目。",
      kind: "write",
      inputSchema: object(
        {
          siteId: string("所属站点 id"),
          identities: {
            type: "array",
            minItems: 1,
            items: object(identityProps(), ["name", "username"]),
          },
        },
        ["siteId", "identities"],
      ),
      run: async (args) => {
        const site = findSite(args["siteId"]);
        const items = Array.isArray(args["identities"]) ? args["identities"] : [];
        if (items.length === 0) throw new Error("identities 不能为空");
        const created: ReturnType<typeof identitySummary>[] = [];
        const failures: Array<{ index: number; name: unknown; error: string }> = [];
        for (const [index, item] of items.entries()) {
          try {
            const record = item as Record<string, unknown>;
            const draft = identityDraftFrom(site.id, record);
            const password =
              typeof record["password"] === "string" ? record["password"] : undefined;
            created.push(identitySummary(await service.saveIdentity(draft, password)));
          } catch (error) {
            failures.push({
              index,
              name: (item as Record<string, unknown> | null)?.["name"] ?? null,
              error: (error as Error).message,
            });
          }
        }
        return { created, failures };
      },
    },
    {
      name: "link_identities_to_site",
      description:
        "把一批账号关联到一个站点。用于给丢失站点归属的账号重新关联，也可用于整体改挂站点。不会改动密码与额外登录字段。",
      kind: "write",
      inputSchema: object(
        {
          siteId: string("目标站点 id"),
          identityIds: {
            type: "array",
            minItems: 1,
            description: "要关联的账号 id 列表",
            items: { type: "string" },
          },
        },
        ["siteId", "identityIds"],
      ),
      run: (args) => {
        const site = findSite(args["siteId"]);
        const ids = Array.isArray(args["identityIds"])
          ? (args["identityIds"] as unknown[]).filter(
              (id): id is string => typeof id === "string" && id.length > 0,
            )
          : [];
        if (ids.length === 0) throw new Error("identityIds 不能为空");
        const known = new Set(service.snapshot().identities.map((identity) => identity.id));
        const missing = ids.filter((id) => !known.has(id));
        if (missing.length > 0) throw new Error(`账号不存在：${missing.join(", ")}`);
        const { linked } = service.linkIdentitiesToSite(ids, site.id);
        return { ok: true, siteId: site.id, linked, requested: ids.length };
      },
    },
    {
      name: "update_identity",
      description:
        "修改账号资料。只传需要改的字段。password 只写入凭据库，不回显。siteId 可以把账号改挂到另一个站点，也用于给丢失站点归属的账号重新关联。extraFields 是登录表单里的额外字段（如租户名），传 [] 清空。",
      kind: "write",
      argumentAliases: { id: "identityId" },
      inputSchema: object(
        {
          identityId: string("账号 id"),
          siteId: string("改挂到这个站点 id，可省略"),
          name: string("显示名称"),
          username: string("账号"),
          password: string("新密码"),
          role: string("角色标签"),
          color: {
            type: "string",
            enum: ["amber", "teal", "violet", "rose", "blue", "slate"],
          },
          engineId: string("覆盖引擎"),
          startPath: string("起始路径"),
          extraFields: {
            type: "array",
            description: "登录表单里的额外字段，如 [{ label: \"租户名\", value: \"acme\" }]；传 [] 清空，省略不变",
            items: object({ label: string("字段旁的标签文字"), value: string("要填的值") }, [
              "label",
              "value",
            ]),
          },
          note: string("备注"),
        },
        ["identityId"],
      ),
      run: async (args) => {
        const existing = findIdentity(args["identityId"]);
        const siteId =
          typeof args["siteId"] === "string" && args["siteId"]
            ? args["siteId"]
            : existing.siteId;
        if (!siteId) throw new Error("这个账号还没有所属站点，请传 siteId");
        findSite(siteId);
        const draft: IdentityDraft = {
          id: existing.id,
          siteId,
          name: typeof args["name"] === "string" ? args["name"] : existing.name,
          username: typeof args["username"] === "string" ? args["username"] : existing.username,
          role: typeof args["role"] === "string" ? args["role"] : existing.role,
          color: (args["color"] as IdentityDraft["color"]) ?? existing.color,
          engineId: typeof args["engineId"] === "string" ? args["engineId"] : existing.engineId,
          startPath:
            typeof args["startPath"] === "string" ? args["startPath"] : existing.startPath,
          passwordMode: typeof args["password"] === "string" ? "custom" : existing.passwordMode,
          // 传了数组就以它为准（空数组即清空）；没传保持原样。
          extraFields: Array.isArray(args["extraFields"])
            ? (args["extraFields"] as IdentityDraft["extraFields"])
            : existing.extraFields,
          note: typeof args["note"] === "string" ? args["note"] : existing.note,
        };
        const password = typeof args["password"] === "string" ? args["password"] : undefined;
        return identitySummary(await service.saveIdentity(identityDraftSchema.parse(draft), password));
      },
    },
    {
      name: "set_password",
      description:
        "单独写入密码（只写不读）。传 siteId 写该站点的默认密码，传 identityId 写该账号自己的密码，两者给且只给一个。写入加密凭据库，不会回显。账号原本「继承站点密码」或「引用别的账号的密码」时，登录时不会用到自己的密码，所以写完后会改为使用自己的密码，返回里的 passwordMode 与 note 会说明。",
      kind: "write",
      // 旧写法是 ownerKind（site / identity）+ ownerId，两个字段表达新写法的一个。
      normalizeArguments: (args) => {
        if (args["ownerKind"] === undefined && args["ownerId"] === undefined) return args;
        if (args["ownerId"] === undefined) return "ownerId 不能为空：它与 ownerKind 搭配，也可以直接传 siteId 或 identityId";
        const kind = args["ownerKind"];
        if (kind !== "site" && kind !== "identity") {
          return "ownerKind 只能是 site 或 identity；也可以不传 ownerKind / ownerId，直接传 siteId 或 identityId";
        }
        const canonical = kind === "site" ? "siteId" : "identityId";
        const { ownerKind: _kind, ownerId: _owner, ...rest } = args;
        if (rest[canonical] !== undefined) {
          return `ownerId 与 ${canonical} 只能给一个`;
        }
        return { ...rest, [canonical]: args["ownerId"] };
      },
      inputSchema: object(
        {
          siteId: string("站点 id：写该站点的默认密码"),
          identityId: string("账号 id：写该账号自己的密码"),
          password: string("密码"),
        },
        ["password"],
      ),
      run: (args) => {
        const siteId = typeof args["siteId"] === "string" ? args["siteId"] : "";
        const identityId = typeof args["identityId"] === "string" ? args["identityId"] : "";
        if (Boolean(siteId) === Boolean(identityId)) {
          throw new Error("siteId 与 identityId 必须给且只给一个：siteId 写站点默认密码，identityId 写账号密码");
        }
        const password = String(args["password"] ?? "");
        if (!password) throw new Error("password 不能为空");
        service.setPassword(
          siteId ? { kind: "site", id: siteId } : { kind: "identity", id: identityId },
          password,
        );
        if (siteId) return { ok: true, siteId };
        // 继承站点密码、或引用别的账号密码的账号，登录时读的不是自己的密码。
        // 给它写了密码却不切过去，这次写入就永远不会被用到；与 update_identity
        // 传 password 时的做法一致，切换到「使用自己的密码」并在返回里说明。
        const identity = service.snapshot().identities.find((item) => item.id === identityId);
        if (!identity || identity.passwordMode === "custom" || !identity.siteId) {
          return { ok: true, identityId };
        }
        const previous =
          identity.passwordMode === "inherit" ? "继承站点密码" : "引用别的账号的密码";
        service.saveIdentity(
          identityDraftSchema.parse({
            id: identity.id,
            siteId: identity.siteId,
            name: identity.name,
            username: identity.username,
            role: identity.role,
            color: identity.color,
            ...(identity.engineId ? { engineId: identity.engineId } : {}),
            startPath: identity.startPath,
            passwordMode: "custom",
            extraFields: identity.extraFields,
            note: identity.note,
          }),
        );
        return {
          ok: true,
          identityId,
          passwordMode: "custom",
          note: `该账号原来是「${previous}」，登录时不会用到自己的密码；已改为使用刚写入的密码。`,
        };
      },
    },
    {
      name: "check_identity_auth",
      description:
        "检测某个账号是否仍处于登录状态。账号在内置浏览器里开着页面时，就在那个页面里检测——看的是内置浏览器那一套登录状态，也就是 AI 操作页面时用的那套；没有打开页面时才检测外部系统浏览器里的登录状态：有外部窗口就读它，否则临时起一个不显示窗口的浏览器去验。内置页面开着但不在站点自己的域名上时如实回 unknown，不换另一套登录状态作答。站点要配置登录检测路径。返回里的 surface 说明查的是哪一套：embedded（内置浏览器）或 external（外部浏览器）；status 是 signed-in / expired / unknown。",
      kind: "run",
      inputSchema: object({ identityId: string("账号 id") }, ["identityId"]),
      run: async (args) => service.checkAuth(String(args["identityId"] ?? "")),
    },
    {
      name: "detach_identity_credentials",
      description:
        "让该账号不再引用别的账号的密码：当前解析出的密码会写成它自己的，此后两边各改各的。已经是独立账号时无变化。",
      kind: "write",
      inputSchema: object({ identityId: string("账号 id") }, ["identityId"]),
      run: async (args) => {
        const id = String(args["identityId"] ?? "");
        if (!service.snapshot().identities.some((item) => item.id === id)) {
          throw new Error(`账号不存在：${id}`);
        }
        return identitySummary(await service.detachReference(id));
      },
    },
    {
      name: "delete_identity",
      description: "删除账号及其凭据。破坏性操作，必须传 confirm: true。",
      kind: "danger",
      argumentAliases: { id: "identityId" },
      inputSchema: object({ identityId: string("账号 id"), confirm: confirmProp() }, [
        "identityId",
        "confirm",
      ]),
      run: (args) => {
        requireConfirm(args);
        const identity = findIdentity(args["identityId"]);
        service.deleteIdentity(identity.id);
        return { ok: true, deleted: identity.id };
      },
    },
    {
      name: "delete_site",
      description: "删除站点及其下全部账号、视图与凭据。破坏性操作，必须传 confirm: true。",
      kind: "danger",
      argumentAliases: { id: "siteId" },
      inputSchema: object({ siteId: string("站点 id"), confirm: confirmProp() }, [
        "siteId",
        "confirm",
      ]),
      run: (args) => {
        requireConfirm(args);
        const site = findSite(args["siteId"]);
        service.deleteSite(site.id);
        return { ok: true, deleted: site.id };
      },
    },
  ];
}
