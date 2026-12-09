<script setup lang="ts">
import { NEW_TAB_BACKDROPS } from "@shared/newtab";
import { onClickOutside } from "@vueuse/core";
import { Palette } from "lucide-vue-next";
import { ref } from "vue";
import { useI18n } from "vue-i18n";

defineProps<{
  open: boolean;
  activeBackdropId: string;
}>();

const emit = defineEmits<{
  toggle: [];
  close: [];
  pick: [id: string];
}>();

const { t } = useI18n();
const lookRoot = ref<HTMLElement | null>(null);

onClickOutside(lookRoot, () => {
  emit("close");
});
</script>

<template>
  <!--
    Backdrop picker. A corner control rather than a settings row: the choice
    is only interesting while looking at the page it changes, and this keeps
    it out of the way of the search box.
  -->
  <div ref="lookRoot" class="nt-look">
    <div
      v-if="open"
      class="nt-swatches"
      role="radiogroup"
      :aria-label="t('app.newTabBackground')"
    >
      <button
        v-for="item in NEW_TAB_BACKDROPS"
        :key="item.id"
        type="button"
        role="radio"
        class="nt-swatch"
        :class="{ active: item.id === activeBackdropId }"
        :aria-checked="item.id === activeBackdropId"
        :title="t(item.labelKey)"
        :aria-label="t(item.labelKey)"
        :data-backdrop="item.id"
        @click="emit('pick', item.id)"
      ></button>
    </div>
    <button
      type="button"
      class="nt-look-btn"
      :aria-label="t('app.newTabBackground')"
      :aria-expanded="open"
      @click="emit('toggle')"
    >
      <Palette :size="14" />
    </button>
  </div>
</template>

<style scoped>
.nt-look {
  position: absolute;
  right: 14px;
  bottom: 14px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.nt-swatches {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 6px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
  box-shadow: var(--shadow-menu);
}

.nt-swatch {
  /* 20px, not 18: the preview is a gradient and a grid pitch, and both need the
     few extra pixels to read as a choice rather than as a dark dot. */
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  cursor: pointer;
  background: var(--nt-swatch-paint, var(--bg));
}

.nt-swatch[data-backdrop="aurora"] {
  --nt-swatch-paint: linear-gradient(135deg, rgb(45 212 191 / 90%) 0%, rgb(139 92 246 / 92%) 100%);
}

.nt-swatch[data-backdrop="dusk"] {
  --nt-swatch-paint: linear-gradient(225deg, rgb(251 146 60 / 90%) 0%, rgb(244 63 94 / 90%) 100%);
}

.nt-swatch[data-backdrop="night"] {
  --nt-swatch-paint: linear-gradient(180deg, rgb(59 130 246 / 85%) 0%, rgb(30 64 175 / 80%) 100%);
}

.nt-swatch[data-backdrop="grid"] {
  --nt-swatch-paint: linear-gradient(var(--line) 1px, transparent 1px) 0 0 / 6px 6px,
    linear-gradient(90deg, var(--line) 1px, transparent 1px) 0 0 / 6px 6px, var(--surface-2);
}

.nt-swatch[data-backdrop="plain"] {
  --nt-swatch-paint: var(--bg);
}

.nt-swatch.active {
  box-shadow:
    0 0 0 1px var(--surface),
    0 0 0 2px var(--accent);
}

.nt-look-btn {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 1px solid var(--line-soft);
  background: color-mix(in srgb, var(--surface) 80%, transparent);
  color: var(--faint);
}

.nt-look-btn:hover {
  color: var(--text);
  border-color: var(--line);
}
</style>
