<script setup lang="ts">
import { Minus, Plus } from "lucide-vue-next";
import { useI18n } from "vue-i18n";

defineProps<{
  zoom: number;
  defaultZoom: number;
}>();

const emit = defineEmits<{
  zoom: [direction: "in" | "out" | "reset"];
}>();

const { t } = useI18n();
</script>

<template>
  <div class="zoom-stepper" :class="{ changed: zoom !== defaultZoom }">
    <button
      type="button"
      class="zoom-step"
      :aria-label="t('app.browserZoomOut')"
      v-tooltip="t('app.browserZoomOut')"
      @click="emit('zoom', 'out')"
    >
      <Minus :size="11" />
    </button>
    <button
      type="button"
      class="zoom-value mono"
      v-tooltip="t('app.browserZoomReset')"
      data-zoom-value
      @click="emit('zoom', 'reset')"
    >
      {{ zoom }}%
    </button>
    <button
      type="button"
      class="zoom-step"
      :aria-label="t('app.browserZoomIn')"
      v-tooltip="t('app.browserZoomIn')"
      @click="emit('zoom', 'in')"
    >
      <Plus :size="11" />
    </button>
  </div>
</template>

<style scoped>
.zoom-stepper {
  display: inline-flex;
  align-items: stretch;
  height: 24px;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-sm);
  background: transparent;
  overflow: hidden;
  flex: 0 0 auto;
  transition: background var(--motion-base) var(--ease-out);
}

.zoom-stepper:hover {
  background: var(--field);
}

/* Quiet at the default; the accent only appears when this page is actually
   zoomed, so the row does not shout "110%" at every normal page. */
.zoom-stepper.changed {
  background: var(--accent-soft);
  border-color: transparent;
}

.zoom-stepper.changed .zoom-value {
  color: var(--text);
}

.zoom-step {
  display: grid;
  place-items: center;
  width: 20px;
  color: var(--text-secondary);
}

.zoom-step:hover {
  background: color-mix(in srgb, var(--text) 7%, transparent);
  color: var(--text);
}

/* The number is the reset: the only reason to click a zoom value is to undo it. */
.zoom-value {
  min-width: 40px;
  padding: 0 4px;
  font-size: var(--fs-2xs);
  letter-spacing: 0.02em;
  color: var(--text-secondary);
}

.zoom-value:hover {
  background: color-mix(in srgb, var(--text) 7%, transparent);
  color: var(--text);
}
</style>
