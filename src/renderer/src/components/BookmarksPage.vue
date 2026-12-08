<script setup lang="ts">
import type { Bookmark, BookmarkDraft, BookmarkFolder, BookmarkFolderDraft } from "@shared/types";
import { Bookmark as BookmarkIcon, Folder, Plus, Trash2 } from "lucide-vue-next";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useConfirmStore } from "../stores/confirm";
import { useWorkspaceStore } from "../stores/workspace";
import BookmarkDialog from "./BookmarkDialog.vue";
import BookmarkFolderDialog from "./BookmarkFolderDialog.vue";
import BookmarkImportDialog from "./BookmarkImportDialog.vue";
import BookmarkFolderTree from "./bookmarks/BookmarkFolderTree.vue";
import BookmarkListPane from "./bookmarks/BookmarkListPane.vue";
import {
  type BookmarkCrumb,
  type BookmarkSelection,
  type BookmarkTreeRow,
  bookmarkPickKey,
} from "./bookmarks/types";
import { useBookmarkDrag } from "./bookmarks/useBookmarkDrag";
import AppButton from "./ui/AppButton.vue";
import EmptyState from "./ui/EmptyState.vue";
import PageHeader from "./ui/PageHeader.vue";
import SplitPane from "./ui/SplitPane.vue";

/**
 * Bookmark management, away from the new-tab page.
 *
 * The page behaves like a file manager, because that is the interaction users
 * already know: the tree on the left and the breadcrumb above the list both
 * navigate, the list shows one folder's own subfolders and bookmarks, and
 * rows drag — onto a folder (tree node or folder row) to file them, onto
 * another row to reorder. 「全部」 is the root of that world, so it lists
 * top-level folders and unfiled bookmarks instead of one flat cross-folder
 * pile; nothing here is ever a flat dump of the whole tree.
 */
const workspace = useWorkspaceStore();
const confirm = useConfirmStore();
const { t } = useI18n();

const bookmarks = computed(() => workspace.bookmarks);
const folders = computed(() => workspace.bookmarkFolders);

/** Children by parent id; `folders` arrives sorted, and children keep that order. */
const childrenOf = computed(() => {
  const map = new Map<string, BookmarkFolder[]>();
  for (const folder of folders.value) {
    if (!folder.parentId) continue;
    const list = map.get(folder.parentId) ?? [];
    list.push(folder);
    map.set(folder.parentId, list);
  }
  return map;
});

/** A folder's own bookmarks, not its subtree's — every badge is a per-level count. */
function countOf(folderId: string): number {
  return bookmarks.value.filter((bookmark) => bookmark.folderId === folderId).length;
}

/** Bookmarks that belong to no folder — the root row's count. */
const unfiledCount = computed(
  () => bookmarks.value.filter((bookmark) => !bookmark.folderId).length,
);

/**
 * Collapsed rather than expanded ids: a folder created after the page loaded is
 * visible without anyone updating the set, which is what an "expanded" set
 * would need.
 */
const collapsed = ref(new Set<string>());

function toggle(folder: BookmarkFolder): void {
  const next = new Set(collapsed.value);
  if (next.has(folder.id)) next.delete(folder.id);
  else next.add(folder.id);
  collapsed.value = next;
}

const selected = ref<BookmarkSelection>({ kind: "all" });

/** Ancestors of a folder, root first — the breadcrumb walks the same chain. */
function ancestorsOf(folderId: string): BookmarkFolder[] {
  const chain: BookmarkFolder[] = [];
  let cursor = folders.value.find((folder) => folder.id === folderId);
  while (cursor) {
    chain.unshift(cursor);
    cursor = cursor.parentId
      ? folders.value.find((folder) => folder.id === cursor?.parentId)
      : undefined;
  }
  return chain;
}

/** Full path label for the row's move dropdown, where depth cannot be drawn. */
function pathOf(folderId: string): string {
  return ancestorsOf(folderId)
    .map((folder) => folder.name)
    .join(" / ");
}

const folderOptions = computed(() => [
  { value: "", label: t("app.bookmarkFolderNone") },
  ...folders.value.map((folder) => ({ value: folder.id, label: pathOf(folder.id) })),
]);

const crumbs = computed<BookmarkCrumb[]>(() => {
  const items: BookmarkCrumb[] = [
    { label: t("app.bookmarkAllFolders"), select: { kind: "all" } },
  ];
  if (selected.value.kind === "folder") {
    for (const folder of ancestorsOf(selected.value.id)) {
      items.push({ label: folder.name, select: { kind: "folder", id: folder.id } });
    }
  }
  return items;
});

/** The open folder's own content: subfolders to enter, then its bookmarks. */
const view = computed(() => {
  const current = selected.value;
  if (current.kind === "all") {
    return {
      folders: folders.value.filter((folder) => !folder.parentId),
      bookmarks: bookmarks.value.filter((bookmark) => !bookmark.folderId),
    };
  }
  return {
    folders: childrenOf.value.get(current.id) ?? [],
    bookmarks: bookmarks.value.filter((bookmark) => bookmark.folderId === current.id),
  };
});

/** Tree rows as a flat walk of the expanded tree, so one v-for draws any depth. */
const treeRows = computed<BookmarkTreeRow[]>(() => {
  const out: BookmarkTreeRow[] = [];
  const walk = (list: BookmarkFolder[], depth: number) => {
    for (const folder of list) {
      const children = childrenOf.value.get(folder.id) ?? [];
      out.push({ folder, depth, hasChildren: children.length > 0 });
      if (children.length && !collapsed.value.has(folder.id)) walk(children, depth + 1);
    }
  };
  walk(
    folders.value.filter((folder) => !folder.parentId),
    0,
  );
  return out;
});

/** Dialog state; `null` means closed. The parent performs the actual saves. */
const bookmarkDialog = ref<{ draft: BookmarkDraft } | null>(null);
const folderDialog = ref<{ draft: BookmarkFolderDraft; self?: BookmarkFolder } | null>(null);
const importDialog = ref(false);

function openNewBookmark(): void {
  bookmarkDialog.value = {
    draft: {
      name: "",
      url: "",
      // A folder open on the left is where a new bookmark expects to land.
      ...(selected.value.kind === "folder" ? { folderId: selected.value.id } : {}),
    },
  };
}

function openEditBookmark(bookmark: Bookmark): void {
  bookmarkDialog.value = {
    draft: {
      id: bookmark.id,
      name: bookmark.name,
      url: bookmark.url,
      folderId: bookmark.folderId ?? "",
    },
  };
}

async function onBookmarkSave(draft: BookmarkDraft): Promise<void> {
  // The store's run() turns a failure into an error toast and returns
  // undefined — the falsy check is what keeps success from lying.
  if (await workspace.saveBookmark(draft)) bookmarkDialog.value = null;
}

function openNewFolder(parentId?: string): void {
  folderDialog.value = { draft: { name: "", ...(parentId ? { parentId } : {}) } };
}

function openEditFolder(folder: BookmarkFolder): void {
  folderDialog.value = {
    draft: { id: folder.id, name: folder.name, parentId: folder.parentId ?? "" },
    self: folder,
  };
}

async function onFolderSave(draft: BookmarkFolderDraft): Promise<void> {
  const editing = Boolean(draft.id);
  if (!(await workspace.saveBookmarkFolder(draft))) return;
  folderDialog.value = null;
  workspace.notify(
    editing
      ? t("app.bookmarkFolderUpdated", { name: draft.name })
      : t("app.bookmarkFolderCreated", { name: draft.name }),
    "success",
  );
}

async function openImport(): Promise<void> {
  importDialog.value = true;
  await workspace.loadBookmarkImportSources();
}

async function removeFolder(folder: BookmarkFolder): Promise<void> {
  const ok = await confirm.ask({
    title: t("app.bookmarkFolderDeleteTitle"),
    body: t("app.bookmarkFolderDeleteBody", { name: folder.name }),
    confirmLabel: t("app.delete"),
    tone: "danger",
  });
  if (!ok) return;
  // Capture the subtree first: after the delete the ids are re-parented and the
  // question "was the open folder inside?" must be answered with the old shape.
  const doomed = new Set<string>([folder.id]);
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
  if (!(await workspace.deleteBookmarkFolder(folder.id))) return;
  workspace.notify(t("app.bookmarkFolderDeleted", { name: folder.name }), "success");
  if (selected.value.kind === "folder" && doomed.has(selected.value.id)) {
    selected.value = { kind: "all" };
  }
}

async function remove(bookmark: Bookmark): Promise<void> {
  const ok = await confirm.ask({
    title: t("app.bookmarkRemove"),
    body: bookmark.name,
    confirmLabel: t("app.delete"),
    tone: "danger",
  });
  if (!ok) return;
  await workspace.deleteBookmark(bookmark.id);
}

// --- Bulk selection ---------------------------------------------------------
const picking = ref(false);
const picked = ref(new Set<string>());

function togglePick(kind: "folder" | "bookmark", id: string): void {
  const next = new Set(picked.value);
  const key = bookmarkPickKey(kind, id);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  picked.value = next;
}

function startPicking(): void {
  picking.value = true;
  picked.value = new Set();
}

function stopPicking(): void {
  picking.value = false;
  picked.value = new Set();
}

/** Escape leaves picking mode, the way a file manager's selection does. */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && picking.value) stopPicking();
}

onMounted(() => window.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));

function onFolderRowClick(folder: BookmarkFolder): void {
  if (picking.value) togglePick("folder", folder.id);
  else selected.value = { kind: "folder", id: folder.id };
}

/** Folder ids picked outright; the subtree they imply is counted, not listed. */
const pickedFolderIds = computed(() =>
  [...picked.value].filter((key) => key.startsWith("f:")).map((key) => key.slice(2)),
);

/** Whole subtree of the picked folders — the same math the core delete runs. */
const doomedFolderIds = computed(() => {
  const doomed = new Set(pickedFolderIds.value);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders.value) {
      if (folder.parentId && doomed.has(folder.parentId) && !doomed.has(folder.id)) {
        doomed.add(folder.id);
        grew = true;
      }
    }
  }
  return doomed;
});

const pickedCounts = computed(() => ({
  folders: pickedFolderIds.value.length,
  bookmarks: bookmarks.value.filter(
    (bookmark) =>
      picked.value.has(bookmarkPickKey("bookmark", bookmark.id)) ||
      (bookmark.folderId && doomedFolderIds.value.has(bookmark.folderId)),
  ).length,
}));

function pickAllVisible(): void {
  const next = new Set<string>();
  for (const folder of view.value.folders) next.add(bookmarkPickKey("folder", folder.id));
  for (const bookmark of view.value.bookmarks) next.add(bookmarkPickKey("bookmark", bookmark.id));
  picked.value = next;
}

async function removePicked(): Promise<void> {
  const bookmarkIds = [...picked.value]
    .filter((key) => key.startsWith("b:"))
    .map((key) => key.slice(2));
  const folderIds = pickedFolderIds.value;
  if (bookmarkIds.length === 0 && folderIds.length === 0) return;
  const { folders: folderCount, bookmarks: bookmarkCount } = pickedCounts.value;
  const ok = await confirm.ask({
    title: t("app.bookmarksBulkDeleteTitle"),
    body: t("app.bookmarksBulkDeleteBody", {
      folders: folderCount,
      bookmarks: bookmarkCount,
    }),
    confirmLabel: t("app.delete"),
    tone: "danger",
  });
  if (!ok) return;
  if (!(await workspace.deleteBookmarksBulk(bookmarkIds, folderIds))) return;
  workspace.notify(
    t("app.bookmarksBulkDeleted", { folders: folderCount, bookmarks: bookmarkCount }),
    "success",
  );
  // The open folder may be picked, or live inside one; either way it is gone.
  if (selected.value.kind === "folder" && doomedFolderIds.value.has(selected.value.id)) {
    selected.value = { kind: "all" };
  }
  stopPicking();
}

/**
 * Moving between folders is the whole point of this page, so it is a select on
 * the row rather than a submenu: one dropdown change, no dialog.
 */
async function moveTo(bookmark: Bookmark, folderId: string): Promise<void> {
  await workspace.saveBookmark({
    id: bookmark.id,
    name: bookmark.name,
    url: bookmark.url,
    folderId: folderId || undefined,
  });
}

const {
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
} = useBookmarkDrag(bookmarks, folders, moveTo);
</script>

<template>
  <section class="page bookmarks-page" @dragleave.self="onDropOnNothing">
    <PageHeader :title="t('app.bookmarksPageTitle')">
      <template #actions>
        <!--
          Picking mode swaps creation for the selection actions: the count, a
          select-all for the folder being viewed, and the delete that goes with
          them. New rows can wait; the user asked to remove rows.
        -->
        <template v-if="picking">
          <span class="pick-count mono">{{ t("app.bookmarksPicked", { count: picked.size }) }}</span>
          <AppButton @click="pickAllVisible">{{ t("app.bookmarksPickAll") }}</AppButton>
          <AppButton variant="danger" :disabled="picked.size === 0" @click="removePicked">
            <Trash2 :size="13" />
            {{ t("app.delete") }}
          </AppButton>
          <AppButton @click="stopPicking">{{ t("app.cancel") }}</AppButton>
        </template>
        <template v-else-if="bookmarks.length || folders.length">
          <AppButton @click="startPicking">{{ t("app.bookmarksPickMode") }}</AppButton>
          <AppButton @click="openImport">{{ t("app.bookmarksPageImport") }}</AppButton>
          <AppButton @click="openNewFolder(selected.kind === 'folder' ? selected.id : undefined)">
            <Folder :size="13" />
            {{ t("app.bookmarksPageNewFolder") }}
          </AppButton>
          <AppButton variant="primary" @click="openNewBookmark">
            <Plus :size="13" />
            {{ t("app.bookmarksPageNew") }}
          </AppButton>
        </template>
      </template>
    </PageHeader>

    <EmptyState v-if="!bookmarks.length && !folders.length" :text="t('app.bookmarksEmpty')">
      <template #icon><BookmarkIcon :size="22" /></template>
      <AppButton @click="openImport">{{ t("app.bookmarksPageImport") }}</AppButton>
      <AppButton variant="primary" @click="openNewBookmark">
        <Plus :size="13" />
        {{ t("app.bookmarksPageNew") }}
      </AppButton>
    </EmptyState>

    <SplitPane v-else dense>
      <template #list>
        <BookmarkFolderTree
          :selected="selected"
          :unfiled-count="unfiledCount"
          :tree-rows="treeRows"
          :collapsed="collapsed"
          :drop-folder="dropFolder"
          :drop-folder-edge="dropFolderEdge"
          :count-of="countOf"
          @select="selected = $event"
          @toggle="toggle"
          @new-folder="openNewFolder"
          @edit-folder="openEditFolder"
          @remove-folder="removeFolder"
          @drag-over-folder="onDragOverFolder"
          @drop-on-folder="onDropOnFolder"
          @drop-into-folder="onDropIntoFolder"
          @drop-on-nothing="onDropOnNothing"
        />
      </template>

      <template #detail>
        <BookmarkListPane
          :selected="selected"
          :crumbs="crumbs"
          :folders="view.folders"
          :bookmarks="view.bookmarks"
          :folder-options="folderOptions"
          :picking="picking"
          :picked="picked"
          :dragging="dragging"
          :drop-folder="dropFolder"
          :drop-folder-edge="dropFolderEdge"
          :drop-row="dropRow"
          :count-of="countOf"
          @select="selected = $event"
          @folder-row-click="onFolderRowClick"
          @toggle-pick-bookmark="togglePick('bookmark', $event)"
          @new-folder="openNewFolder"
          @edit-folder="openEditFolder"
          @remove-folder="removeFolder"
          @edit-bookmark="openEditBookmark"
          @remove-bookmark="remove"
          @move-bookmark="moveTo"
          @drag-start="onDragStart"
          @drag-end="onDragEnd"
          @drag-over-folder="onDragOverFolder"
          @drop-on-folder="onDropOnFolder"
          @drag-over-row="onDragOverRow"
          @drop-on-row="onDropOnRow"
          @drop-on-nothing="onDropOnNothing"
        />
      </template>
    </SplitPane>

    <BookmarkDialog
      v-if="bookmarkDialog"
      :draft="bookmarkDialog.draft"
      :folders="folders"
      @save="onBookmarkSave"
      @close="bookmarkDialog = null"
    />
    <BookmarkFolderDialog
      v-if="folderDialog"
      :draft="folderDialog.draft"
      :folders="folders"
      :self="folderDialog.self"
      @save="onFolderSave"
      @close="folderDialog = null"
    />
    <BookmarkImportDialog v-if="importDialog" @close="importDialog = false" />
  </section>
</template>

<style scoped>
.bookmarks-page {
  gap: 0;
}

.pick-count {
  font-size: var(--fs-sm);
  color: var(--text-secondary);
  margin-right: 4px;
}
</style>
