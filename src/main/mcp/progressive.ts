// 渐进式 MCP 工具发现：对外暴露精简元工具与一句话目录，按需读取完整 schema 并委派执行。
import { suggestNames } from "@core/util/name-suggestions";
import type { ToolDefinition, ToolKind } from "./types";

export interface McpToolListEntry {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const PROGRESSIVE_DESCRIBE_TOOL = "describe_tools";
export const PROGRESSIVE_CALL_TOOL = "call_tool";

const DOMAIN_ORDER = [
  "工作区与设置",
  "站点与账号",
  "视图与外部浏览器",
  "流程与书签",
  "标签与导航",
  "页面读取与监控",
  "页面交互与脚本",
  "布局与视图编排",
] as const;

type ToolDomain = (typeof DOMAIN_ORDER)[number];

/** 根据工具名归类到固定域，目录分组随真实工具列表自动同步。 */
export function toolDomain(name: string): ToolDomain {
  if (
    name === "get_workspace_summary" ||
    name === "update_settings" ||
    name === "list_layouts" ||
    name === "list_browser_engines" ||
    name === "resolve_browser_target"
  ) {
    return "工作区与设置";
  }
  if (name.includes("_site") || name.includes("_identit") || name === "set_password") {
    return "站点与账号";
  }
  if (
    name.includes("external_browser") ||
    name === "list_views" ||
    name === "create_view" ||
    name === "update_view" ||
    name === "delete_view" ||
    name === "copy_view_to_site" ||
    name === "create_layout_preset"
  ) {
    return "视图与外部浏览器";
  }
  if (name.includes("flow") || name.includes("bookmark")) {
    return "流程与书签";
  }
  if (
    name === "list_browser_tabs" ||
    name === "open_browser_tab" ||
    name === "open_browser_view" ||
    name === "close_browser_tab" ||
    name === "close_browser_view" ||
    name === "navigate_browser_tab" ||
    name === "go_back_browser_tab" ||
    name === "go_forward_browser_tab" ||
    name === "reload_browser_tab" ||
    name === "activate_browser_tab" ||
    name === "move_browser_tab" ||
    name === "pop_out_browser_tab" ||
    name === "dock_browser_tab"
  ) {
    return "标签与导航";
  }
  if (
    name.startsWith("read_browser_") ||
    name === "wait_browser_condition" ||
    name === "check_browser_element_visible" ||
    name === "find_browser_element" ||
    name === "measure_browser_performance" ||
    name === "screenshot_browser_tab" ||
    name === "list_browser_init_scripts"
  ) {
    return "页面读取与监控";
  }
  if (
    name === "set_browser_layout" ||
    name === "pin_browser_tab" ||
    name === "compose_view" ||
    name === "set_browser_viewport" ||
    name === "reset_browser_viewport" ||
    name === "set_browser_muted" ||
    name === "set_browser_emulation"
  ) {
    return "布局与视图编排";
  }
  return "页面交互与脚本";
}

/** 提取描述首句作为一句话摘要，上限 68 字，避免目录膨胀。 */
export function firstSentence(description: string, maxChars = 68): string {
  const clean = description.replace(/\s+/g, " ").trim();
  const stop = clean.search(/[。！？\n]|(?:\.\s)/);
  const sentence = stop > 0 ? clean.slice(0, stop) : clean;
  if (sentence.length <= maxChars) return sentence;
  return `${sentence.slice(0, maxChars - 1)}…`;
}

/** 构造分组的一句话工具目录，类似 Skills 摘要索引。 */
export function buildProgressiveCatalog(tools: ToolDefinition[]): string {
  const visible = tools.filter((tool) => !tool.hidden);
  const grouped = new Map<ToolDomain, ToolDefinition[]>();
  for (const domain of DOMAIN_ORDER) grouped.set(domain, []);
  for (const tool of visible) {
    grouped.get(toolDomain(tool.name))?.push(tool);
  }
  const lines: string[] = [];
  for (const domain of DOMAIN_ORDER) {
    const items = grouped.get(domain);
    if (!items || items.length === 0) continue;
    lines.push(`[${domain}]`);
    for (const tool of items) {
      lines.push(`- ${tool.name} (${tool.kind}): ${firstSentence(tool.description)}`);
    }
  }
  return lines.join("\n");
}

/** 渐进式模式下 `tools/list` 对外广播的精简工具集。 */
export function buildProgressiveToolList(tools: ToolDefinition[]): McpToolListEntry[] {
  const catalog = buildProgressiveCatalog(tools);
  return [
    {
      name: PROGRESSIVE_DESCRIBE_TOOL,
      description: [
        "按需读取一个或多个 Ensemble 工具的完整说明与参数 schema，避免在会话初始加载全部工具定义。传 names 批量查看具体工具，传 query 按关键词检索；读完后用 call_tool 调用。",
        "",
        "可用工具速览：",
        catalog,
      ].join("\n"),
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          names: {
            type: "array",
            items: { type: "string" },
            description: "要读取完整用法的工具名列表，可一次传多个",
          },
          query: {
            type: "string",
            description: "按关键词搜索工具名与描述（不区分大小写）",
          },
          category: {
            type: "string",
            description: "按分组名过滤，例如「页面交互与脚本」「流程与书签」",
          },
        },
      },
    },
    {
      name: PROGRESSIVE_CALL_TOOL,
      description:
        "按名称调用任意 Ensemble 工具。首次使用陌生工具前先用 describe_tools 读取参数 schema；调用时完整遵守目标工具的权限档位、站点来源审批闸门与凭据脱敏规则。",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["name"],
        properties: {
          name: {
            type: "string",
            description: "要调用的目标工具名，例如 open_browser_tab、run_browser_script",
          },
          arguments: {
            type: "object",
            description: "传给目标工具的参数对象，键与结构与目标工具的 inputSchema 一致",
          },
        },
      },
    },
  ];
}

export interface DescribedToolSchema {
  name: string;
  kind: ToolKind;
  category: ToolDomain;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** 执行 `describe_tools`：支持按名称批量读取、关键词检索或列出精简目录。 */
export function describeProgressiveTools(
  tools: ToolDefinition[],
  args: Record<string, unknown>,
): Record<string, unknown> {
  const visible = tools.filter((tool) => !tool.hidden);
  const byName = new Map(visible.map((tool) => [tool.name, tool]));
  const visibleNames = visible.map((tool) => tool.name);

  const rawNames = Array.isArray(args["names"])
    ? (args["names"] as unknown[]).filter(
        (item): item is string => typeof item === "string" && item.trim() !== "",
      )
    : [];
  const query = typeof args["query"] === "string" ? args["query"].trim().toLowerCase() : "";
  const category = typeof args["category"] === "string" ? args["category"].trim() : "";

  const toSchema = (tool: ToolDefinition): DescribedToolSchema => ({
    name: tool.name,
    kind: tool.kind,
    category: toolDomain(tool.name),
    description: tool.description,
    inputSchema: tool.inputSchema,
  });

  if (rawNames.length > 0) {
    const found: DescribedToolSchema[] = [];
    const missing: Array<{ name: string; suggestions: string[] }> = [];
    const seen = new Set<string>();
    for (const raw of rawNames) {
      const name = raw.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const exact = byName.get(name);
      if (exact) {
        found.push(toSchema(exact));
      } else {
        missing.push({ name, suggestions: suggestNames(name, visibleNames) });
      }
    }
    return {
      tools: found,
      ...(missing.length > 0 ? { missing } : {}),
    };
  }

  if (query || category) {
    const matched = visible.filter((tool) => {
      const domain = toolDomain(tool.name);
      if (category && domain !== category) return false;
      if (!query) return true;
      return (
        tool.name.toLowerCase().includes(query) ||
        tool.description.toLowerCase().includes(query) ||
        domain.toLowerCase().includes(query)
      );
    });
    const limit = 15;
    return {
      tools: matched.slice(0, limit).map(toSchema),
      totalMatched: matched.length,
      ...(matched.length > limit ? { truncated: true } : {}),
    };
  }

  return {
    total: visible.length,
    categories: [...DOMAIN_ORDER],
    tools: visible.map((tool) => ({
      name: tool.name,
      kind: tool.kind,
      category: toolDomain(tool.name),
      summary: firstSentence(tool.description),
    })),
  };
}
