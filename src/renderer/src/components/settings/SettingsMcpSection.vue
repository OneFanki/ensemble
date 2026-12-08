<script setup lang="ts">
import { Copy } from "lucide-vue-next";
import { storeToRefs } from "pinia";
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useWorkspaceStore } from "../../stores/workspace";
import AiPolicyEditor from "../AiPolicyEditor.vue";
import AppButton from "../ui/AppButton.vue";
import Checkbox from "../ui/Checkbox.vue";
import HintIcon from "../ui/HintIcon.vue";
import SettingGroup from "../ui/SettingGroup.vue";
import SettingRow from "../ui/SettingRow.vue";
import TextField from "../ui/TextField.vue";

const store = useWorkspaceStore();
const { t } = useI18n();

// `storeToRefs`, not destructuring: a plain `const { mcp } = store` snapshots the
// value, so toggling the endpoint updated the main process while the segmented
// control kept rendering the old state.
const { mcp } = storeToRefs(store);
const portDraft = ref(String(mcp.value?.port ?? ""));

const mcpSnippet = computed(() => {
  if (!mcp.value) return "";
  return JSON.stringify(
    {
      mcpServers: {
        ensemble: {
          type: "http",
          url: mcp.value.url,
          headers: { Authorization: `Bearer ${mcp.value.token}` },
        },
      },
    },
    null,
    2,
  );
});

onMounted(async () => {
  await store.mcpStatus();
  portDraft.value = String(mcp.value?.port ?? "");
});

async function refreshMcp(patch: Parameters<typeof store.updateMcp>[0]) {
  await store.updateMcp(patch);
}

async function updatePort() {
  const port = Number.parseInt(portDraft.value, 10);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    store.notify(t("app.mcpBadPort"), "error");
    return;
  }
  await refreshMcp({ port });
}

async function copyText(text: string, successKey = "app.toastCopied") {
  await navigator.clipboard.writeText(text);
  store.notify(t(successKey), "success");
}
</script>

<template>
  <SettingGroup :title="$t('app.mcpTitle')">
    <template #actions>
      <span class="status-chip" :class="{ on: mcp?.running }">
        {{
          mcp?.running
            ? $t("app.mcpRunning")
            : mcp?.starting
              ? $t("app.mcpStarting")
              : $t("app.mcpStopped")
        }}
      </span>
    </template>

    <SettingRow :label="$t('app.mcpEnable')">
      <div class="segmented">
        <button
          type="button"
          class="seg"
          :class="{ on: mcp?.enabled }"
          @click="refreshMcp({ enabled: true })"
        >
          {{ $t("app.on") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: mcp ? !mcp.enabled : false }"
          @click="refreshMcp({ enabled: false })"
        >
          {{ $t("app.off") }}
        </button>
      </div>
    </SettingRow>

    <SettingRow :label="$t('app.mcpPort')">
      <TextField v-model="portDraft" class="port-input" mono inputmode="numeric" />
      <AppButton @click="updatePort">{{ $t("app.mcpApplyPort") }}</AppButton>
    </SettingRow>

    <SettingRow :label="$t('app.mcpToolDiscovery')">
      <div class="seg-group">
        <button
          type="button"
          class="seg"
          :class="{ on: mcp?.toolDiscovery !== 'full' }"
          @click="refreshMcp({ toolDiscovery: 'progressive' })"
        >
          {{ $t("app.mcpDiscoveryProgressive") }}
        </button>
        <button
          type="button"
          class="seg"
          :class="{ on: mcp?.toolDiscovery === 'full' }"
          @click="refreshMcp({ toolDiscovery: 'full' })"
        >
          {{ $t("app.mcpDiscoveryFull") }}
        </button>
      </div>
    </SettingRow>
    <p class="fineprint">{{ $t("app.mcpToolDiscoveryNote") }}</p>

    <SettingRow :label="$t('app.mcpPermissions')">
      <div class="perm-row">
        <Checkbox
          :model-value="Boolean(mcp?.allowWrite)"
          @update:model-value="refreshMcp({ allowWrite: $event })"
        >
          {{ $t("app.mcpAllowWrite") }}
        </Checkbox>
        <Checkbox
          :model-value="Boolean(mcp?.allowRun)"
          @update:model-value="refreshMcp({ allowRun: $event })"
        >
          {{ $t("app.mcpAllowRun") }}
        </Checkbox>
        <Checkbox
          class="danger"
          :model-value="Boolean(mcp?.allowDelete)"
          @update:model-value="refreshMcp({ allowDelete: $event })"
        >
          {{ $t("app.mcpAllowDelete") }}
        </Checkbox>
      </div>
    </SettingRow>
    <!-- The one hint on this page that stays on screen: it is the only
         place that says what enabling delete permission actually grants. -->
    <p class="fineprint">{{ $t("app.mcpPermissionNote") }}</p>

    <!--
      The AI gate for profile pages. This is where the policy is thought
      about — all four modes and the whole address list; the toolbar's AI
      panel offers only the decision about the page in front.
    -->
    <div v-if="mcp" class="ai-policy-block">
      <div class="ai-policy-head">
        <span>{{ $t("app.mcpAiOrigins") }}</span>
        <HintIcon :text="$t('app.mcpAiOriginsNote')" />
      </div>
      <AiPolicyEditor :status="mcp" />
    </div>

    <div v-if="mcp" class="mcp-endpoint">
      <!-- The same subsection heading as the policy block above: both
           divide the "AI 接入" card, so they speak the same way. -->
      <div class="ai-policy-head">
        <span>{{ $t("app.mcpConnTitle") }}</span>
      </div>
      <dl class="conn">
        <div>
          <dt>{{ $t("app.mcpFieldUrl") }}</dt>
          <dd class="mono url-cell">{{ mcp.url }}</dd>
        </div>
        <div>
          <dt>{{ $t("app.mcpFieldAuth") }}</dt>
          <dd class="mono">{{ $t("app.mcpFieldAuthValue") }}</dd>
        </div>
        <div>
          <dt>{{ $t("app.mcpFieldToken") }}</dt>
          <dd class="mono token-hidden">{{ "•".repeat(24) }}</dd>
        </div>
      </dl>
      <p class="conn-note">{{ $t("app.mcpTokenHidden") }}</p>
      <div class="conn-actions">
        <AppButton
          variant="primary"
          data-copy-config
          @click="copyText(mcpSnippet, 'app.toastSnippetCopied')"
        >
          <Copy :size="11" />
          {{ $t("app.mcpCopyConfig") }}
        </AppButton>
        <AppButton @click="copyText(mcp.url, 'app.toastUrlCopied')">
          <Copy :size="11" />
          {{ $t("app.copyUrl") }}
        </AppButton>
        <AppButton variant="danger" @click="refreshMcp({ rotateToken: true })">
          {{ $t("app.mcpRotate") }}
        </AppButton>
      </div>
      <p class="fineprint">{{ $t("app.mcpTokenNote") }}</p>
    </div>
    <p v-if="mcp?.error" class="error" role="alert">{{ mcp.error }}</p>
  </SettingGroup>
</template>

<style scoped>
.fineprint {
  margin: 10px 0 6px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--faint);
  max-width: 620px;
}

.segmented {
  display: flex;
  gap: 2px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--seg-track);
  padding: 2px;
}

.seg {
  padding: 5px 10px;
  border-radius: 3px;
  font-size: var(--fs-xs);
  color: var(--muted);
  transition:
    background var(--motion-fast) var(--ease-out),
    color var(--motion-fast) var(--ease-out);
}

.seg:hover {
  color: var(--text-secondary);
}

.seg.on {
  background: var(--seg-thumb);
  color: var(--text);
  font-weight: 500;
  box-shadow: inset 0 0 0 1px var(--seg-thumb-line);
}

.error {
  margin: 0;
  font-size: 11px;
  color: var(--red);
}

/* The delete permission is the one that can destroy data, so its wording is
   tinted — the box itself stays the shared control. */
.check.danger {
  color: color-mix(in srgb, var(--red) 80%, var(--text));
}

.status-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--faint);
  border: 1px solid var(--line);
  border-radius: 999px;
  padding: 3px 9px;
}

.status-chip::before {
  content: "";
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--faint);
}

.status-chip.on {
  color: var(--green);
  border-color: color-mix(in srgb, var(--green) 40%, var(--line));
}

.status-chip.on::before {
  background: var(--green);
}

.port-input {
  width: 100px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  padding: 5px 8px;
  font-size: 11px;
  color: var(--text-secondary);
  outline: 0;
}

.perm-row {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
}

/* The AI policy is a block, not a row: four modes stacked and a list under them
   do not fit a label/control column, and squeezing them into one put the mode
   notes beside the radio instead of under their own names. */
.ai-policy-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--line-soft);
}

.ai-policy-head {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: var(--fs-sm);
  color: var(--text-secondary);
}

.mcp-endpoint {
  margin-top: 12px;
  border-top: 1px solid var(--line-soft);
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.conn {
  margin: 2px 0 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.conn > div {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.conn dt {
  flex: 0 0 62px;
  font-size: 10.5px;
  color: var(--faint);
}

.conn dd {
  margin: 0;
  font-size: 10.5px;
  color: var(--text-secondary);
  user-select: text;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The token is never rendered in full; this only says "there is one". */
.conn dd.token-hidden {
  letter-spacing: 0.08em;
  color: var(--faint);
  user-select: none;
}

/* The URL is the one value worth reading character by character. */
.conn dd.url-cell {
  padding: 1px 6px;
  border: 1px solid var(--line-soft);
  border-radius: 4px;
  background: var(--bg-elevated);
}

.conn-note {
  margin: 0;
  font-size: 10px;
  color: var(--faint);
}

.conn-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  margin-top: 2px;
}
</style>
