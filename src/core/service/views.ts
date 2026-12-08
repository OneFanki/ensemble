// 视图、布局编排与流程预设。
import { findLayout, isFreeLayout } from "@shared/layouts";
import { randomUUID } from "node:crypto";
import { setWindowBounds } from "../cdp/browser";
import { roundFraction } from "./internals";
import { Identity, LayoutId, LayoutPreset, LayoutPresetDraft, View, ViewCopyResult, ViewDraft } from "@shared/types";
import { open } from "../credentials/crypto";
import { t } from "../i18n/translate";
import { cdpRegistry } from "../launch/browser";
import type { Svc } from "./helpers";

export function presetFor(svc: Svc, layoutId: LayoutId): LayoutPreset {
  return findLayout(layoutId, svc.data.layoutPresets);
}
/**
 * Keeps assignments honest: only member ids survive, and only slot indices that
 * exist in the referenced preset. Missing entries are filled at launch time in
 * member order, so an old view without assignments still opens sensibly.
 */
export function sanitizeAssignments(svc: Svc, 
  layout: LayoutPreset,
  identityIds: string[],
  assignments: Record<string, number>,
): Record<string, number> {
  if (isFreeLayout(layout)) return {};
  const members = new Set(identityIds);
  const result: Record<string, number> = {};
  for (const [identityId, slotIndex] of Object.entries(assignments ?? {})) {
    if (!members.has(identityId)) continue;
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= layout.slots.length)
      continue;
    result[identityId] = slotIndex;
  }
  return result;
}
export function saveView(svc: Svc, draft: ViewDraft): View {
  const site = svc.data.sites.find((item) => item.id === draft.siteId);
  if (!site) throw new Error(t("error.siteMissing"));
  // Members may come from any site: a view is one screen, not one deployment.
  // `siteId` stays the view's home — it records where the definition was made.
  const known = new Set(svc.data.identities.map((identity) => identity.id));
  const identityIds = draft.identityIds.filter((id) => known.has(id));
  if (identityIds.length === 0) throw new Error(t("error.viewMembers"));

  const layout = svc.presetFor(draft.layoutId);
  const slotAssignments = svc.sanitizeAssignments(layout, identityIds, draft.slotAssignments);
  const now = new Date().toISOString();
  if (draft.id) {
    const existing = svc.data.views.find((item) => item.id === draft.id);
    if (!existing) throw new Error(t("error.viewMissing"));
    Object.assign(existing, {
      name: draft.name,
      identityIds,
      layoutId: layout.id,
      slotAssignments,
      paths: draft.paths,
      updatedAt: now,
    });
    svc.persist();
    return existing;
  }

  const view: View = {
    id: randomUUID(),
    siteId: draft.siteId,
    name: draft.name,
    identityIds,
    layoutId: layout.id,
    slotAssignments,
    paths: draft.paths,
    createdAt: now,
    updatedAt: now,
  };
  svc.data.views.push(view);
  svc.persist();
  return view;
}
/**
 * Copies a view to another site, resolving each member to an identity there.
 *
 * Matching is by username: if the target site already has that account the view
 * just uses it. Otherwise a new identity is created on the target that *references*
 * the source identity's credentials, so the two keep sharing a password until the
 * user detaches one. Session state is never shared — each side has its own
 * profile and partition.
 *
 * The copy is independent (`copiedFrom` records provenance only); syncing later
 * is an explicit action, not live linkage.
 */
export function copyViewToSite(svc: Svc, sourceViewId: string, targetSiteId: string): ViewCopyResult {
  const source = svc.data.views.find((item) => item.id === sourceViewId);
  if (!source) throw new Error(t("error.viewMissing"));
  const target = svc.data.sites.find((item) => item.id === targetSiteId);
  if (!target) throw new Error(t("error.siteMissing"));
  if (target.id === source.siteId) throw new Error(t("error.copySameSite"));

  const createdReferences: string[] = [];
  const reused: string[] = [];
  const skipped: string[] = [];
  const mapped: string[] = [];

  for (const sourceIdentityId of source.identityIds) {
    const from = svc.data.identities.find((item) => item.id === sourceIdentityId);
    if (!from) {
      skipped.push(sourceIdentityId);
      continue;
    }
    const existing = svc.data.identities.find(
      (item) => item.siteId === target.id && item.username === from.username,
    );
    if (existing) {
      mapped.push(existing.id);
      reused.push(from.username);
      continue;
    }
    if (from.passwordMode === "reference") {
      // The source has no credentials of its own, so there is nothing to share;
      // copying it would produce a reference to a reference.
      skipped.push(from.username);
      continue;
    }
    const now = new Date().toISOString();
    const created: Identity = {
      id: randomUUID(),
      siteId: target.id,
      name: from.name,
      username: from.username,
      role: from.role,
      color: from.color,
      passwordMode: "reference",
      credentialFrom: from.id,
      ...(from.startPath ? { startPath: from.startPath } : {}),
      ...(from.engineId ? { engineId: from.engineId } : {}),
      status: "unknown",
      createdAt: now,
      updatedAt: now,
    };
    svc.data.identities.push(created);
    mapped.push(created.id);
    createdReferences.push(from.username);
  }

  if (mapped.length === 0) throw new Error(t("error.copyNoMembers"));

  const layout = svc.presetFor(source.layoutId);
  const view: View = {
    id: randomUUID(),
    siteId: target.id,
    name: source.name,
    identityIds: mapped,
    layoutId: layout.id,
    // Slot assignments are by identity id, so they are rebuilt from member order
    // rather than copied over — the ids are different people on this site.
    slotAssignments: {},
    paths: {},
    copiedFrom: { siteId: source.siteId, viewId: source.id },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  svc.data.views.push(view);
  svc.persist();
  return { view, createdReferences, reused, skipped };
}
export function deleteView(svc: Svc, id: string): void {
  svc.data.views = svc.data.views.filter((item) => item.id !== id);
  if (svc.settings.lastViewId === id) {
    delete svc.settings.lastViewId;
    svc.settingsStore.write(svc.settings);
  }
  svc.persist();
}
/**
 * Moves a view within the list.
 *
 * The stored order *is* the list order: `data.views` is a JSON array, so the
 * order a user drags into is the order that survives a restart, and nothing has
 * to keep a parallel `order` field in sync with it. `toIndex` is the position
 * the view should occupy after the move, counting from 0 in the list the user
 * is looking at.
 */
export function moveView(svc: Svc, id: string, toIndex: number): void {
  const from = svc.data.views.findIndex((item) => item.id === id);
  if (from < 0) throw new Error(t("error.viewMissing"));
  const [moved] = svc.data.views.splice(from, 1);
  if (!moved) return;
  const target = Math.max(0, Math.min(svc.data.views.length, Math.trunc(toIndex)));
  svc.data.views.splice(target, 0, moved);
  svc.persist();
}
/** Switching the preset clears assignments that no longer point at a real slot. */
export function setViewLayout(svc: Svc, viewId: string, layoutId: LayoutId): void {
  const view = svc.data.views.find((item) => item.id === viewId);
  if (!view) throw new Error(t("error.viewMissing"));
  const layout = svc.presetFor(layoutId);
  view.layoutId = layout.id;
  view.slotAssignments = svc.sanitizeAssignments(layout, view.identityIds, view.slotAssignments);
  view.updatedAt = new Date().toISOString();
  svc.persist();
}
export function setViewSlotAssignments(svc: Svc, viewId: string, assignments: Record<string, number>): void {
  const view = svc.data.views.find((item) => item.id === viewId);
  if (!view) throw new Error(t("error.viewMissing"));
  const layout = svc.presetFor(view.layoutId);
  view.slotAssignments = svc.sanitizeAssignments(layout, view.identityIds, assignments);
  view.updatedAt = new Date().toISOString();
  svc.persist();
}
/**
 * Moves the windows a view already has open to match its slot assignments.
 * Dragging a member to another slot is pointless if the browser window does not
 * follow, so this is called right after an assignment change.
 */
export async function retileView(svc: Svc, viewId: string): Promise<void> {
  const view = svc.data.views.find((item) => item.id === viewId);
  if (!view) return;
  const preset = svc.presetFor(view.layoutId);
  const area = svc.workArea();
  const taken = new Set<number>();
  await Promise.all(
    view.identityIds.map(async (identityId, index) => {
      const instance = [...svc.liveInstances.values()].find(
        (item) => item.identityId === identityId,
      );
      if (!instance || instance.mode !== "cdp" || !instance.targetId) return;
      const identity = svc.data.identities.find((item) => item.id === identityId);
      if (!identity) return;
      const slotIndex = svc.resolveSlotIndex(
        preset,
        identity,
        view.slotAssignments,
        taken,
        index,
      );
      taken.add(slotIndex);
      const entry = cdpRegistry.get(instance.id);
      if (!entry) return;
      instance.layoutId = preset.id;
      instance.slotIndex = slotIndex;
      await setWindowBounds(
        entry.browser,
        instance.targetId,
        svc.slotBounds(preset, area, slotIndex),
      ).catch(() => {});
    }),
  );
}

// ---------- layout presets ----------
export function saveLayoutPreset(svc: Svc, draft: LayoutPresetDraft): LayoutPreset {
  const name = draft.name.trim();
  if (!name) throw new Error(t("error.layoutName"));
  const slots = draft.slots
    .filter(
      (slot) =>
        Number.isFinite(slot.x) &&
        Number.isFinite(slot.y) &&
        Number.isFinite(slot.width) &&
        Number.isFinite(slot.height),
    )
    .map((slot) => ({
      x: roundFraction(slot.x),
      y: roundFraction(slot.y),
      width: roundFraction(slot.width),
      height: roundFraction(slot.height),
    }));
  if (slots.length === 0) throw new Error(t("error.layoutSlots"));

  if (draft.id) {
    const existing = svc.data.layoutPresets.find((item) => item.id === draft.id);
    if (!existing) throw new Error(t("error.layoutMissing"));
    Object.assign(existing, { name, slots });
    svc.persist();
    return existing;
  }

  const preset: LayoutPreset = { id: randomUUID(), name, slots, builtin: false };
  svc.data.layoutPresets.push(preset);
  svc.persist();
  return preset;
}
export function deleteLayoutPreset(svc: Svc, id: LayoutId): void {
  const preset = svc.data.layoutPresets.find((item) => item.id === id);
  if (!preset) return;
  svc.data.layoutPresets = svc.data.layoutPresets.filter((item) => item.id !== id);
  // Views must never dangle on a deleted preset; fall back to the default grid.
  for (const view of svc.data.views) {
    if (view.layoutId !== id) continue;
    view.layoutId = "2x2";
    view.slotAssignments = {};
    view.updatedAt = new Date().toISOString();
  }
  svc.persist();
}

// ---------- export / import ----------
