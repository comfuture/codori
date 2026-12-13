<script setup lang="ts">
import type { ThreadMemory } from '../composables/useThreadLibrary'

defineProps<{
  memory?: ThreadMemory
}>()
const emit = defineEmits<{
  close: []
  refresh: []
}>()
</script>

<template>
  <USlideover
    open
    :title="memory ? 'Thread memory' : 'Thread resources'"
    :ui="{ content: 'sm:max-w-xl', body: 'flex min-h-0 flex-col gap-4' }"
    @update:open="!$event && emit('close')"
  >
    <template #body>
      <slot v-if="!memory" />
      <template v-else>
        <div class="flex justify-end">
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-refresh-cw"
            :label="memory.status === 'failed' ? 'Retry' : 'Refresh'"
            :loading="memory.status === 'loading'"
            @click="emit('refresh')"
          />
        </div>
        <div
          v-if="memory.status === 'available'"
          role="region"
          tabindex="0"
          aria-label="Memory summary"
          class="min-h-0 flex-1 overflow-auto overscroll-contain rounded-md text-sm leading-6 whitespace-pre-wrap text-default [overflow-wrap:anywhere] focus-visible:outline-primary"
        >
          {{ memory.summary }}
        </div>
        <p
          v-else
          role="status"
          class="text-sm text-muted"
        >
          <template v-if="memory.status === 'loading'">
            Loading memory…
          </template>
          <template v-else-if="memory.status === 'empty'">
            No memory summary for this thread.
          </template>
          <template v-else-if="memory.status === 'unavailable'">
            Thread memory is unavailable on this server.
          </template>
          <template v-else>
            Could not load thread memory.
          </template>
        </p>
      </template>
    </template>
  </USlideover>
</template>
