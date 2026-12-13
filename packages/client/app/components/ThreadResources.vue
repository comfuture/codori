<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import LocalFilePreview from './LocalFilePreview.vue'
import { useThreadResources, type ResourceClient } from '../composables/useThreadResources'
import type { ChatMessage } from '~~/shared/codex-chat'
import type { ThreadResource } from '~~/shared/thread-resources'
import type { RpcWorkspace } from '~~/shared/workspace'

const props = defineProps<{
  threadId: string
  client: ResourceClient
  workspace: RpcWorkspace
  messages: ChatMessage[]
  revealSource: (target: { turnId: string, itemId: string | null }) => Promise<boolean>
}>()
const emit = defineEmits<{ close: [] }>()

const { rows, unavailable, loading, error, cursor, loadMore, refresh, lookup } = useThreadResources(
  props.client, computed(() => ({ threadId: props.threadId })), () => props.messages
)

const filters = ['All', 'Files', 'Web', 'Steers'] as const
const filter = ref<typeof filters[number]>('All')
const visible = computed(() => rows.value.filter(row =>
  filter.value === 'All' || row.kind === filter.value || (filter.value === 'Steers' && row.label === 'Steer')
))
const preview = ref<string | null>(null)
const back = ref<{ $el: HTMLElement } | null>(null)
let previousFocus: HTMLElement | null = null
const showPreview = async (path: string | null) => {
  if (path) previousFocus = document.activeElement as HTMLElement | null
  preview.value = path
  await nextTick()
  if (path) back.value?.$el.focus()
  else previousFocus?.focus()
}

const locating = ref<string | null>(null)
const missing = ref<string | null>(null)
const jump = async (row: ThreadResource) => {
  if (!row.turnId || locating.value) return
  locating.value = row.key
  missing.value = null
  try {
    if (await props.revealSource({ turnId: row.turnId, itemId: row.itemId })) emit('close')
    else missing.value = row.key
  } catch {
    missing.value = row.key
  } finally {
    locating.value = null
  }
}
</script>

<template>
  <LocalFilePreview
    v-if="preview"
    :path="preview"
    :workspace="workspace"
    transport="rpc"
    eyebrow="Thread resource"
  >
    <template #actions>
      <UButton
        ref="back"
        label="Back"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        @click="showPreview(null)"
      />
    </template>
  </LocalFilePreview>

  <div
    v-show="!preview"
    class="flex min-h-0 flex-1 flex-col gap-3"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div
        role="group"
        aria-label="Filter resources"
        class="flex flex-wrap gap-1"
      >
        <UButton
          v-for="name in filters"
          :key="name"
          size="sm"
          :label="name"
          :aria-pressed="filter === name"
          :variant="filter === name ? 'soft' : 'ghost'"
          :color="filter === name ? 'primary' : 'neutral'"
          @click="filter = name"
        />
      </div>
      <UButton
        label="Refresh"
        aria-label="Refresh resources"
        color="neutral"
        variant="subtle"
        :loading="loading"
        :disabled="!!locating"
        @click="missing = null; refresh()"
      />
    </div>

    <div
      class="min-h-0 flex-1 overflow-auto overscroll-contain text-sm [overflow-wrap:anywhere] focus-visible:outline-primary"
      role="region"
      tabindex="0"
      aria-label="Thread resources"
    >
      <p
        v-if="error"
        role="status"
        class="mb-3 text-muted"
      >
        {{ error }}
      </p>
      <details
        v-if="unavailable.size"
        class="mb-3 rounded-lg bg-elevated p-3"
      >
        <summary class="cursor-pointer font-medium">
          Metadata unavailable for {{ unavailable.size }} {{ unavailable.size === 1 ? 'turn' : 'turns' }}
        </summary>
        <ul class="mt-2 space-y-2">
          <li
            v-for="[turnId, state] in unavailable"
            :key="turnId"
          >
            <div class="flex items-center justify-between gap-2">
              <span
                class="truncate font-mono text-xs text-muted"
                :title="turnId"
              >{{ turnId }}</span>
              <UButton
                v-if="state.cursor !== null"
                class="shrink-0"
                size="sm"
                color="neutral"
                variant="outline"
                :loading="state.loading"
                :label="state.cursor ? 'Check more items' : 'Check turn items'"
                @click="lookup(turnId)"
              />
              <span
                v-else-if="!state.error"
                class="shrink-0 text-muted"
              >Checked</span>
            </div>
            <p
              v-if="state.error"
              role="status"
              class="text-muted"
            >
              {{ state.error }}
            </p>
          </li>
        </ul>
      </details>
      <ul class="divide-y divide-default">
        <li
          v-for="row in visible"
          :key="row.key"
          class="space-y-1.5 py-3"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-muted">{{ row.label }}</span>
            <UButton
              v-if="row.turnId"
              color="neutral"
              variant="ghost"
              size="sm"
              label="Go to source"
              :loading="locating === row.key"
              :disabled="!!locating"
              @click="jump(row)"
            />
          </div>
          <a
            v-if="row.href"
            class="block text-primary underline underline-offset-2"
            :href="row.href"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ row.text }}
            <UIcon
              name="i-lucide-arrow-up-right"
              aria-hidden="true"
            />
            <span
              v-if="row.href !== row.text"
              class="block text-xs text-muted"
            >{{ row.href }}</span>
          </a>
          <button
            v-else-if="row.path"
            type="button"
            class="flex w-full cursor-pointer items-start gap-2 text-left text-primary hover:underline"
            @click="showPreview(row.path)"
          >
            <UIcon
              name="i-lucide-file"
              class="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
            {{ row.text }}
          </button>
          <p
            v-else
            class="whitespace-pre-wrap"
          >
            {{ row.text }}
          </p>
          <p
            v-if="row.unavailable"
            class="text-xs text-muted"
          >
            {{ row.unavailable }}
          </p>
          <p
            v-if="missing === row.key"
            role="status"
            class="text-xs text-muted"
          >
            Source unavailable.
          </p>
        </li>
      </ul>
      <p
        v-if="loading"
        role="status"
        class="text-muted"
      >
        Loading resources…
      </p>
      <p
        v-else-if="!visible.length && !error"
        role="status"
        class="text-muted"
      >
        {{ cursor || unavailable.size || rows.length ? 'No matches in loaded resources.' : 'No resources found.' }}
      </p>
      <UButton
        v-if="cursor"
        block
        color="neutral"
        variant="subtle"
        :loading="loading"
        :label="error ? 'Retry' : 'Load more'"
        @click="loadMore"
      />
    </div>
  </div>
</template>
