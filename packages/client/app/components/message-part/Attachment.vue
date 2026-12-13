<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRuntimeConfig } from '#imports'
import { resolveAttachmentPreviewUrl, type WorkspaceAttachmentScope } from '~~/shared/chat-attachments'
import type { ChatPart } from '~~/shared/codex-chat'

const props = defineProps<{
  projectId?: string
  workspace?: WorkspaceAttachmentScope
  part?: Extract<ChatPart, { type: 'attachment' }> | null
}>()

const runtimeConfig = useRuntimeConfig()
const workspaceScope = computed<WorkspaceAttachmentScope | null>(() =>
  props.workspace ?? (props.projectId ? { kind: 'project', id: props.projectId } : null)
)
const previewOpen = ref(false)
const isAudio = computed(() => props.part?.attachment.kind === 'audio')

const previewUrl = computed(() => {
  const attachment = props.part?.attachment
  const workspace = workspaceScope.value
  if (!attachment) {
    return null
  }

  if (attachment.url) {
    return attachment.url
  }

  if (!attachment.localPath || !workspace) {
    return null
  }

  return resolveAttachmentPreviewUrl({
    workspace,
    path: attachment.localPath,
    configuredBase: String(runtimeConfig.public.serverBase ?? '')
  })
})
</script>

<template>
  <div
    v-if="part"
    class="min-w-0 space-y-2"
  >
    <UChatAttachment
      size="sm"
      :as="!isAudio && previewUrl ? 'button' : 'div'"
      :name="part.attachment.name"
      :type="part.attachment.mediaType"
      :url="previewUrl ?? undefined"
      :description="part.attachment.fileId ? 'Preview unavailable' : undefined"
      :icon="isAudio ? 'i-lucide-audio-lines' : 'i-lucide-image'"
      :class="{ 'cursor-zoom-in': !isAudio && previewUrl }"
      @click="previewOpen = true"
    />
    <audio
      v-if="isAudio && previewUrl"
      :src="previewUrl"
      :aria-label="part.attachment.name"
      controls
      preload="metadata"
      class="max-w-full"
    />
    <UModal
      v-else-if="previewUrl"
      v-model:open="previewOpen"
      :title="part.attachment.name"
      :ui="{ content: 'max-w-4xl', title: 'break-all' }"
    >
      <template #body>
        <img
          :src="previewUrl"
          :alt="part.attachment.name"
          class="mx-auto max-h-[75dvh] object-contain"
        >
      </template>
    </UModal>
  </div>
</template>
