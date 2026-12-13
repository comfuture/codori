<script setup lang="ts">
import { computed } from 'vue'
import { voiceHistoryMessage, type VoiceHistorySnapshot } from '~~/shared/voice-history'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ history: VoiceHistorySnapshot }>()
defineEmits<{
  load: []
  select: [id: string]
  browse: []
}>()

const sessions = computed(() => props.history.sessionIds.map((value, index) => ({
  label: `Session ${index + 1} · ${value}`,
  value
})))
const message = computed(() => voiceHistoryMessage(props.history))
</script>

<template>
  <USlideover
    v-model:open="open"
    title="Voice history"
    description="Saved captions only. Live captions appear separately."
    :ui="{ wrapper: 'pe-8', body: 'flex flex-col gap-4 min-h-0' }"
  >
    <template #body>
      <div
        v-if="sessions.length"
        class="flex min-w-0 items-center gap-2"
      >
        <USelect
          v-if="sessions.length > 1"
          aria-label="Voice session"
          :model-value="history.selected ?? undefined"
          :items="sessions"
          class="min-w-0 flex-1"
          :ui="{ itemLabel: 'truncate' }"
          @update:model-value="$emit('select', $event)"
        />
        <span
          v-else
          class="min-w-0 flex-1 truncate text-sm text-muted"
          :title="history.selected ?? undefined"
        >
          {{ sessions[0]?.label }}
        </span>
        <UButton
          v-if="history.scoped"
          label="All sessions"
          color="neutral"
          variant="subtle"
          :disabled="history.status === 'loading'"
          @click="$emit('browse')"
        />
      </div>
      <p
        v-if="message"
        role="status"
        class="text-sm text-muted"
      >
        {{ message }}
      </p>
      <ol
        v-if="history.captions.length"
        :key="history.selected ?? undefined"
        aria-label="Saved captions"
        tabindex="0"
        class="min-h-0 space-y-4 overflow-y-auto overscroll-contain pe-2"
      >
        <li
          v-for="caption in history.captions"
          :key="caption.position"
        >
          <p
            class="mb-1 text-xs font-medium"
            :class="caption.role === 'user' ? 'text-primary' : 'text-muted'"
          >
            {{ caption.role === 'user' ? 'You' : 'Assistant' }}
          </p>
          <p class="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
            {{ caption.text }}
          </p>
        </li>
      </ol>
    </template>
    <template #footer>
      <UButton
        :loading="history.status === 'loading'"
        :icon="history.hasMore ? 'i-lucide-chevron-down' : 'i-lucide-refresh-cw'"
        :label="history.status === 'error' ? 'Try again' : history.hasMore && history.status === 'ready' ? 'Load more' : 'Refresh'"
        color="neutral"
        variant="outline"
        block
        @click="$emit('load')"
      />
    </template>
  </USlideover>
</template>
