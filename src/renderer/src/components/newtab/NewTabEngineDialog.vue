<script setup lang="ts">
import { enginePreview, isValidEngineTemplate } from "@shared/search";
import { computed, nextTick, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useWorkspaceStore } from "../../stores/workspace";
import Modal from "../Modal.vue";
import AppButton from "../ui/AppButton.vue";
import FormField from "../ui/FormField.vue";
import TextField from "../ui/TextField.vue";

const emit = defineEmits<{
  close: [];
}>();

const workspace = useWorkspaceStore();
const { t } = useI18n();

const draftName = ref("");
const draftTemplate = ref("");
const error = ref("");
/** The exposed `focus()` of the shared field. */
const nameInput = ref<{ focus: () => void } | null>(null);

const preview = computed(() => enginePreview(draftTemplate.value, "示例 query"));

onMounted(async () => {
  await nextTick();
  nameInput.value?.focus();
});

async function saveEngine(): Promise<void> {
  const name = draftName.value.trim();
  const template = draftTemplate.value.trim();
  if (!name || !isValidEngineTemplate(template)) {
    error.value = t("app.newTabEngineInvalid");
    return;
  }
  const id = `custom-${Date.now().toString(36)}`;
  const next = [...workspace.settings.customSearchEngines, { id, name, urlTemplate: template }];
  // Only close on a real save: `saveSettings` answers `undefined` when the write
  // failed and the toast already explained why.
  if (
    (await workspace.saveSettings({ customSearchEngines: next, searchEngineId: id })) === undefined
  ) {
    return;
  }
  error.value = "";
  emit("close");
}
</script>

<template>
  <!--
    The engine form is a dialog, not a block in the column: this surface is one
    centred search box, and anything that unfolds under it moves the box while
    the user is looking at it.
  -->
  <Modal :open="true" :title="t('app.newTabEngineAdd')" width="460px" @close="emit('close')">
    <form class="engine-form" @submit.prevent="saveEngine">
      <FormField :label="t('app.newTabEngineName')">
        <TextField ref="nameInput" v-model="draftName" type="text" maxlength="40" />
      </FormField>
      <FormField :label="t('app.newTabEngineTemplate')">
        <TextField
          v-model="draftTemplate"
          mono
          type="text"
          spellcheck="false"
          placeholder="https://example.com/search?q=%s"
        />
        <p class="hint">
          {{ t("app.newTabEngineTemplateHint") }}
          <span v-if="preview" class="mono preview">{{ preview }}</span>
        </p>
      </FormField>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <span class="spacer"></span>
      <AppButton @click="emit('close')">{{ t("app.cancel") }}</AppButton>
      <AppButton variant="primary" @click="saveEngine">{{ t("app.save") }}</AppButton>
    </template>
  </Modal>
</template>

<style scoped>
/* The engine dialog's body: the same field/input shape every other dialog uses,
   so this page's one form does not invent a second style. */
.engine-form {
  display: flex;
  flex-direction: column;
  gap: 13px;
}

.hint {
  margin: 0;
  font-size: 10.5px;
  color: var(--faint);
  line-height: 1.5;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.hint .preview {
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.error {
  margin: 0;
  font-size: 11px;
  color: var(--red);
}

.spacer {
  flex: 1;
}
</style>
