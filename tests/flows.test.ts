import { describe, expect, it } from "vitest";
import {
  describeLoginOutcome,
  FLOW_ACTION_GROUPS,
  FLOW_ACTIONS,
  interpolate,
  interpolateStep,
  resolveFlowUrl,
  resolveParams,
  summarizeStep,
  validateFlow,
  validateStep,
  type FlowParam,
  type FlowStep,
} from "@shared/flows";

/**
 * Flow definitions are written by a model and then executed against a live page.
 * These tests cover the two places that can silently ruin a run: a step that
 * looks valid but has nothing to act on, and a variable name that only fails
 * halfway through.
 */
describe("step validation", () => {
  it("names the missing field instead of saying the step is invalid", () => {
    // The message is read by an AI that has to fix the step; "invalid step" is
    // not a repairable instruction.
    expect(validateStep({ action: "fill", label: "用户名" }, 1)).toEqual([
      "第 2 步（fill）需要 value",
    ]);
  });

  it("requires a target for actions that act on an element", () => {
    for (const action of ["fill", "click", "select", "read"] as const) {
      const problems = validateStep({ action }, 0);
      expect(problems.length).toBeGreaterThan(0);
      expect(problems.join(" ")).toContain("第 1 步");
    }
  });

  it("accepts a click by button text alone", () => {
    expect(validateStep({ action: "click", text: "创建租户" }, 0)).toEqual([]);
  });

  it("rejects a key a flow cannot press", () => {
    expect(validateStep({ action: "press", key: "F13" }, 0).join(" ")).toContain("不支持按键 F13");
    expect(validateStep({ action: "press", key: "Enter" }, 0)).toEqual([]);
  });

  it("requires the compared text when a wait compares text", () => {
    const problems = validateStep({ action: "wait", condition: "text" }, 0);
    expect(problems.join(" ")).toContain("需要 expect");
    // …but a visibility wait needs a target instead, not an expected string.
    expect(validateStep({ action: "wait", condition: "visible", label: "创建租户" }, 0)).toEqual(
      [],
    );
  });

  it("requires a URL needle for a response wait, but nothing for load", () => {
    expect(validateStep({ action: "wait", condition: "response" }, 0).join(" ")).toContain(
      "需要 expect",
    );
    expect(
      validateStep({ action: "wait", condition: "response", expect: "/api/save" }, 0),
    ).toEqual([]);
    expect(validateStep({ action: "wait", condition: "load" }, 0)).toEqual([]);
  });

  it("requires a variable name for read", () => {
    expect(validateStep({ action: "read", label: "订单号" }, 0).join(" ")).toContain("需要 as");
    expect(validateStep({ action: "read", label: "订单号", as: "orderNo" }, 0)).toEqual([]);
    expect(validateStep({ action: "read", label: "订单号", as: "1bad" }, 0).join(" ")).toContain(
      "只能",
    );
  });

  it("rejects an unknown action", () => {
    const problems = validateStep({ action: "doubleClick" as FlowStep["action"] }, 0);
    expect(problems.join(" ")).toContain("不认识");
  });

  it("covers every action in the group list exactly once", () => {
    // 分组是动作下拉与文档的唯一来源；漏一个，那个动作在界面上就找不到。
    const grouped = FLOW_ACTION_GROUPS.flatMap((group) => [...group.actions]);
    expect([...grouped].sort()).toEqual([...FLOW_ACTIONS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  it("requires what each interactive action cannot do without", () => {
    const cases: Array<[FlowStep, string]> = [
      [{ action: "hover" }, "需要 label"],
      [{ action: "check" }, "需要 label"],
      [{ action: "scroll" }, "需要 deltaX 或 deltaY"],
      [{ action: "drag", fromSelector: "#a" }, "需要 toSelector"],
      [{ action: "setFiles", label: "附件" }, "需要 value"],
      [{ action: "dialog" }, "需要 accept"],
      [{ action: "type", label: "名称" }, "需要 value"],
      [{ action: "evaluate" }, "需要 value"],
      [{ action: "emulation", value: "" }, "需要 value"],
      [{ action: "viewport", width: 390 }, "要成对给"],
    ];
    for (const [step, expected] of cases) {
      expect(validateStep(step, 0).join(" ")).toContain(expected);
    }
  });

  it("accepts the same actions once they carry their payload", () => {
    const steps: FlowStep[] = [
      { action: "hover", text: "更多" },
      { action: "check", label: "记住我", checked: false },
      { action: "scroll", deltaY: 600 },
      { action: "drag", fromSelector: "#a", toSelector: "#b" },
      { action: "setFiles", label: "附件", value: "C:\\tmp\\a.txt\nC:\\tmp\\b.txt" },
      { action: "dialog", accept: false },
      { action: "type", label: "名称", value: "acme", submit: true },
      { action: "evaluate", value: "1 + 1", as: "sum" },
      { action: "emulation", value: '{"timezone":"Asia/Tokyo"}' },
      { action: "viewport", width: 390, height: 844 },
      { action: "viewport" },
      { action: "device", value: "iPhone 15" },
      { action: "device" },
      { action: "back" },
      { action: "forward" },
      { action: "reload", ignoreCache: true },
      { action: "readAttr", label: "链接", value: "href", as: "href" },
      { action: "readConsole", as: "console" },
      { action: "readRequests", value: "/api/", status: 200, as: "requests" },
      { action: "snapshot", as: "dom" },
      { action: "screenshot", as: "shot" },
      { action: "wait", condition: "response", expect: "/api/save", status: 201 },
    ];
    for (const step of steps) {
      expect(validateStep(step, 0), JSON.stringify(step)).toEqual([]);
    }
  });

  it("rejects a device name that is not a preset", () => {
    expect(validateStep({ action: "device", value: "Nokia 3310" }, 0).join(" ")).toContain(
      "不认识的设备",
    );
  });

  it("rejects emulation JSON that is not an object of known keys", () => {
    expect(validateStep({ action: "emulation", value: "{" }, 0).join(" ")).toContain(
      "不是合法 JSON",
    );
    expect(validateStep({ action: "emulation", value: "[1]" }, 0).join(" ")).toContain(
      "JSON 对象",
    );
    expect(validateStep({ action: "emulation", value: '{"locale":"en"}' }, 0).join(" ")).toContain(
      "不认识的键",
    );
  });

  it("accepts single keys and chords, rejects anything else", () => {
    expect(validateStep({ action: "press", key: "Enter" }, 0)).toEqual([]);
    expect(validateStep({ action: "press", key: " " }, 0)).toEqual([]);
    expect(validateStep({ action: "press", key: "Control+a" }, 0)).toEqual([]);
    expect(validateStep({ action: "press", key: "Control+Shift+s" }, 0)).toEqual([]);
    expect(validateStep({ action: "press", key: "ctrl+Enter" }, 0)).toEqual([]);
    expect(validateStep({ action: "press", key: "F13" }, 0).join(" ")).toContain("不支持按键");
    expect(validateStep({ action: "press", key: "Hyper+a" }, 0).join(" ")).toContain(
      "不支持按键",
    );
  });

  it("requires a script body and a bounded one", () => {
    // 语法在运行时编译（报错带行号）；保存时只挡空脚本与超长脚本。
    expect(validateStep({ action: "script" }, 0).join(" ")).toContain("需要 value");
    const long = "x".repeat(10_001);
    expect(validateStep({ action: "script", value: long }, 0).join(" ")).toContain("超过 10000");
    expect(validateStep({ action: "script", value: "return 1;" }, 0)).toEqual([]);
  });

  it("validates the variable name a script stores its result under", () => {
    expect(validateStep({ action: "script", value: "return 1;", as: "result" }, 0)).toEqual([]);
    expect(
      validateStep({ action: "script", value: "return 1;", as: "1bad" }, 0).join(" "),
    ).toContain("as 只能");
  });
});

describe("flow validation", () => {
  const params: FlowParam[] = [
    { name: "tenant", label: "租户名", required: true },
    { name: "password", label: "初始密码", secret: true },
  ];

  it("substitutes variables in every text payload, drag endpoints included", () => {
    // 插值与保存时的变量扫描必须看同一批字段：扫描漏了一个，那个字段里的
    // 错拼变量就既不报错也不替换，直到跑到一半才炸。
    const vars = { tenant: "acme", col: "#col-a" };
    const step = interpolateStep(
      {
        action: "drag",
        fromSelector: "{{col}}",
        fromText: "{{tenant}}",
        toSelector: "#col-b",
        toText: "{{tenant}} 组",
        note: "不要把备注当模板",
      },
      vars,
    );
    expect(step.fromSelector).toBe("#col-a");
    expect(step.fromText).toBe("acme");
    expect(step.toText).toBe("acme 组");
    expect(step.note).toBe("不要把备注当模板");
  });

  it("leaves a script body alone, because {{ }} there is JavaScript", () => {
    // 脚本直接读 vars/params 对象；把 body 当模板替换会改写程序本身。
    const step = interpolateStep(
      { action: "script", value: "if (a) { return {{bad}} }" },
      {},
    );
    expect(step.value).toBe("if (a) { return {{bad}} }");
  });

  it("reports an undeclared variable inside a drag endpoint", () => {
    const problems = validateFlow({
      params: [],
      steps: [{ action: "drag", fromSelector: "{{start}}", toSelector: "#b" }],
    });
    expect(problems.join(" ")).toContain("{{start}}");
  });

  it("accepts a flow that references its declared parameters", () => {
    expect(
      validateFlow({
        params,
        steps: [
          { action: "fill", label: "租户名称", value: "{{tenant}}" },
          { action: "fill", label: "初始密码", value: "{{password}}" },
          { action: "click", text: "创建租户" },
        ],
      }),
    ).toEqual([]);
  });

  it("catches a reference to a parameter that was never declared", () => {
    const problems = validateFlow({
      params,
      steps: [{ action: "fill", label: "租户名称", value: "{{tenat}}" }],
    });
    // A typo would otherwise substitute nothing and create a tenant named ""
    // — the kind of failure that only shows up in the tested system's data.
    expect(problems.join(" ")).toContain("{{tenat}}");
  });

  it("lets a later step use a variable an earlier read captured", () => {
    expect(
      validateFlow({
        params: [],
        steps: [
          { action: "read", label: "订单号", as: "orderNo" },
          { action: "fill", label: "订单号", value: "{{orderNo}}" },
        ],
      }),
    ).toEqual([]);
  });

  it("rejects a variable used before the step that defines it", () => {
    const problems = validateFlow({
      params: [],
      steps: [
        { action: "fill", label: "订单号", value: "{{orderNo}}" },
        { action: "read", label: "订单号", as: "orderNo" },
      ],
    });
    expect(problems.join(" ")).toContain("{{orderNo}}");
  });

  it("rejects duplicate parameter names", () => {
    const problems = validateFlow({
      params: [
        { name: "a", label: "A" },
        { name: "a", label: "另一个 A" },
      ],
      steps: [{ action: "click", text: "确定" }],
    });
    expect(problems.join(" ")).toContain("重复");
  });

  it("rejects an empty flow", () => {
    expect(validateFlow({ params: [], steps: [] }).join(" ")).toContain("至少要有一步");
  });
});

describe("interpolation", () => {
  it("substitutes every reference", () => {
    expect(interpolate("{{a}}-{{b}}", { a: "x", b: "y" })).toBe("x-y");
  });

  it("tolerates whitespace inside the braces", () => {
    expect(interpolate("{{ tenant }}", { tenant: "客户 A" })).toBe("客户 A");
  });

  it("throws on an unknown name instead of leaving the placeholder", () => {
    // Silently leaving `{{x}}` would type the literal braces into the page.
    expect(() => interpolate("{{x}}", {})).toThrow(/未定义的变量：x/);
  });

  it("only rewrites string fields of a step", () => {
    const step: FlowStep = {
      action: "fill",
      label: "{{field}}",
      value: "{{value}}",
      timeoutMs: 5000,
      exact: true,
    };
    const filled = interpolateStep(step, { field: "用户名", value: "admin" });
    expect(filled.label).toBe("用户名");
    expect(filled.value).toBe("admin");
    expect(filled.timeoutMs).toBe(5000);
    expect(filled.exact).toBe(true);
  });
});

describe("parameter resolution", () => {
  const params: FlowParam[] = [
    { name: "tenant", label: "租户名", required: true },
    { name: "region", label: "区域", default: "cn" },
    { name: "password", label: "密码", secret: true },
  ];

  it("applies defaults and reports which names are secret", () => {
    const { values, secretNames } = resolveParams(params, { tenant: "客户 A" });
    expect(values).toEqual({ tenant: "客户 A", region: "cn", password: "" });
    expect(secretNames).toEqual(["password"]);
  });

  it("reports a missing required parameter by its display label", () => {
    expect(() => resolveParams(params, {})).toThrow(/缺少参数：租户名/);
  });

  it("rejects a parameter the flow does not declare", () => {
    // Otherwise a typo falls back to the default and the run quietly uses the
    // wrong value.
    expect(() => resolveParams(params, { tenat: "x", tenant: "y" })).toThrow(/未声明的参数：tenat/);
  });
});

describe("step summaries", () => {
  it("describes each action in one line", () => {
    expect(summarizeStep({ action: "fill", label: "租户名称", value: "{{t}}" })).toEqual({
      action: "fill",
      target: "租户名称",
      detail: "{{t}}",
    });
    expect(summarizeStep({ action: "click", text: "创建租户" }).target).toBe("创建租户");
    expect(summarizeStep({ action: "wait", condition: "text", expect: "创建成功" }).detail).toBe(
      "创建成功",
    );
    expect(summarizeStep({ action: "read", label: "订单号", as: "orderNo" }).detail).toBe(
      "→ orderNo",
    );
  });

  it("summarises the new actions by what the row needs to say", () => {
    expect(summarizeStep({ action: "scroll", deltaY: 600 })).toEqual({
      action: "scroll",
      target: "",
      detail: "纵向 600",
    });
    expect(summarizeStep({ action: "drag", fromText: "任务 A", toText: "已完成" }).detail).toBe(
      "→ 已完成",
    );
    expect(
      summarizeStep({ action: "setFiles", label: "附件", value: "a.txt\nb.txt" }).detail,
    ).toBe("2 个文件");
    expect(summarizeStep({ action: "dialog", accept: false }).detail).toBe("取消");
    expect(summarizeStep({ action: "viewport", width: 390, height: 844 }).detail).toBe("390×844");
    expect(summarizeStep({ action: "viewport" }).detail).toBe("恢复自适应");
    expect(summarizeStep({ action: "device" }).detail).toBe("清除设备");
    expect(summarizeStep({ action: "reload", ignoreCache: true }).detail).toBe("清空缓存");
    expect(summarizeStep({ action: "check", label: "记住我", checked: false }).detail).toBe(
      "取消勾选",
    );
  });
});

describe("flow url resolution", () => {
  // 站点往往不装在域名根上：`/` 开头的路径落在站点的路径前缀下，而不是
  // `new URL` 标准语义的域名根——那会让每一个首跑的流程都踩坑。
  const APP = "http://127.0.0.1:44060/app";

  it("joins root-relative paths onto the site's path prefix", () => {
    expect(resolveFlowUrl("/list", APP)).toBe("http://127.0.0.1:44060/app/list");
  });

  it("keeps working when the site is at the domain root", () => {
    expect(resolveFlowUrl("/list", "http://127.0.0.1:44060/")).toBe(
      "http://127.0.0.1:44060/list",
    );
    expect(resolveFlowUrl("/list", "http://127.0.0.1:44060")).toBe("http://127.0.0.1:44060/list");
  });

  it("resolves bare relative segments by URL rules", () => {
    // 无尾斜杠的 base 的目录是它的上级，标准语义替换最后一段。
    expect(resolveFlowUrl("list", APP)).toBe("http://127.0.0.1:44060/list");
    expect(resolveFlowUrl("list", "http://127.0.0.1:44060/app/")).toBe(
      "http://127.0.0.1:44060/app/list",
    );
  });

  it("allows climbing out of a prefix with ../", () => {
    // URL 常规：无尾斜杠的 base 最后一段是文件，`../` 先弹它再上溯。
    expect(resolveFlowUrl("../up", "http://127.0.0.1:44060/app/sub")).toBe(
      "http://127.0.0.1:44060/up",
    );
    // 尾斜杠让 `sub/` 成为目录，`../` 只上溯一级。
    expect(resolveFlowUrl("../up", "http://127.0.0.1:44060/app/sub/")).toBe(
      "http://127.0.0.1:44060/app/up",
    );
    // `/` 开头的路径先拼上站点前缀，段内 `..` 再规范化。
    expect(resolveFlowUrl("/list/../detail", APP)).toBe("http://127.0.0.1:44060/app/detail");
  });

  it("passes absolute addresses through untouched", () => {
    expect(resolveFlowUrl("http://other.example.com:8080/x?y=1", APP)).toBe(
      "http://other.example.com:8080/x?y=1",
    );
    expect(resolveFlowUrl("https://other.example.com/x", APP)).toBe("https://other.example.com/x");
  });

  it("keeps query strings and fragments of the joined path", () => {
    expect(resolveFlowUrl("/list?page=2#row", APP)).toBe(
      "http://127.0.0.1:44060/app/list?page=2#row",
    );
  });

  it("throws a readable error instead of a URL stack trace", () => {
    expect(() => resolveFlowUrl("/list", "not a url")).toThrow("无法解析地址：/list");
  });
});

describe("login outcome line", () => {
  it("says submitted when the form was submitted for the caller", () => {
    expect(describeLoginOutcome(true)).toBe("已填入并提交，等待跳转");
  });

  it("tells the caller to click submit when the site does not auto-submit", () => {
    expect(describeLoginOutcome(false)).toBe(
      "已填入；站点未开自动提交，需自行点击提交或开 update_site 的 autoSubmit",
    );
  });

  it("reports missing fields before anything about submission", () => {
    expect(describeLoginOutcome(true, ["验证码"])).toBe("已填入账号密码，缺少字段：验证码");
  });
});
