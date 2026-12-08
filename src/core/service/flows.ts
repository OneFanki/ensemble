// 流程的保存校验与删除。
import { validateFlow } from "@shared/flows";
import type { Flow, FlowDraft } from "@shared/flows";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { t } from "../i18n/translate";
import type { Svc } from "./helpers";

/**
 * Creates or updates a flow.
 *
 * Validation happens here rather than in the dialog so every entry point —
 * UI, IPC and MCP — rejects the same definitions with the same messages. A
 * flow that references an undefined variable would otherwise fail halfway
 * through a run, after it has already touched the page.
 */
export function saveFlow(svc: Svc, draft: FlowDraft): Flow {
  const site = svc.data.sites.find((item) => item.id === draft.siteId);
  if (!site) throw new Error(t("error.siteMissing"));
  const name = draft.name.trim();
  if (!name) throw new Error("流程名称不能为空");
  const params = (draft.params ?? []).map((param) => ({ ...param }));
  const steps = draft.steps.map((step) => ({ ...step }));
  const problems = validateFlow({ params, steps });
  if (problems.length > 0) throw new Error(problems.join("；"));

  const now = new Date().toISOString();
  if (draft.id) {
    const existing = svc.data.flows.find((item) => item.id === draft.id);
    if (!existing) throw new Error("流程不存在");
    Object.assign(existing, {
      siteId: draft.siteId,
      name,
      description: (draft.description ?? "").trim(),
      params,
      steps,
      updatedAt: now,
    });
    svc.persist();
    return existing;
  }

  const flow: Flow = {
    id: randomUUID(),
    siteId: draft.siteId,
    name,
    description: (draft.description ?? "").trim(),
    params,
    steps,
    createdAt: now,
    updatedAt: now,
  };
  svc.data.flows.push(flow);
  svc.persist();
  return flow;
}
export function deleteFlow(svc: Svc, id: string): void {
  const before = svc.data.flows.length;
  svc.data.flows = svc.data.flows.filter((item) => item.id !== id);
  if (svc.data.flows.length === before) throw new Error("流程不存在");
  svc.persist();
}

// ---------- bookmarks ----------
