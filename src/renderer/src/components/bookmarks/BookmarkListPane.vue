<script setup lang="ts">
import type { Bookmark, BookmarkFolder } from "@shared/types";
import { Check, Folder, Pencil, Plus, Star, Trash2 } from "lucide-vue-next";
import { useI18n } from "vue-i18n";
import SelectField from "../SelectField.vue";
import IconButton from "../ui/IconButton.vue";
import {
  type BookmarkCrumb,
  type BookmarkDragKind,
  type BookmarkDragState,
  type BookmarkSelection,
  bookmarkPickKey,
  type DropFolderEdge,
  type FolderSelectOption,
} from "./types";

defineProps<{
  selected: BookmarkSelection;
  crumbs: BookmarkCrumb[];
  folders: BookmarkFolder[];
  bookmarks: Bookmark[];
  folderOptions: FolderSelectOption[];
  picking: boolean;
  picked: Set<string>;
  dragging: BookmarkDragState | null;
  dropFolder: string | null;
  dropFolderEdge: DropFolderEdge | null;
  dropRow: string | null;
  countOf: (folderId: string) => number;
}>();

const emit = defineEmits<{
  select: [selection: BookmarkSelection];
  folderRowClick: [folder: BookmarkFolder];
  togglePickBookmark: [bookmarkId: string];
  newFolder: [parentId: string];
  editFolder: [folder: BookmarkFolder];
  removeFolder: [folder: BookmarkFolder];
  editBookmark: [bookmark: Bookmark];
  removeBookmark: [bookmark: Bookmark];
  moveBookmark: [bookmark: Bookmark, folderId: string];
  dragStart: [kind: BookmarkDragKind, id: string, event: DragEvent];
  dragEnd: [];
  dragOverFolder: [folderId: string, event: DragEvent];
  dropOnFolder: [folderId: string];
  dragOverRow: [bookmark: Bookmark, event: DragEvent];
  dropOnRow: [bookmark: Bookmark];
  dropOnNothing: [];
}>();

const { t } = useI18n();
</script>

<template>
  <div class="list" @dragleave.self="emit('dropOnNothing')">
    <nav class="crumbs" :aria-label="t('app.bookmarks')">
      <template v-for="(crumb, index) in crumbs" :key="index">
        <span v-if="index > 0" class="crumb-sep">/</span>
        <button
          type="button"
          class="crumb"
          :disabled="index === crumbs.length - 1"
          @click="emit('select', crumb.select)"
        >
          {{ crumb.label }}
        </button>
      </template>
    </nav>

    <p v-if="!folders.length && !bookmarks.length" class="empty-line in-folder">
      {{ selected.kind === "all" ? t("app.bookmarksEmpty") : t("app.bookmarkFolderEmpty") }}
    </p>

    <div v-else class="rows">
      <!-- Subfolders first, the way a file manager lists a directory. -->
      <div
        v-for="folder in folders"
        :key="folder.id"
        class="row folder"
        :class="{
          drop: dropFolder === folder.id,
          dragging: dragging?.id === folder.id,
          picked: picking && picked.has(bookmarkPickKey('folder', folder.id)),
          'drop-before': dropFolderEdge?.id === folder.id && dropFolderEdge.side === 'before',
          'drop-after': dropFolderEdge?.id === folder.id && dropFolderEdge.side === 'after',
        }"
        :draggable="!picking"
        role="button"
        tabindex="0"
        @click="emit('folderRowClick', folder)"
        @keydown.enter.prevent="emit('folderRowClick', folder)"
        @dragstart="emit('dragStart', 'folder', folder.id, $event)"
        @dragend="emit('dragEnd')"
        @dragover="emit('dragOverFolder', folder.id, $event)"
        @drop.prevent="emit('dropOnFolder', folder.id)"
      >
        <span
          v-if="picking"
          class="pick-box"
          :class="{ on: picked.has(bookmarkPickKey('folder', folder.id)) }"
        >
          <Check v-if="picked.has(bookmarkPickKey('folder', folder.id))" :size="10" />
        </span>
        <span class="row-icon"><Folder :size="11" /></span>
        <span class="row-name">{{ folder.name }}</span>
        <span class="row-url mono">{{
          t("app.bookmarkFolderRowHint", { count: countOf(folder.id) })
        }}</span>
        <span v-if="!picking" class="tree-actions" @click.stop @keydown.stop>
          <IconButton
            reveal-on-row
            :ariaLabel="t('app.bookmarksPageNewFolder')"
            @click="emit('newFolder', folder.id)"
          >
            <Plus :size="11" />
          </IconButton>
          <IconButton
            reveal-on-row
            :ariaLabel="t('app.bookmarkEdit')"
            @click="emit('editFolder', folder)"
          >
            <Pencil :size="11" />
          </IconButton>
          <IconButton
            reveal-on-row
            variant="danger"
            :ariaLabel="t('app.bookmarkFolderDeleteTitle')"
            @click="emit('removeFolder', folder)"
          >
            <Trash2 :size="11" />
          </IconButton>
        </span>
      </div>

      <div
        v-for="bookmark in bookmarks"
        :key="bookmark.id"
        class="row"
        :class="{
          drop: dropRow === bookmark.id,
          dragging: dragging?.id === bookmark.id,
          picked: picking && picked.has(bookmarkPickKey('bookmark', bookmark.id)),
        }"
        :draggable="!picking"
        role="button"
        tabindex="0"
        @click="picking && emit('togglePickBookmark', bookmark.id)"
        @keydown.enter.prevent="picking && emit('togglePickBookmark', bookmark.id)"
        @dragstart="emit('dragStart', 'bookmark', bookmark.id, $event)"
        @dragend="emit('dragEnd')"
        @dragover="emit('dragOverRow', bookmark, $event)"
        @drop.prevent="emit('dropOnRow', bookmark)"
      >
        <span
          v-if="picking"
          class="pick-box"
          :class="{ on: picked.has(bookmarkPickKey('bookmark', bookmark.id)) }"
        >
          <Check v-if="picked.has(bookmarkPickKey('bookmark', bookmark.id))" :size="10" />
        </span>
        <span
          class="row-icon"
          :style="bookmark.favicon ? {} : { background: 'var(--surface-3)' }"
        >
          <img v-if="bookmark.favicon" :src="bookmark.favicon" alt="" />
          <Star v-else :size="11" />
        </span>
        <span class="row-name">{{ bookmark.name }}</span>
        <span class="row-url mono">{{ bookmark.url }}</span>
        <!-- Moving is a dropdown on the row: one pick, no dialog. The
             options label folders by full path, since depth cannot be
             drawn inside a flat dropdown. -->
        <SelectField
          v-if="!picking"
          class="row-folder"
          compact
          :model-value="bookmark.folderId ?? ''"
          :options="folderOptions"
          :aria-label="t('app.bookmarkFolderLabel')"
          @update:model-value="emit('moveBookmark', bookmark, $event ?? '')"
          @click.stop
        />
        <IconButton
          v-if="!picking"
          reveal-on-row
          :ariaLabel="t('app.bookmarkEdit')"
          @click="emit('editBookmark', bookmark)"
        >
          <Pencil :size="11" />
        </IconButton>
        <IconButton
          v-if="!picking"
          reveal-on-row
          variant="danger"
          :ariaLabel="t('app.bookmarkRemove')"
          @click="emit('removeBookmark', bookmark)"
        >
          <Trash2 :size="11" />
        </IconButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.crumbs {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 2px 8px;
  font-size: 11.5px;
}

.crumb {
  border: none;
  background: transparent;
  padding: 0;
  color: var(--muted);
  font-size: 11.5px;
  cursor: pointer;
}

.crumb:hover:not(:disabled) {
  color: var(--text);
}

.crumb:disabled {
  color: var(--text-secondary);
  cursor: default;
}

.crumb-sep {
  color: var(--faint);
}

.rows {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius);
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--chrome);
  flex: 1 1 auto;
  min-height: 0;
}

.row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 6px 10px;
  border-top: 1px solid var(--line-soft);
  font-size: 11.5px;
}

.row:first-child {
  border-top: none;
}

.row:hover {
  background: var(--surface-2);
}

/* A dragged source fades, the same pair of marks the start-page grid uses. */
.row.dragging {
  opacity: 0.45;
}

.row.drop {
  background: var(--accent-soft);
  outline: 1px dashed color-mix(in srgb, var(--accent) 60%, transparent);
  outline-offset: -2px;
}

.row.drop-before {
  box-shadow: inset 0 2px 0 var(--accent);
}

.row.drop-after {
  box-shadow: inset 0 -2px 0 var(--accent);
}

.row.folder {
  cursor: pointer;
}

.row.folder .row-name {
  color: var(--text);
}

.row-icon {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 5px;
  flex: none;
  overflow: hidden;
  color: var(--faint);
}

.row-icon img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.row-name {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
}

.row-url {
  flex: 0 1 auto;
  max-width: 46%;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  color: var(--faint);
}

.row-folder {
  flex: none;
  width: 150px;
}

/*
 * The management list is wider than its content ever is, so pinning the hover
 * actions to the row's right edge put them a full screen away from the row the
 * cursor is on. In the list they follow the content instead, and the address
 * gives up its unlimited stretch for a cap that still fits a real URL.
 */
.rows .row .tree-actions {
  position: static;
  padding-left: 0;
  background: none;
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--motion-fast) var(--ease-out);
}

.row:hover .tree-actions {
  opacity: 1;
  pointer-events: auto;
}

/*
 * Picking mode: a checkbox column and a raised row.
 */
.pick-box {
  display: grid;
  place-items: center;
  width: 14px;
  height: 14px;
  flex: none;
  border-radius: 3px;
  border: 1px solid var(--line);
  color: var(--chrome);
}

.pick-box.on {
  background: var(--action);
  border-color: transparent;
  color: var(--action-foreground);
}

.row.picked {
  background: var(--selected);
}

/* Inside a folder the message is a line in a list, not the page's own empty
   frame: no centring, no width, left-aligned under the folder header. */
.empty-line.in-folder {
  padding: 18px 2px;
  text-align: left;
  font-size: var(--fs-sm);
  color: var(--faint);
  margin: 0;
}
</style>
