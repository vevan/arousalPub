<script setup lang="ts">
import '@/components/conversation-settings/conversation-settings-fields.css'

const props = defineProps<{
  agentModeOn: boolean
  agentModeOverridden: boolean
  savingAgentMode: boolean
  agentGraphOverridden: boolean
  savingAgentGraph: boolean
}>()

const emit = defineEmits<{
  (e: 'agentMode', enabled: boolean): void
  (e: 'agentModeRestoreGlobal'): void
  (e: 'agentGraphCustomize'): void
  (e: 'agentGraphRestoreGlobal'): void
  (e: 'agentGraphEdit'): void
}>()
</script>

<template>
  <div class="conv-settings-section">
    <div class="conv-settings-field">
      <v-switch
        :model-value="props.agentModeOn"
        color="primary"
        density="comfortable"
        hide-details="auto"
        :loading="props.savingAgentMode"
        :label="$t('chat.convSettings.agentMode')"
        @update:model-value="(v) => emit('agentMode', v === true)"
      />
      <p class="conv-settings-field__hint">
        {{ $t('chat.convSettings.agentModeHint') }}
      </p>
      <p class="conv-settings-field__hint">
        {{
          props.agentModeOverridden
            ? $t('chat.convSettings.agentModeOverride')
            : $t('chat.convSettings.agentModeInherit')
        }}
      </p>
      <v-btn
        v-if="props.agentModeOverridden"
        size="small"
        variant="text"
        class="mt-1 px-0"
        :loading="props.savingAgentMode"
        @click="emit('agentModeRestoreGlobal')"
      >
        {{ $t('chat.convSettings.agentModeRestoreGlobal') }}
      </v-btn>
    </div>
    <div class="conv-settings-field">
      <p class="text-body-2 mb-1">
        {{ $t('chat.convSettings.agentGraph') }}
      </p>
      <p class="conv-settings-field__hint">
        {{ $t('chat.convSettings.agentGraphHint') }}
      </p>
      <p class="conv-settings-field__hint">
        {{
          props.agentGraphOverridden
            ? $t('chat.convSettings.agentGraphOverride')
            : $t('chat.convSettings.agentGraphInherit')
        }}
      </p>
      <div class="d-flex flex-wrap ga-2 mt-1">
        <v-btn
          size="small"
          variant="tonal"
          :loading="props.savingAgentGraph"
          @click="emit('agentGraphCustomize')"
        >
          {{
            props.agentGraphOverridden
              ? $t('chat.convSettings.agentGraphResetFromGlobal')
              : $t('chat.convSettings.agentGraphCustomize')
          }}
        </v-btn>
        <v-btn
          v-if="props.agentGraphOverridden"
          size="small"
          variant="tonal"
          :disabled="props.savingAgentGraph"
          @click="emit('agentGraphEdit')"
        >
          {{ $t('chat.convSettings.agentGraphEdit') }}
        </v-btn>
        <v-btn
          v-if="props.agentGraphOverridden"
          size="small"
          variant="text"
          :loading="props.savingAgentGraph"
          @click="emit('agentGraphRestoreGlobal')"
        >
          {{ $t('chat.convSettings.agentGraphRestoreGlobal') }}
        </v-btn>
      </div>
    </div>
  </div>
</template>
