import { describe, expect, it } from 'vitest'
import { useChatAttachments } from '../app/composables/useChatAttachments'
import { MAX_ATTACHMENTS_PER_MESSAGE } from '../shared/chat-attachments'

describe('chat prompt file model', () => {
  it('keeps stable draft identities and validates only newly selected files', () => {
    const { promptFiles, attachments, removeAttachment, error } = useChatAttachments('demo')
    const file = new File(['first'], 'photo.png', { type: 'image/png' })
    promptFiles.value = [file]
    const first = attachments.value[0]!
    promptFiles.value = [...promptFiles.value, new File([], 'bad.txt', { type: 'text/plain' }), file]
    expect(error.value).toContain('Only image')
    expect(attachments.value[0]).toBe(first)
    expect(attachments.value).toHaveLength(2)
    expect(attachments.value[1]?.previewUrl).not.toBe(first.previewUrl)
    removeAttachment(first.id)
    expect(promptFiles.value).toEqual([file])
    expect(attachments.value[0]?.id).not.toBe(first.id)

    promptFiles.value = [...promptFiles.value, ...Array(MAX_ATTACHMENTS_PER_MESSAGE).fill(file)]
    expect(attachments.value).toHaveLength(MAX_ATTACHMENTS_PER_MESSAGE)
    expect(error.value).toContain('up to')
  })
})
