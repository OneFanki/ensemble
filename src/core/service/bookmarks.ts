// 书签与书签目录的增删改、树导入与排序。
import { safeExternalUrl } from "../util/url";
import { randomUUID } from "node:crypto";
import { parseChromiumBookmarks, parseFirefoxBookmarks } from "../bookmarks-import";
import type { BookmarkImportNode, BookmarkSourceKind } from "../bookmarks-import";
import { canonicalBookmarkUrl } from "./internals";
import { Bookmark, BookmarkDraft, BookmarkFolder, BookmarkFolderDraft } from "@shared/types";
import type { Svc } from "./helpers";

/**
 * Adds or renames a bookmark.
 *
 * The URL is validated here rather than when it is opened: a stored bookmark
 * that the surface refuses is a row that fails on click, and by then the user
 * has already forgotten what they were doing. Only http(s) survives, the same
 * rule `normalizeEmbeddedUrl` applies to a typed address.
 *
 * A bare host is accepted (`example.com`) because that is what people paste;
 * https is assumed, which matches what the address bar does with the same
 * input. A scheme that is present but not http(s) is rejected, not rewritten:
 * silently turning `javascript:…` into a "bookmark" is what this check exists
 * to prevent.
 */
export function saveBookmark(svc: Svc, draft: BookmarkDraft): Bookmark {
  const raw = draft.url.trim();
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw);
  const normalized = safeExternalUrl(hasScheme ? raw : `https://${raw}`);
  if (!normalized) throw new Error("书签地址必须是 http(s) 链接");
  const name = draft.name.trim().slice(0, 120) || new URL(normalized).host;
  // Empty means "unfiled", so a cleared folder field is not a folder id of "".
  // A known id is required here rather than silently kept or dropped: saving a
  // bookmark into a folder that does not exist is a bug in the caller, and
  // filing it to unfiled instead would hide that bug behind a moved bookmark.
  const folderId = draft.folderId?.trim() || undefined;
  if (folderId && !svc.data.bookmarkFolders.some((item) => item.id === folderId)) {
    throw new Error("文件夹不存在");
  }
  const now = new Date().toISOString();

  if (draft.id) {
    const existing = svc.data.bookmarks.find((item) => item.id === draft.id);
    if (!existing) throw new Error("书签不存在");
    const movedFolder = (existing.folderId ?? undefined) !== folderId;
    existing.name = name;
    existing.url = normalized;
    if (folderId) existing.folderId = folderId;
    else delete existing.folderId;
    if (movedFolder) {
      // Filing is "append to that folder", not "keep the global slot this
      // bookmark happened to occupy": the old order says nothing about where
      // it belongs among its new siblings.
      existing.order =
        svc.data.bookmarks.reduce(
          (max, item) => (item.id === existing.id ? max : Math.max(max, item.order)),
          -1,
        ) + 1;
    }
    existing.updatedAt = now;
    svc.persist();
    return existing;
  }
  // Sorted after everything else, so the grid keeps the order bookmarks were
  // added in rather than reshuffling when one is edited.
  const order = svc.data.bookmarks.reduce((max, item) => Math.max(max, item.order), -1) + 1;
  const bookmark: Bookmark = {
    id: randomUUID(),
    name,
    url: normalized,
    ...(folderId ? { folderId } : {}),
    order,
    createdAt: now,
    updatedAt: now,
  };
  svc.data.bookmarks.push(bookmark);
  svc.persist();
  return bookmark;
}
/**
 * Adds a folder, or renames and moves an existing one.
 *
 * One call covers all three because they are the same write: the tree owns
 * names and parents, so renaming never touches the bookmarks inside and
 * moving a subtree is a single `parentId` change. Moving under a descendant
 * of the folder itself is refused — that closes a cycle and would detach the
 * subtree from the root.
 */
export function saveBookmarkFolder(svc: Svc, draft: BookmarkFolderDraft): BookmarkFolder {
  const name = draft.name.trim().slice(0, 60);
  if (!name) throw new Error("文件夹名称不能为空");
  const parentId = draft.parentId?.trim() || undefined;
  if (parentId && !svc.data.bookmarkFolders.some((item) => item.id === parentId)) {
    throw new Error("文件夹不存在");
  }
  const now = new Date().toISOString();

  if (draft.id) {
    const existing = svc.data.bookmarkFolders.find((item) => item.id === draft.id);
    if (!existing) throw new Error("文件夹不存在");
    if (parentId && svc.isBookmarkFolderDescendant(parentId, existing.id)) {
      throw new Error("不能把文件夹移动到它自己的子文件夹里");
    }
    existing.name = name;
    if (parentId) existing.parentId = parentId;
    else delete existing.parentId;
    existing.updatedAt = now;
    svc.persist();
    return existing;
  }
  // Append among the new siblings, mirroring how bookmarks are ordered.
  const siblings = svc.data.bookmarkFolders.filter(
    (item) => (item.parentId ?? undefined) === parentId,
  );
  const order = siblings.reduce((max, item) => Math.max(max, item.order), -1) + 1;
  const folder: BookmarkFolder = {
    id: randomUUID(),
    name,
    ...(parentId ? { parentId } : {}),
    order,
    createdAt: now,
    updatedAt: now,
  };
  svc.data.bookmarkFolders.push(folder);
  svc.persist();
  return folder;
}
/** True when `maybeAncestorId` is `folderId` itself or one of its ancestors. */
export function isBookmarkFolderDescendant(svc: Svc, maybeAncestorId: string, folderId: string): boolean {
  let cursor = svc.data.bookmarkFolders.find((item) => item.id === maybeAncestorId);
  while (cursor) {
    if (cursor.id === folderId) return true;
    cursor = cursor.parentId
      ? svc.data.bookmarkFolders.find((item) => item.id === cursor?.parentId)
      : undefined;
  }
  return false;
}
/**
 * Merges one browser profile's bookmarks into the workspace tree.
 *
 * Import is deliberately structure-faithful to the user's own folders and
 * idempotent. Two things are dropped on the way in:
 *
 * - **The browser's scaffolding.** No "Edge 书签" folder, no "收藏夹栏" level:
 *   the importer walks through those containers (see `parseChromiumBookmarks`)
 *   and lands their contents at the top. Two levels of scaffolding in front of
 *   the first folder the user made is exactly the staircase nobody wants.
 * - **URLs already in the workspace.** A stored URL carries
 *   `safeExternalUrl`'s normalization, so both sides go through the same
 *   canonical form.
 *
 * Folders merge by name at the same level: re-importing a profile, or
 * importing Chrome after Edge, fills the existing "编程" folder instead of
 * creating "编程 (2)". Folders that lose every bookmark to the dedupe are
 * pruned, so importing twice leaves the tree as if it had been imported once.
 */
export async function importBookmarksFromSource(svc: Svc, source: {
  kind: BookmarkSourceKind;
  browser: string;
  profile: string;
  file: string;
}): Promise<{ bookmarks: number; folders: number; skipped: number }> {
  const tree =
    source.kind === "firefox"
      ? await parseFirefoxBookmarks(source.file)
      : parseChromiumBookmarks(source.file);
  if (!tree.length) throw new Error("这个配置里没有可导入的书签");
  const now = new Date().toISOString();

  const seen = new Set(svc.data.bookmarks.map((bookmark) => canonicalBookmarkUrl(bookmark.url)));
  const created: BookmarkFolder[] = [];
  let bookmarksAdded = 0;
  let skipped = 0;
  let nextOrder = svc.data.bookmarks.reduce((max, item) => Math.max(max, item.order), -1) + 1;
  /**
   * The folder this level already has under `name`, or a new one.
   *
   * Root level is `""` — unfiled bookmarks live there, so a folder found at
   * the root is a sibling of them, not a child of anything.
   */
  const folderFor = (name: string, parentId: string): BookmarkFolder => {
    const label = name.slice(0, 60) || "未命名文件夹";
    const existing = svc.data.bookmarkFolders.find(
      (folder) => (folder.parentId ?? "") === parentId && folder.name === label,
    );
    if (existing) return existing;
    const siblings = svc.data.bookmarkFolders.filter(
      (folder) => (folder.parentId ?? "") === parentId,
    );
    const folder: BookmarkFolder = {
      id: randomUUID(),
      name: label,
      ...(parentId ? { parentId } : {}),
      order: siblings.reduce((max, item) => Math.max(max, item.order), -1) + 1,
      createdAt: now,
      updatedAt: now,
    };
    svc.data.bookmarkFolders.push(folder);
    created.push(folder);
    return folder;
  };
  const walk = (nodes: BookmarkImportNode[], parentId: string): void => {
    for (const node of nodes) {
      if (node.url) {
        const key = canonicalBookmarkUrl(node.url);
        if (seen.has(key)) {
          skipped += 1;
          continue;
        }
        seen.add(key);
        svc.data.bookmarks.push({
          id: randomUUID(),
          name: node.name || new URL(node.url).host,
          url: safeExternalUrl(node.url) ?? node.url,
          ...(parentId ? { folderId: parentId } : {}),
          order: nextOrder++,
          createdAt: now,
          updatedAt: now,
        });
        bookmarksAdded += 1;
        continue;
      }
      if (!node.children?.length) continue;
      const folder = folderFor(node.name, parentId);
      walk(node.children, folder.id);
    }
  };
  walk(tree, "");

  // A folder is only worth keeping if something landed in its subtree; the
  // dedupe above can empty whole branches of an already-imported profile.
  const hasContent = (folderId: string): boolean =>
    svc.data.bookmarks.some((bookmark) => bookmark.folderId === folderId) ||
    svc.data.bookmarkFolders.some(
      (folder) => folder.parentId === folderId && hasContent(folder.id),
    );
  const empty = created.filter((folder) => !hasContent(folder.id));
  if (empty.length) {
    const emptyIds = new Set(empty.map((folder) => folder.id));
    svc.data.bookmarkFolders = svc.data.bookmarkFolders.filter(
      (folder) => !emptyIds.has(folder.id),
    );
  }

  svc.persist();
  return { bookmarks: bookmarksAdded, folders: created.length - empty.length, skipped };
}
/**
 * Deletes one folder and re-parents its contents one level up.
 *
 * Nothing is destroyed and nothing is orphaned: subfolders stay folders, the
 * bookmarks inside follow to the same parent (or to unfiled at the top), so
 * the delete is always a pure reorganisation the user can undo by hand.
 */
export function deleteBookmarkFolder(svc: Svc, id: string): { folders: number; bookmarks: number } {
  const folder = svc.data.bookmarkFolders.find((item) => item.id === id);
  if (!folder) throw new Error("文件夹不存在");
  const parentId = folder.parentId;
  const now = new Date().toISOString();
  let folders = 0;
  for (const child of svc.data.bookmarkFolders) {
    if (child.parentId !== id) continue;
    if (parentId) child.parentId = parentId;
    else delete child.parentId;
    child.updatedAt = now;
    folders += 1;
  }
  let bookmarks = 0;
  for (const bookmark of svc.data.bookmarks) {
    if (bookmark.folderId !== id) continue;
    if (parentId) bookmark.folderId = parentId;
    else delete bookmark.folderId;
    bookmark.updatedAt = now;
    bookmarks += 1;
  }
  svc.data.bookmarkFolders = svc.data.bookmarkFolders.filter((item) => item.id !== id);
  svc.persist();
  return { folders, bookmarks };
}
/** Stores the icon a tab has, so the grid can draw it without a fetch. */
export function setBookmarkFavicon(svc: Svc, id: string, favicon: string | undefined): Bookmark {
  const bookmark = svc.data.bookmarks.find((item) => item.id === id);
  if (!bookmark) throw new Error("书签不存在");
  if (favicon && favicon.startsWith("data:image/")) bookmark.favicon = favicon;
  else delete bookmark.favicon;
  svc.persist();
  return bookmark;
}
export function deleteBookmark(svc: Svc, id: string): void {
  const before = svc.data.bookmarks.length;
  svc.data.bookmarks = svc.data.bookmarks.filter((item) => item.id !== id);
  if (svc.data.bookmarks.length === before) throw new Error("书签不存在");
  svc.persist();
}
/**
 * Deletes a hand-picked selection in one pass.
 *
 * Folders go with their whole subtree. The single-folder rule re-parents
 * survivors because one delete is a pure reorganisation the user can undo by
 * hand; a picked *set* is a statement that the entries are unwanted, and
 * pouring the contents of every picked folder back onto the list the user is
 * emptying would make clearing a tree a two-step chore. Unknown ids are
 * skipped, so the caller can send the raw selection without pre-filtering.
 * One persist for the whole batch.
 */
export function deleteBookmarksBulk(svc: Svc, 
  bookmarkIds: string[],
  folderIds: string[],
): { folders: number; bookmarks: number } {
  const doomed = new Set(folderIds);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of svc.data.bookmarkFolders) {
      if (folder.parentId && doomed.has(folder.parentId) && !doomed.has(folder.id)) {
        doomed.add(folder.id);
        grew = true;
      }
    }
  }
  const ids = new Set(bookmarkIds);
  const bookmarksBefore = svc.data.bookmarks.length;
  const foldersBefore = svc.data.bookmarkFolders.length;
  svc.data.bookmarks = svc.data.bookmarks.filter(
    (item) => !ids.has(item.id) && !(item.folderId && doomed.has(item.folderId)),
  );
  svc.data.bookmarkFolders = svc.data.bookmarkFolders.filter((item) => !doomed.has(item.id));
  svc.persist();
  // Counts come from the arrays themselves: a picked id that names nothing
  // deletes nothing and must not be counted as a folder.
  return {
    folders: foldersBefore - svc.data.bookmarkFolders.length,
    bookmarks: bookmarksBefore - svc.data.bookmarks.length,
  };
}
/** Moves a bookmark to an explicit position and renumbers the rest. */
export function moveBookmark(svc: Svc, id: string, toIndex: number): void {
  const from = svc.data.bookmarks.findIndex((item) => item.id === id);
  if (from < 0) throw new Error("书签不存在");
  const [moved] = svc.data.bookmarks.splice(from, 1);
  if (!moved) return;
  const target = Math.max(0, Math.min(svc.data.bookmarks.length, Math.trunc(toIndex)));
  svc.data.bookmarks.splice(target, 0, moved);
  svc.data.bookmarks.forEach((item, index) => {
    item.order = index;
  });
  svc.persist();
}
/**
 * Moves a folder among its siblings.
 *
 * `order` only ranks siblings, so a reorder is scoped to one parent: a drop
 * across levels would have no meaning. Changing the parent stays in
 * {@link saveBookmarkFolder}, which also owns the cycle check.
 */
export function moveBookmarkFolder(svc: Svc, id: string, toIndex: number): void {
  const folder = svc.data.bookmarkFolders.find((item) => item.id === id);
  if (!folder) throw new Error("文件夹不存在");
  const parentId = folder.parentId ?? undefined;
  const siblings = svc.data.bookmarkFolders
    .filter((item) => (item.parentId ?? undefined) === parentId)
    .sort((left, right) => left.order - right.order);
  const from = siblings.findIndex((item) => item.id === id);
  if (from < 0) return;
  const [moved] = siblings.splice(from, 1);
  if (!moved) return;
  const target = Math.max(0, Math.min(siblings.length, Math.trunc(toIndex)));
  siblings.splice(target, 0, moved);
  // Renumber the whole sibling set: imported trees can arrive with gaps or
  // duplicate keys, and only a dense sequence keeps the next drop predictable.
  siblings.forEach((item, index) => {
    item.order = index;
  });
  svc.persist();
}
