<script setup lang="ts">
import { ref, watch } from 'vue'
import type { DeferredOutput } from '~~/shared/thread-history'
import { useDeferredToolOutput } from '../../composables/useDeferredToolOutput'
import AnsiOutput from './AnsiOutput.vue'

const props = defineProps<{
  source: DeferredOutput
  type: 'commandExecution' | 'mcpToolCall'
}>()

const read = useDeferredToolOutput()
const preview = ref<{ text: string, truncated: boolean } | null>(null)
const failed = ref(false)
const retry = ref(0)

watch([() => props.source, () => props.type, retry], async ([source, type], _, onCleanup) => {
  let stale = false
  onCleanup(() => { stale = true })
  preview.value = null
  failed.value = false
  try {
    if (!read) throw new Error('No workspace client.')
    const result = await read(source, type)
    if (!stale) preview.value = result
  } catch {
    if (!stale) failed.value = true
  }
}, { immediate: true })
</script>

<template>
  <div
    v-if="failed"
    role="alert"
    class="flex items-center gap-2 text-xs text-error"
  >
    Could not load saved output.
    <UButton
      label="Retry"
      size="xs"
      color="neutral"
      variant="outline"
      @click="retry++"
    />
  </div>
  <p
    v-else-if="!preview"
    role="status"
    class="text-xs text-muted"
  >
    Loading saved output…
  </p>
  <div
    v-else
    class="space-y-2"
  >
    <p class="text-xs font-medium text-muted">
      {{ preview.truncated ? 'Saved output preview' : 'Saved output' }}
    </p>
    <AnsiOutput
      v-if="type === 'commandExecution'"
      :text="preview.text"
    />
    <pre
      v-else
      class="overflow-x-auto text-xs leading-6 text-toned"
    >{{ preview.text }}</pre>
  </div>
</template>
