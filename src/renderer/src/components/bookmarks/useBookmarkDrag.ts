import type { Bookmark, BookmarkFolder } from "@shared/types";
import { type ComputedRef, ref } from "vue";
import { useWorkspaceStore } from "../../stores/workspace";
import type { BookmarkDragKind, BookmarkDragState, DropFolderEdge } from "./types";

/**
 * Drag & drop state and handlers for the bookmarks manager.
 *
 * One gesture vocabulary everywhere: a row is dragged, and the drop target
 * decides what happens — a folder files the drag into itself (or reorders
 * siblings on its outer thirds), and a bookmark row receives a reorder.
 */
export function useBookmarkDrag(
  bookmarks: ComputedRef<Bookmark[]>,
  folders: ComputedRef<BookmarkFolder[]>,
  moveTo: (bookmark: Bookmark, folderId: string) => Promise<void>,
) {
  const workspace = useWorkspaceStore();

  const dragging = ref<BookmarkDragState | null>(null);
  /** Folder the pointer is over; `""` is the root (unfiled). Null is no target. */
  const dropFolder = ref<string | null>(null);
  /**
   * Edge of a folder row a dragged folder would land on, for the sibling reorder.
   * `null` means the pointer is in the middle third, where the drop files into
   * the folder instead.
   */
  const dropFolderEdge = ref<DropFolderEdge | null>(null);
  /** Bookmark row the pointer is over, for the reorder rule. */
  const dropRow = ref<string | null>(null);

  function onDragStart(kind: BookmarkDragKind, id: string, event: DragEvent): void {
    dragging.value = { kind, id };
    event.dataTransfer?.setData("text/plain", id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  }

  function onDragEnd(): void {
    dragging.value = null;
    dropFolder.value = null;
    dropFolderEdge.value = null;
    dropRow.value = null;
  }

  /** A folder cannot be filed into itself or its own subtree — the loop cut. */
  function canDropInto(folderId: string): boolean {
    if (!dragging.value) return false;
    if (dragging.value.kind === "bookmark") return true;
    if (dragging.value.id === folderId) return false;
    const doomed = new Set<string>([dragging.value.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const candidate of folders.value) {
        if (candidate.parentId && doomed.has(candidate.parentId) && !doomed.has(candidate.id)) {
          doomed.add(candidate.id);
          grew = true;
        }
      }
    }
    return !doomed.has(folderId);
  }

  /** Sibling folders under one parent, in stored order. */
  function siblingsOf(parentId: string | undefined): BookmarkFolder[] {
    return folders.value
      .filter((folder) => (folder.parentId ?? undefined) === parentId)
      .sort((left, right) => left.order - right.order);
  }

  /** Which third of the row the pointer is in, when a sibling folder is dragged. */
  function folderZone(folderId: string, event: DragEvent): "before" | "into" | "after" {
    const drag = dragging.value;
    if (drag?.kind !== "folder" || drag.id === folderId) return "into";
    const target = folders.value.find((folder) => folder.id === folderId);
    const moving = folders.value.find((folder) => folder.id === drag.id);
    if (!target || !moving) return "into";
    if ((target.parentId ?? undefined) !== (moving.parentId ?? undefined)) return "into";
    const row = event.currentTarget as HTMLElement | null;
    if (!row) return "into";
    const rect = row.getBoundingClientRect();
    // A pointer outside the row is not "the top edge" — it is a drop whose
    // position was never set (programmatic drags do this). Keep the old meaning
    // there instead of turning every such drop into a reorder.
    const offset = event.clientY - rect.top;
    if (offset < 0 || offset > rect.height) return "into";
    const ratio = offset / rect.height;
    if (ratio < 0.3) return "before";
    if (ratio > 0.7) return "after";
    return "into";
  }

  function onDragOverFolder(folderId: string, event: DragEvent): void {
    // The outer thirds of a folder row mean "insert before/after among siblings";
    // the middle keeps the original meaning, "file into this folder". Only a
    // folder can reorder, and only against a sibling — `order` ranks siblings
    // only, so a cross-level drop has no position to mean.
    if (folderId) {
      const zone = folderZone(folderId, event);
      if (zone !== "into") {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        dropFolderEdge.value = { id: folderId, side: zone };
        dropFolder.value = null;
        dropRow.value = null;
        return;
      }
    }
    if (!canDropInto(folderId)) return;
    event.preventDefault();
    dropFolder.value = folderId;
    dropFolderEdge.value = null;
    dropRow.value = null;
  }

  /** Drops on a folder row: a sibling edge reorders, everything else files. */
  async function onDropOnFolder(folderId: string): Promise<void> {
    const drag = dragging.value;
    const edge = dropFolderEdge.value;
    if (drag?.kind === "folder" && edge?.id === folderId) {
      const target = folders.value.find((folder) => folder.id === folderId);
      const siblings = target ? siblingsOf(target.parentId ?? undefined) : [];
      const from = siblings.findIndex((folder) => folder.id === drag.id);
      const to = siblings.findIndex((folder) => folder.id === folderId);
      onDragEnd();
      if (!target || from < 0 || to < 0) return;
      // The service inserts at the final index after the moving row is removed,
      // so the target's index shifts when the drag started above it.
      const base = from < to ? to - 1 : to;
      await workspace.moveBookmarkFolder(drag.id, edge.side === "after" ? base + 1 : base);
      return;
    }
    await onDropIntoFolder(folderId);
  }

  async function onDropIntoFolder(folderId: string): Promise<void> {
    const drag = dragging.value;
    onDragEnd();
    if (!drag) return;
    const parentId = folderId || undefined;
    if (drag.kind === "bookmark") {
      const bookmark = bookmarks.value.find((item) => item.id === drag.id);
      if (bookmark) await moveTo(bookmark, folderId);
      return;
    }
    const folder = folders.value.find((item) => item.id === drag.id);
    if (folder && folder.parentId !== parentId) {
      await workspace.saveBookmarkFolder({ id: folder.id, name: folder.name, parentId });
    }
  }

  function onDragOverRow(bookmark: Bookmark, event: DragEvent): void {
    if (dragging.value?.kind !== "bookmark" || dragging.value.id === bookmark.id) return;
    event.preventDefault();
    dropRow.value = bookmark.id;
    dropFolder.value = null;
    // A bookmark row ends the folder-edge gesture; without this the edge line
    // stayed lit on the folder row the pointer had already left.
    dropFolderEdge.value = null;
  }

  async function onDropOnRow(bookmark: Bookmark): Promise<void> {
    const drag = dragging.value;
    onDragEnd();
    if (!drag || drag.id === bookmark.id) return;
    // Dropping on a row takes that row's place, which is exactly the index the
    // service's splice-out-then-insert produces.
    const targetIndex = bookmarks.value.findIndex((item) => item.id === bookmark.id);
    if (targetIndex >= 0) await workspace.moveBookmark(drag.id, targetIndex);
  }

  function onDropOnNothing(): void {
    // Leaving the list clears the highlight; the drag itself ends with onDragEnd.
    dropFolder.value = null;
    dropFolderEdge.value = null;
    dropRow.value = null;
  }

  return {
    dragging,
    dropFolder,
    dropFolderEdge,
    dropRow,
    onDragStart,
    onDragEnd,
    onDragOverFolder,
    onDropOnFolder,
    onDropIntoFolder,
    onDragOverRow,
    onDropOnRow,
    onDropOnNothing,
  };
}
