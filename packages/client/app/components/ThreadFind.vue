<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { ThreadSearchOccurrence, ThreadSearchOccurrencesResponse, ThreadSearchOccurrencesParams } from '~~/shared/generated/codex-app-server/v2'
import { isUnsupportedHistoryMethod } from '~~/shared/thread-history'
import { splitOccurrence } from '../utils/thread-find'

const props = defineProps<{
  search: (params: ThreadSearchOccurrencesParams) => Promise<ThreadSearchOccurrencesResponse>
  threadId: string
  reveal: (hit: ThreadSearchOccurrence) => Promise<boolean>
  visible: (hit: ThreadSearchOccurrence) => boolean
}>()
const emit = defineEmits<{ close: [], clear: [], unsupported: [] }>()
const input = ref<HTMLInputElement>()
const term = ref('')
const hits = shallowRef<ThreadSearchOccurrence[]>([])
const index = ref(-1)
const cursor = ref<string | null>(null)
const seen = new Set<string>()
const busy = ref(false)
const notice = ref('')
let version = 0
let timer: ReturnType<typeof setTimeout> | undefined
const selected = computed(() => hits.value[index.value])
const snippet = computed(() => {
  const hit = selected.value
  return hit && !busy.value && !notice.value && props.visible(hit) ? splitOccurrence(hit) : null
})
const hasNext = computed(() => index.value + 1 < hits.value.length || Boolean(cursor.value))

const navigate = async (position: number) => {
  if (position < 0 || !term.value.trim()) return
  const request = ++version
  busy.value = true
  notice.value = ''
  try {
    if (position === hits.value.length) {
      const start = cursor.value
      const page = await props.search({
        threadId: props.threadId, searchTerm: term.value, limit: 30,
        ...(start ? { cursor: start } : {})
      })
      if (request !== version) return
      if (start) seen.add(start)
      if (page.nextCursor && seen.has(page.nextCursor)) {
        cursor.value = null
        notice.value = 'Results changed. Search again.'
        return
      }
      hits.value = [...hits.value, ...page.data]
      cursor.value = page.nextCursor
    }
    const hit = hits.value[position]
    if (!hit) {
      notice.value = hits.value.length || cursor.value ? 'Results changed. Search again.' : 'No matches'
      return
    }
    index.value = position
    if (!await props.reveal(hit) && request === version) {
      notice.value = 'This message was removed or is unavailable.'
    }
  } catch (error) {
    if (request !== version) return
    if (isUnsupportedHistoryMethod(error) || /only supported.*paginated|requires.*paginated/i.test(String(error))) {
      notice.value = 'Thread search unavailable. Use browser find for loaded messages.'
      emit('unsupported')
    } else {
      notice.value = /cursor|stale|expired/i.test(String(error))
        ? 'Results changed. Search again.'
        : 'Could not search. Try again.'
    }
  } finally {
    if (request === version) busy.value = false
  }
}

const focus = () => input.value?.select()
defineExpose({ focus })
onMounted(focus)
onBeforeUnmount(() => {
  version++
  clearTimeout(timer)
})
watch(term, (value) => {
  version++
  clearTimeout(timer)
  emit('clear')
  hits.value = []
  index.value = -1
  cursor.value = null
  seen.clear()
  notice.value = ''
  busy.value = Boolean(value.trim())
  if (busy.value) timer = setTimeout(() => void navigate(0), 250)
}, { flush: 'sync' })

const onEnter = (event: KeyboardEvent) => {
  if (event.isComposing || busy.value) return
  if (event.shiftKey && index.value > 0) void navigate(index.value - 1)
  else if (!event.shiftKey && (hasNext.value || !hits.value.length)) void navigate(index.value + 1)
}
</script>

<template>
  <div
    role="search"
    aria-label="Find in thread"
    class="shrink-0 border-b border-default bg-default px-3 py-2"
    @keydown.esc.stop.prevent="emit('close')"
  >
    <div class="mx-auto flex max-w-5xl items-center gap-1">
      <input
        ref="input"
        v-model="term"
        type="search"
        aria-label="Find in thread"
        placeholder="Find in thread"
        class="min-w-0 flex-1 rounded-md bg-elevated px-2 py-1 text-base outline-primary sm:text-sm"
        @keydown.enter.prevent="onEnter"
      >
      <span
        v-if="selected"
        class="text-xs tabular-nums text-muted"
        aria-live="polite"
      >{{ index + 1 }} / {{ hits.length }}{{ cursor ? '+' : '' }}</span>
      <UButton
        color="neutral"
        variant="ghost"
        icon="i-lucide-chevron-up"
        aria-label="Previous match"
        :disabled="busy || index <= 0"
        @click="navigate(index - 1)"
      />
      <UButton
        color="neutral"
        variant="ghost"
        icon="i-lucide-chevron-down"
        aria-label="Next match"
        :disabled="busy || !hasNext"
        @click="navigate(index + 1)"
      />
      <UButton
        color="neutral"
        variant="ghost"
        icon="i-lucide-x"
        aria-label="Close find"
        @click="emit('close')"
      />
    </div>
    <div
      v-if="term.trim()"
      role="status"
      class="mx-auto mt-1 max-w-5xl text-xs wrap-anywhere text-muted"
    >
      <span v-if="busy">Searching…</span>
      <span v-else-if="notice">{{ notice }}</span>
      <span
        v-else-if="snippet"
        class="line-clamp-3"
      >{{ snippet.before }}<mark class="rounded-sm bg-warning/30 text-highlighted">{{ snippet.match }}</mark>{{ snippet.after }}</span>
      <span v-else>This result is no longer visible.</span>
    </div>
  </div>
</template>
