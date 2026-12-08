<script setup lang="ts">
import type { BookmarkFolder } from "@shared/types";
import { ChevronRight, Folder, Globe, Pencil, Plus, Trash2 } from "lucide-vue-next";
import { useI18n } from "vue-i18n";
import IconButton from "../ui/IconButton.vue";
import type { BookmarkSelection, BookmarkTreeRow, DropFolderEdge } from "./types";

defineProps<{
  selected: BookmarkSelection;
  unfiledCount: number;
  treeRows: BookmarkTreeRow[];
  collapsed: Set<string>;
  dropFolder: string | null;
  dropFolderEdge: DropFolderEdge | null;
  countOf: (folderId: string) => number;
}>();

const emit = defineEmits<{
  select: [selection: BookmarkSelection];
  toggle: [folder: BookmarkFolder];
  newFolder: [parentId: string];
  editFolder: [folder: BookmarkFolder];
  removeFolder: [folder: BookmarkFolder];
  dragOverFolder: [folderId: string, event: DragEvent];
  dropOnFolder: [folderId: string];
  dropIntoFolder: [folderId: string];
  dropOnNothing: [];
}>();

const { t } = useI18n();
</script>

<template>
  <aside class="tree" @dragleave.self="emit('dropOnNothing')">
    <!-- The root is a real drop target: filing a bookmark onto it unfiles it. -->
    <button
      type="button"
      class="tree-row root"
      :class="{ on: selected.kind === 'all', drop: dropFolder === '' }"
      @click="emit('select', { kind: 'all' })"
      @dragover="emit('dragOverFolder', '', $event)"
      @drop.prevent="emit('dropIntoFolder', '')"
    >
      <Globe :size="12" />
      <span class="tree-name">{{ t("app.bookmarkAllFolders") }}</span>
      <!-- Zero reads as noise at the right edge of every empty folder; a
           file manager shows nothing until there is something. -->
      <span v-if="unfiledCount > 0" class="tree-count mono">{{ unfiledCount }}</span>
    </button>
    <!-- A folder row is a div because it nests three more buttons (child,
         edit, delete); a button inside a button is invalid HTML and the
         nested actions would break it. -->
    <div
      v-for="{ folder, depth, hasChildren } in treeRows"
      :key="folder.id"
      class="tree-row"
      :class="{
        on: selected.kind === 'folder' && selected.id === folder.id,
        drop: dropFolder === folder.id,
        'drop-before': dropFolderEdge?.id === folder.id && dropFolderEdge.side === 'before',
        'drop-after': dropFolderEdge?.id === folder.id && dropFolderEdge.side === 'after',
      }"
      :style="{ paddingLeft: `${4 + depth * 13}px` }"
      role="button"
      tabindex="0"
      @click="emit('select', { kind: 'folder', id: folder.id })"
      @keydown.enter.prevent="emit('select', { kind: 'folder', id: folder.id })"
      @dragover="emit('dragOverFolder', folder.id, $event)"
      @drop.prevent="emit('dropOnFolder', folder.id)"
    >
      <span class="twist">
        <button
          v-if="hasChildren"
          type="button"
          class="twist-btn"
          :aria-label="folder.name"
          @click.stop="emit('toggle', folder)"
        >
          <ChevronRight :size="11" :class="{ open: !collapsed.has(folder.id) }" />
        </button>
      </span>
      <Folder :size="12" class="tree-icon" />
      <span class="tree-name">{{ folder.name }}</span>
      <span v-if="countOf(folder.id) > 0" class="tree-count mono">{{ countOf(folder.id) }}</span>
      <span class="tree-actions" @click.stop @keydown.stop>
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
  </aside>
</template>

<style scoped>
/*
 * `flex: 0 0 auto` grows the tree to its content and lets the pane scroll: as a
 * flex item with the default `flex: 0 1 auto` inside a scrolling column, the
 * tree was shrunk to the pane's height and its remaining rows painted outside
 * the bordered box — a long tree looked like two lists, one inside a frame and
 * one spilling below it.
 */
.tree {
  display: flex;
  flex-direction: column;
  gap: 1px;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius);
  background: var(--chrome);
  padding: 4px;
  flex: 0 0 auto;
}

.tree-row {
  /* Anchor for the hover actions: they overlay the row's right edge instead of
     taking part in the layout. */
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 6px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 11.5px;
  text-align: left;
  min-width: 0;
  cursor: pointer;
}

div.tree-row {
  cursor: default;
}

/* The hover background doubles as the backdrop colour for the actions that
   fade in over the row's right edge. */
.tree-row:hover {
  --row-bg: var(--surface-2);
  background: var(--surface-2);
}

.tree-row.on {
  --row-bg: var(--selected);
  background: var(--row-bg);
  color: var(--text);
}

.tree-row.drop {
  background: var(--accent-soft);
  outline: 1px dashed color-mix(in srgb, var(--accent) 60%, transparent);
  outline-offset: -2px;
}

/* Edge drops reorder among siblings, so they read as an insertion line rather
   than as "this folder receives the drag". */
.tree-row.drop-before {
  box-shadow: inset 0 2px 0 var(--accent);
}

.tree-row.drop-after {
  box-shadow: inset 0 -2px 0 var(--accent);
}

.tree-row.root {
  cursor: pointer;
}

.twist {
  flex: 0 0 13px;
  display: grid;
  place-items: center;
}

.twist-btn {
  display: grid;
  place-items: center;
  width: 13px;
  height: 13px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--faint);
  padding: 0;
}

.twist-btn:hover {
  color: var(--text);
  background: var(--surface-3);
}

.twist-btn svg {
  transition: transform var(--motion-fast) var(--ease-out);
}

.twist-btn svg.open {
  transform: rotate(90deg);
}

.tree-icon {
  flex: none;
  color: var(--faint);
}

.tree-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-count {
  /* Pinned to the row's true right edge. The hover actions used to sit here in
     the layout while invisible, shoving every count left by their reserved
     width — numbers floated mid-row and the tree looked broken. */
  margin-left: auto;
  font-size: 9.5px;
  color: var(--faint);
  transition: opacity var(--motion-fast) var(--ease-out);
}

/*
 * Row actions overlay the count instead of reserving space: hidden they cost
 * nothing, on hover they fade in over the spot the count vacates — the file
 * manager pattern. The backdrop fades from the row's own background so a long
 * name sliding underneath still reads.
 */
.tree-actions {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 2px;
  display: flex;
  align-items: center;
  gap: 2px;
  padding-left: 14px;
  background: linear-gradient(to right, transparent, var(--row-bg, var(--chrome)) 10px);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--motion-fast) var(--ease-out);
}

.tree-row:hover .tree-actions {
  opacity: 1;
  pointer-events: auto;
}

.tree-row:hover .tree-count {
  opacity: 0;
}

.tree-row.on .tree-count {
  color: var(--text-secondary);
}
</style>
