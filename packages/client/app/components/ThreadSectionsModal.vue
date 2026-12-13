<script setup lang="ts">
import { computed, ref } from 'vue'
import type { useThreadSections } from '../composables/useThreadSections'
import type { ThreadSummary } from '../composables/useThreadSummaries'
import type { ThreadSection } from '~~/shared/generated/codex-app-server/v2'

const emit = defineEmits<{ close: [] }>()
const props = defineProps<{
  sections: ReturnType<typeof useThreadSections>
  threads: ThreadSummary[]
}>()

const mode = ref<'browse' | 'edit' | 'delete'>('browse')
const target = ref<ThreadSection>()
const name = ref('')
const current = computed(() => props.sections.moving && props.sections.memberships.get(props.sections.moving.id))
const title = computed(() => {
  if (mode.value === 'delete') return 'Delete section?'
  if (mode.value === 'edit') return target.value ? 'Rename section' : 'New section'
  return props.sections.moving ? 'Move thread' : 'Sections'
})
const description = computed(() => {
  if (mode.value === 'delete') {
    return `Deleting “${target.value?.name}” removes it from every project on this server. All its threads become unsectioned and stay in their original projects. No threads are deleted or archived.`
  }
  if (props.sections.moving) return props.sections.moving.title
  return 'Sections are shared across this server. Only threads in this project are shown.'
})

const browse = () => {
  mode.value = 'browse'
  target.value = undefined
  name.value = ''
}

const edit = (section?: ThreadSection) => {
  target.value = section
  name.value = section?.name ?? ''
  mode.value = 'edit'
}

const save = async () => {
  if (!name.value.trim()) return
  if (target.value) await props.sections.rename(target.value.id, name.value.trim())
  else await props.sections.create(name.value.trim())
  browse()
}

const confirmDelete = async () => {
  if (target.value) await props.sections.remove(target.value.id)
  browse()
}
</script>

<template>
  <UModal
    :open="sections.open"
    :title="title"
    :description="description"
    :dismissible="!sections.saving"
    :close="!sections.saving"
    :ui="{ content: 'sm:max-w-md', description: 'wrap-anywhere' }"
    @update:open="emit('close')"
  >
    <template #body>
      <p
        v-if="sections.error"
        role="alert"
        class="mb-3 text-sm text-error"
      >
        {{ sections.error }}
      </p>
      <form
        v-if="mode === 'edit'"
        class="space-y-4"
        @submit.prevent="save"
      >
        <UFormField label="Section name">
          <UInput
            v-model="name"
            autofocus
            required
            class="w-full"
          />
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            :disabled="sections.saving"
            @click="browse"
          />
          <UButton
            type="submit"
            :label="target ? 'Rename' : 'Create'"
            :disabled="!name.trim()"
            :loading="sections.saving"
          />
        </div>
      </form>
      <div
        v-else-if="mode === 'delete'"
        class="flex justify-end gap-2"
      >
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          :disabled="sections.saving"
          @click="browse"
        />
        <UButton
          color="error"
          label="Delete section"
          :loading="sections.saving"
          @click="confirmDelete"
        />
      </div>
      <div
        v-else
        class="space-y-1"
      >
        <UButton
          v-if="!sections.moving"
          label="Recent"
          color="neutral"
          icon="i-lucide-history"
          :variant="sections.selected === undefined ? 'soft' : 'ghost'"
          class="w-full py-2.5"
          @click="sections.select()"
        />
        <p
          v-if="sections.loading"
          role="status"
          class="p-2 text-sm text-muted"
        >
          Loading sections…
        </p>
        <UButton
          v-else-if="sections.unavailable"
          label="Retry"
          variant="outline"
          @click="sections.show(sections.moving ?? undefined)"
        />
        <template v-else>
          <UButton
            v-if="!sections.moving || current"
            :label="sections.moving ? 'Remove from section' : 'Unsectioned'"
            color="neutral"
            icon="i-lucide-folder-minus"
            :variant="sections.selected === null ? 'soft' : 'ghost'"
            class="w-full py-2.5"
            :disabled="sections.saving"
            @click="sections.moving ? sections.move(null) : sections.select(null)"
          />
          <div
            v-for="section in sections.catalog"
            :key="section.id"
            class="flex items-center gap-1"
          >
            <UButton
              :label="section.name"
              icon="i-lucide-folder"
              color="neutral"
              :variant="(sections.moving ? current : sections.selected) === section.id ? 'soft' : 'ghost'"
              :disabled="sections.saving || (!!sections.moving && current === section.id)"
              class="min-w-0 flex-1 py-2.5"
              :ui="{ label: 'truncate' }"
              @click="sections.moving ? sections.move(section.id) : sections.select(section.id)"
            />
            <template v-if="!sections.moving">
              <UButton
                icon="i-lucide-pencil"
                :aria-label="`Rename ${section.name}`"
                variant="ghost"
                color="neutral"
                size="lg"
                @click="edit(section)"
              />
              <UButton
                icon="i-lucide-trash-2"
                :aria-label="`Delete ${section.name}`"
                variant="ghost"
                color="neutral"
                size="lg"
                @click="target = section; mode = 'delete'"
              />
            </template>
          </div>
          <UButton
            v-if="!sections.moving"
            label="New section"
            icon="i-lucide-plus"
            variant="ghost"
            class="w-full py-2.5"
            @click="edit()"
          />
          <template v-else-if="current && current === sections.selected">
            <USeparator
              label="Reorder in this section"
              class="py-2"
            />
            <UButton
              label="Move to end"
              icon="i-lucide-arrow-down-to-line"
              color="neutral"
              variant="ghost"
              class="w-full py-2.5"
              :disabled="sections.saving"
              @click="sections.move(current)"
            />
            <UButton
              v-for="thread in threads.filter(row => row.id !== sections.moving?.id)"
              :key="thread.id"
              :label="`Move before ${thread.title}`"
              icon="i-lucide-arrow-up-to-line"
              color="neutral"
              variant="ghost"
              class="w-full py-2.5"
              :ui="{ label: 'truncate' }"
              :disabled="sections.saving"
              @click="sections.move(current, thread.id)"
            />
          </template>
        </template>
      </div>
    </template>
  </UModal>
</template>
