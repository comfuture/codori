import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue'
import { useRuntimeConfig } from '#imports'
import { $fetch } from 'ofetch'
import {
  resolveAttachmentUploadUrl,
  type WorkspaceAttachmentScope,
  type ProjectAttachmentUploadResponse,
  validateAttachmentSelection
} from '~~/shared/chat-attachments'

export type DraftAttachment = {
  id: string
  file: File
  name: string
  mediaType: string
  previewUrl: string
}

const createAttachmentId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`

export const useChatAttachments = (workspace: MaybeRefOrGetter<string | WorkspaceAttachmentScope>) => {
  const runtimeConfig = useRuntimeConfig()
  const attachments = ref<DraftAttachment[]>([])
  const isUploading = ref(false)
  const error = ref<string | null>(null)

  const revokePreviewUrl = (attachment: Pick<DraftAttachment, 'previewUrl'>) => {
    if (import.meta.client) {
      URL.revokeObjectURL(attachment.previewUrl)
    }
  }

  const addFiles = (fileList?: FileList | File[] | null) => {
    const files = Array.from(fileList ?? [])
    if (!files.length) {
      return
    }

    const { accepted, issues } = validateAttachmentSelection(files, attachments.value.length)
    error.value = issues[0]?.message ?? null

    if (!accepted.length) {
      return
    }

    attachments.value = [
      ...attachments.value,
      ...accepted.map(file => ({
        id: createAttachmentId(),
        file,
        name: file.name,
        mediaType: file.type || 'application/octet-stream',
        previewUrl: URL.createObjectURL(file)
      }))
    ]
  }

  const removeAttachment = (id: string) => {
    const existing = attachments.value.find(attachment => attachment.id === id)
    if (existing) {
      revokePreviewUrl(existing)
    }
    attachments.value = attachments.value.filter(attachment => attachment.id !== id)
    if (!attachments.value.length) {
      error.value = null
    }
  }

  const replaceAttachments = (next: DraftAttachment[]) => {
    attachments.value = next
  }

  const clearAttachments = (options: { revoke?: boolean } = {}) => {
    if (options.revoke !== false) {
      for (const attachment of attachments.value) {
        revokePreviewUrl(attachment)
      }
    }

    attachments.value = []
    error.value = null
  }

  const discardSnapshot = (snapshot: DraftAttachment[]) => {
    for (const attachment of snapshot) {
      revokePreviewUrl(attachment)
    }
  }

  // ChatPrompt appends selected, pasted and dropped files. The custom files slot
  // removes by draft ID so existing previews survive validation and retries.
  const promptFiles = computed({
    get: () => attachments.value.map(attachment => attachment.file),
    set: (files: File[] | undefined) => addFiles(files?.slice(attachments.value.length))
  })

  const uploadAttachments = async (
    threadId: string,
    selectedAttachments: DraftAttachment[]
  ) => {
    if (!selectedAttachments.length) {
      return []
    }

    const formData = new FormData()
    formData.append('threadId', threadId)
    for (const attachment of selectedAttachments) {
      formData.append('file', attachment.file, attachment.name)
    }

    isUploading.value = true
    try {
      const response = await $fetch<ProjectAttachmentUploadResponse>(
        resolveAttachmentUploadUrl({
          workspace: (() => {
            const resolvedWorkspace = toValue(workspace)
            return typeof resolvedWorkspace === 'string'
              ? { kind: 'project' as const, id: resolvedWorkspace }
              : resolvedWorkspace
          })(),
          configuredBase: String(runtimeConfig.public.serverBase ?? '')
        }),
        {
          method: 'POST',
          body: formData
        }
      )

      return response.files
    } finally {
      isUploading.value = false
    }
  }

  return {
    attachments,
    promptFiles,
    isUploading,
    error,
    removeAttachment,
    replaceAttachments,
    clearAttachments,
    discardSnapshot,
    uploadAttachments
  }
}
