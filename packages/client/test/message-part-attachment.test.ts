// @vitest-environment jsdom

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import MessagePartAttachment from '../app/components/message-part/Attachment.vue'
import type { ChatPart } from '../shared/codex-chat'

const renderAttachment = (attachment: Extract<ChatPart, { type: 'attachment' }>['attachment']) =>
  mount(MessagePartAttachment, {
    props: {
      workspace: { kind: 'chat', id: 'demo' },
      part: { type: 'attachment', attachment }
    },
    global: {
      stubs: {
        UChatAttachment: true,
        UModal: { props: ['open'], template: '<div v-if="open"><slot name="body" /></div>' }
      }
    }
  })

describe('MessagePartAttachment', () => {
  it('keeps native playback controls beside small audio cards', () => {
    const wrapper = renderAttachment({
      kind: 'audio', name: 'voice-note.mp3', mediaType: 'audio/mpeg', url: 'data:audio/mpeg;base64,abc123'
    })
    expect(wrapper.get('u-chat-attachment-stub').attributes()).toMatchObject({
      name: 'voice-note.mp3', size: 'sm', type: 'audio/mpeg', icon: 'i-lucide-audio-lines'
    })
    const audio = wrapper.get('audio')
    expect(audio.attributes('src')).toBe('data:audio/mpeg;base64,abc123')
    expect(audio.attributes()).toHaveProperty('controls')
    expect(wrapper.find('img').exists()).toBe(false)
  })

  it('opens local chat images at full size using the scoped preview URL', async () => {
    const wrapper = renderAttachment({
      kind: 'image', name: 'demo.png', mediaType: 'image/png', localPath: '/tmp/demo.png'
    })
    const card = wrapper.get('u-chat-attachment-stub')
    expect(card.attributes()).toMatchObject({ size: 'sm', as: 'button', name: 'demo.png' })
    expect(card.attributes('url')).toContain('/api/chats/demo/attachments/file?path=%2Ftmp%2Fdemo.png')
    expect(wrapper.find('img').exists()).toBe(false)
    await card.trigger('click')
    expect(wrapper.get('img').attributes('src')).toBe(card.attributes('url'))
  })

  it('shows a non-interactive card when only a file ID is available', () => {
    const wrapper = renderAttachment({
      kind: 'image', name: 'image', mediaType: 'image/*', fileId: 'file-123'
    })
    const card = wrapper.get('u-chat-attachment-stub')
    expect(card.attributes()).toMatchObject({ as: 'div', description: 'Preview unavailable' })
    expect(card.attributes('url')).toBeUndefined()
    expect(wrapper.html()).not.toContain('file-123')
  })
})
