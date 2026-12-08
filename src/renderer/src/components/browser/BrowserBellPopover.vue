<script setup lang="ts">
import type { AppMessageView, LoginCaptureNotice } from "@shared/types";
import { Bell, Check, CheckCheck } from "lucide-vue-next";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useFloatingLayer } from "../../composables/floatingLayer";
import { useMessageRows } from "../../composables/messageRows";
import { useWorkspaceStore } from "../../stores/workspace";
import MessageDetailLayer from "../MessageDetailLayer.vue";

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  toggle: [];
  close: [];
  openMessages: [];
  saveCapture: [notice: LoginCaptureNotice];
}>();

const workspace = useWorkspaceStore();
const { t } = useI18n();

/*
 * The bell, as a popover rather than a door.
 *
 * Clicking it used to leave the browser page for the message centre, and there
 * was no way back: the management page replaces the whole pane, and the browser
 * has no "return to where I was" control. Someone glancing at an unread message
 * paid a navigation for it. The bell now opens a list in place — same rows, same
 * actions — with the full page one click away at its foot, for when the user
 * wants the history rather than the last few things.
 */
const bellAnchor = ref<HTMLElement | null>(null);
const bellOpen = computed(() => props.open);
useFloatingLayer(bellOpen);

/** What the popover lists: the newest handful, which is what a glance covers. */
const BELL_ROWS = 5;
const bellRows = computed(() => workspace.messages.slice(0, BELL_ROWS));

/** Which row's detail is open, and the row itself — the layer positions on it. */
const bellDetailId = ref<string | null>(null);
const bellDetailAnchor = ref<HTMLElement | null>(null);
const bellDetail = computed(
  () => bellRows.value.find((item) => item.id === bellDetailId.value) ?? null,
);

const messageRows = useMessageRows((notice) => emit("saveCapture", notice));

/** Opens (or closes) a row's detail beside this popover. */
function openBellDetail(message: AppMessageView, event: MouseEvent): void {
  if (!message.action && !message.stale) return;
  if (bellDetailId.value === message.id) {
    closeBellDetail();
    return;
  }
  bellDetailAnchor.value = (event.currentTarget as HTMLElement | null) ?? null;
  bellDetailId.value = message.id;
}

function closeBellDetail(): void {
  bellDetailId.value = null;
  bellDetailAnchor.value = null;
}

/** Runs a row's action and closes both layers — the action navigates away. */
async function actFromBell(message: AppMessageView): Promise<void> {
  emit("close");
  closeBellDetail();
  await messageRows.act(message);
}

function removeFromBell(message: AppMessageView): void {
  closeBellDetail();
  void workspace.removeMessage(message.id);
}

/** The popover's own door to the full history. */
function openMessageCentre(): void {
  emit("close");
  closeBellDetail();
  emit("openMessages");
}

function onToggleClick(): void {
  if (props.open) closeBellDetail();
  emit("toggle");
}

function handleEscape(): boolean {
  if (bellDetailId.value) {
    bellDetailId.value = null;
    return true;
  }
  if (props.open) {
    emit("close");
    return true;
  }
  return false;
}

function contains(node: Node | null): boolean {
  return Boolean(node && bellAnchor.value?.contains(node));
}

defineExpose({ handleEscape, contains, closeDetail: closeBellDetail });
</script>

<template>
  <!--
    The bell opens the newest messages in place.

    It used to be a door to the message centre, which cost a navigation for
    a glance at one line — and the way back was not obvious, because the
    management page replaces the entire pane. The popover lists the newest
    few with the same rows and the same actions as the page, and its foot is
    the door for when the history itself is what you came for.

    A dot says "there is news" without changing the button's box — a count
    inside it widened the button and pushed the bell and the menu button out
    of line with every other icon by a pixel, and "9+" is not a number anyone
    reads before clicking anyway.
  -->
  <div ref="bellAnchor" class="bell-anchor">
    <button
      type="button"
      class="icon messages-bell"
      :class="{ unread: workspace.unreadMessages > 0, active: open }"
      :aria-label="
        workspace.unreadMessages > 0
          ? t('app.messagesUnread', { count: workspace.unreadMessages })
          : t('app.messages')
      "
      :aria-expanded="open"
      v-tooltip="
        workspace.unreadMessages > 0
          ? t('app.messagesUnread', { count: workspace.unreadMessages })
          : t('app.messages')
      "
      data-messages-bell
      @click="onToggleClick"
    >
      <Bell :size="15" />
      <span v-if="workspace.unreadMessages > 0" class="bell-dot"></span>
    </button>

    <Transition name="menu-pop">
      <div
        v-if="open"
        class="bell-panel"
        role="dialog"
        :aria-label="t('app.messages')"
        data-bell-panel
      >
        <div class="bell-head">
          <span>{{ t("app.messages") }}</span>
          <span class="bell-head-actions">
            <span v-if="workspace.unreadMessages > 0" class="bell-head-count mono">
              {{ workspace.unreadMessages }}
            </span>
            <!--
              Marking everything read belongs here, not only on the message
              page. The popover is where the list is actually skimmed, and
              before this the only way to clear the badge was to open the full
              page — a trip out of the browser for something the popover had
              already shown you.
            -->
            <button
              v-if="bellRows.length"
              type="button"
              class="bell-mark-all"
              :disabled="workspace.unreadMessages === 0"
              :aria-label="t('app.messagesReadAll')"
              v-tooltip="t('app.messagesReadAll')"
              data-bell-mark-all
              @click="workspace.markAllMessagesRead()"
            >
              <CheckCheck :size="13" />
            </button>
          </span>
        </div>

        <p v-if="!bellRows.length" class="bell-empty">{{ t("app.messagesEmpty") }}</p>

        <ul v-else class="bell-rows">
          <li
            v-for="message in bellRows"
            :key="message.id"
            class="bell-row"
            :class="[
              message.tone,
              { unread: !message.read, stale: message.stale, open: bellDetailId === message.id },
            ]"
            :data-message-kind="message.kind"
          >
            <!--
              Clicking a row opens its detail as a second layer, not as an
              expansion inside this one.

              Expanding pushed every row below it down, so the list the user
              was choosing from re-ordered itself under the pointer — and the
              row they had just read moved away from where they left it. A
              peek must not rearrange the list it peeks at.

              A row with nothing underneath (no action and not stale) is not a
              control at all, rather than a disabled button: the shared rule
              for disabled controls dims the whole row to 45%, which reads as
              "unavailable" instead of "there is nothing more to see".
            -->
            <component
              :is="message.action || message.stale ? 'button' : 'div'"
              :type="message.action || message.stale ? 'button' : undefined"
              class="bell-row-main"
              :class="{ static: !message.action && !message.stale }"
              :aria-expanded="
                message.action || message.stale ? bellDetailId === message.id : undefined
              "
              :data-bell-row="message.id"
              @click="openBellDetail(message, $event)"
            >
              <span class="bell-dot-mark" aria-hidden="true"></span>
              <component :is="messageRows.iconOf(message)" :size="13" class="bell-kind" />
              <span class="bell-copy">
                <span class="bell-title">{{ messageRows.titleOf(message) }}</span>
                <span v-if="message.detail" class="bell-detail mono" :title="message.detail">{{
                  message.detail
                }}</span>
              </span>
              <span class="bell-when mono">{{ messageRows.whenOf(message) }}</span>
            </component>
            <!--
              A sibling of `.bell-row-main`, never a child: that element is a
              button, and a button inside a button is invalid markup with an
              unreliable hit target. The `li` is the flex container, so this
              widens into the row on hover instead of covering the timestamp.
            -->
            <button
              v-if="!message.read"
              type="button"
              class="bell-row-mark"
              :aria-label="t('app.messagesMarkRead')"
              v-tooltip="t('app.messagesMarkRead')"
              :data-bell-mark-read="message.id"
              @click.stop="workspace.markMessageRead(message.id)"
            >
              <Check :size="12" />
            </button>
          </li>
        </ul>

        <button type="button" class="bell-foot" data-bell-open-centre @click="openMessageCentre">
          {{ t("app.messagesOpenCentre") }}
        </button>
      </div>
    </Transition>

    <!--
      The row's detail, beside the popover rather than inside it: opening it
      below the row would push the rest of the list down and move the row the
      user was reading.
    -->
    <MessageDetailLayer
      :message="bellDetail"
      :anchor="bellDetailAnchor"
      placement="left"
      :width="320"
      @close="closeBellDetail"
      @act="actFromBell"
      @remove="removeFromBell"
    />
  </div>
</template>

<style scoped>
.icon {
  display: grid;
  place-items: center;
  width: var(--control-lg);
  height: var(--control-lg);
  border: none;
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  flex: 0 0 auto;
}

.icon:hover {
  background: var(--surface-2);
  color: var(--text);
}

.icon.active {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent-text);
}

/*
 * The unread dot.
 *
 * Absolutely positioned inside a fixed-size button, so it never widens it: a
 * count in the flow did, and that is what made this button and its neighbour
 * sit a pixel lower than the rest of the row. `aria-label` on the button still
 * carries the number, so nothing is lost for a screen reader.
 */
.bell-anchor {
  position: relative;
  display: flex;
}

.messages-bell {
  position: relative;
}

.messages-bell.unread {
  color: var(--text);
}

.bell-dot {
  position: absolute;
  top: 7px;
  right: 8px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--red-mark);
  /* A ring in the toolbar's colour keeps the dot legible on hover, where the
     button's own background lights up behind it. */
  box-shadow: 0 0 0 2px var(--surface);
}

/*
 * The bell's popover.
 *
 * Anchored to the bell's right edge like the downloads panel, because both hang
 * off the toolbar's right end and a panel that grew leftwards from the button's
 * centre would look like it belonged to the address bar.
 */
.bell-panel {
  position: absolute;
  z-index: 71;
  top: calc(100% + 6px);
  right: 0;
  width: 360px;
  max-height: 400px;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow-menu);
  transform-origin: top right;
}

.bell-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line-soft);
  font-size: var(--fs-2xs);
  color: var(--faint);
  flex: 0 0 auto;
}

/* A count is information, not an action: it takes the neutral filled step the
   rest of the shell uses for "there is something here", so the popover's only
   saturated colour stays the unread dot on the rows themselves. */
.bell-head-count {
  min-width: 16px;
  height: 16px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--selected-strong);
  color: var(--text-secondary);
  font-size: 9.5px;
  line-height: 16px;
  text-align: center;
}

/* The count and the mark-all button sit as one group at the end of the header,
   so a panel with no unread work still keeps the button on the right edge rather
   than letting `space-between` centre it. */
.bell-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.bell-mark-all {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  color: var(--dim);
}

.bell-mark-all:hover:not(:disabled) {
  background: var(--surface-2);
  color: var(--text);
}

/* Nothing unread: the action stays in place but goes quiet. Hiding it would move
   the count under the cursor every time the last row was read. */
.bell-mark-all:disabled {
  color: var(--faint);
  opacity: 0.5;
  cursor: default;
}

.bell-empty {
  margin: 0;
  padding: 22px 12px;
  font-size: var(--fs-sm);
  color: var(--faint);
  text-align: center;
}

.bell-rows {
  list-style: none;
  margin: 0;
  padding: 2px;
  overflow-y: auto;
  min-height: 0;
}

.bell-row + .bell-row {
  border-top: 1px solid var(--line-soft);
}

/* Anchor for the row's own mark-read button, which rides beside the row. */
.bell-row {
  position: relative;
  display: flex;
  align-items: center;
}

.bell-row.stale {
  opacity: 0.55;
}

/*
 * "Mark this one read" appears beside the timestamp on hover.
 *
 * Now it is a flex child that grows from 0 to 18px, so it takes its space from
 * the title's ellipsis rather than covering anything — and the timestamp never
 * moves or disappears. Nothing is hard-coded to a timestamp width.
 */
.bell-row-mark {
  display: grid;
  place-items: center;
  width: 0;
  height: 18px;
  flex: 0 0 auto;
  border-radius: 4px;
  color: var(--dim);
  opacity: 0;
  overflow: hidden;
  pointer-events: none;
  transition:
    width var(--motion-fast) var(--ease-out),
    opacity var(--motion-fast) var(--ease-out);
}

.bell-row:hover .bell-row-mark,
.bell-row-mark:focus-visible {
  width: 18px;
  opacity: 1;
  pointer-events: auto;
}

.bell-row-mark:hover {
  background: var(--surface-2);
  color: var(--text);
}

/* Already read: nothing to do, so nothing to hover. */
.bell-row:not(.unread) .bell-row-mark {
  display: none;
}

/* The row whose detail is open: the layer is beside the popover, so the row
   itself is the only thing saying which message the layer is about. */
.bell-row.open .bell-row-main {
  background: var(--selected);
}

.bell-row-main {
  display: flex;
  align-items: center;
  gap: 7px;
  /* Fills the row so its hover highlight spans the whole width; the mark-read
     button is the `li`'s second child and takes its space from the ellipsis. */
  flex: 1 1 auto;
  padding: 7px 6px;
  border-radius: var(--radius-sm);
  text-align: left;
  min-width: 0;
}

/* A row with nothing underneath: same box, no pointer, no hover. */
.bell-row-main.static {
  cursor: default;
}

.bell-row-main:hover:not(.static) {
  background: color-mix(in srgb, var(--text) 6%, transparent);
}

/* The unread marker is a dot, not a tinted row: rows are not selectable, and a
   tinted row reads as selected. */
.bell-dot-mark {
  width: 4px;
  height: 4px;
  flex: 0 0 4px;
  border-radius: 50%;
  background: transparent;
}

.bell-row.unread .bell-dot-mark {
  background: var(--accent);
}

.bell-kind {
  flex: 0 0 13px;
  color: var(--muted);
}

.bell-row.error .bell-kind {
  color: var(--red);
}

.bell-row.warning .bell-kind {
  color: var(--amber);
}

.bell-row.success .bell-kind {
  color: var(--green);
}

.bell-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1 1 auto;
  min-width: 0;
}

.bell-title {
  font-size: var(--fs-sm);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bell-row.unread .bell-title {
  color: var(--text);
  font-weight: 500;
}

.bell-detail {
  font-size: var(--fs-2xs);
  color: var(--faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bell-when {
  flex: 0 0 auto;
  font-size: var(--fs-2xs);
  color: var(--faint);
}

.bell-foot {
  flex: 0 0 auto;
  padding: 8px 10px;
  border-top: 1px solid var(--line-soft);
  font-size: var(--fs-2xs);
  color: var(--accent-text);
  text-align: left;
}

.bell-foot:hover {
  background: var(--surface-2);
}

@keyframes app-menu-in {
  from {
    opacity: 0;
    transform: translateY(calc(-1 * var(--motion-shift))) scale(var(--motion-pop-scale));
  }
}

.menu-pop-enter-active {
  animation: app-menu-in var(--motion-base) var(--ease-out);
}

.menu-pop-leave-active {
  animation: app-menu-out var(--motion-fast) var(--ease-in) forwards;
  pointer-events: none;
}

@keyframes app-menu-out {
  to {
    opacity: 0;
    transform: translateY(calc(-1 * var(--motion-shift))) scale(var(--motion-pop-scale));
  }
}
</style>
