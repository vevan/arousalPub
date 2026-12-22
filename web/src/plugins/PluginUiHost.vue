<script setup lang="ts">
import {
  abortPluginProgress,
  pluginChooseOpen,
  pluginConfirmOpen,
  pluginProgressOpen,
  resolvePluginChoose,
  resolvePluginConfirm,
} from '@/plugins/plugin-ui-state'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const confirmOpen = computed({
  get: () => pluginConfirmOpen.value != null,
  set: (v: boolean) => {
    if (!v) resolvePluginConfirm(false)
  },
})

const confirmState = computed(() => pluginConfirmOpen.value)

const chooseOpen = computed({
  get: () => pluginChooseOpen.value != null,
  set: (v: boolean) => {
    if (!v) resolvePluginChoose(null)
  },
})

const chooseState = computed(() => pluginChooseOpen.value)

const progressState = computed(() => pluginProgressOpen.value)

const progressPercent = computed(() => {
  const p = progressState.value
  if (!p || p.total <= 0) return 0
  return Math.min(100, Math.round((p.done / p.total) * 100))
})

const progressIndeterminate = computed(
  () => progressState.value?.indeterminate === true,
)

const progressAbortable = computed(() => progressState.value?.abortable === true)

const progressAbortLabel = computed(
  () => progressState.value?.abortLabel?.trim() || t('pluginHost.progressAbort'),
)
</script>

<template>
  <v-dialog
    v-model="confirmOpen"
    max-width="480"
    @click:outside="resolvePluginConfirm(false)"
  >
    <v-card v-if="confirmState">
      <v-card-title class="text-h6">
        {{ confirmState.title }}
      </v-card-title>
      <v-card-text class="text-pre-wrap">
        {{ confirmState.body }}
      </v-card-text>
      <v-card-actions class="pa-3">
        <v-spacer />
        <v-btn
          variant="text"
          @click="resolvePluginConfirm(false)"
        >
          {{ confirmState.cancelLabel }}
        </v-btn>
        <v-btn
          :color="confirmState.confirmColor"
          variant="flat"
          @click="resolvePluginConfirm(true)"
        >
          {{ confirmState.confirmLabel }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-dialog
    v-model="chooseOpen"
    max-width="480"
    @click:outside="resolvePluginChoose(null)"
  >
    <v-card v-if="chooseState">
      <v-card-title class="text-h6">
        {{ chooseState.title }}
      </v-card-title>
      <v-card-text class="text-pre-wrap">
        {{ chooseState.body }}
      </v-card-text>
      <v-card-actions class="pa-3">
        <v-spacer />
        <v-btn
          variant="text"
          @click="resolvePluginChoose(null)"
        >
          {{ chooseState.cancelLabel }}
        </v-btn>
        <v-btn
          v-for="btn in chooseState.buttons"
          :key="btn.id"
          :color="btn.color ?? 'primary'"
          variant="flat"
          @click="resolvePluginChoose(btn.id)"
        >
          {{ btn.label }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-dialog
    :model-value="progressState != null"
    persistent
    max-width="28rem"
  >
    <v-card v-if="progressState">
      <v-card-title class="text-body-1 font-weight-medium">
        {{ progressState.message }}
      </v-card-title>
      <v-card-text>
        <v-progress-linear
          :model-value="progressIndeterminate ? undefined : progressPercent"
          :indeterminate="progressIndeterminate"
          color="primary"
          height="8"
          rounded
          class="mb-2"
        />
        <div class="text-body-2 text-medium-emphasis">
          {{ progressState.done }} / {{ progressState.total }}
        </div>
      </v-card-text>
      <v-card-actions
        v-if="progressAbortable"
        class="pa-3 pt-0"
      >
        <v-spacer />
        <v-btn
          variant="text"
          color="error"
          @click="abortPluginProgress()"
        >
          {{ progressAbortLabel }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
