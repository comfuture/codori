// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import SubagentTranscriptPanel from '../app/components/SubagentTranscriptPanel.vue'
import type { SubagentHistory } from '../app/composables/useSubagentPanelsController'
import type { ChatMessage, VisualSubagentPanel } from '../shared/codex-chat'

const message = (id: string): ChatMessage => ({ id, role: 'assistant', parts: [] })

describe('subagent transcript', () => {
  it('loads only on upward scroll near the top and anchors the visible row across a simultaneous live append', async () => {
    const loadOlder = vi.fn(async () => {})
    const agent: VisualSubagentPanel & { history: SubagentHistory } = {
      threadId: 'child', name: 'Child', status: 'running', firstSeenAt: 1, lastSeenAt: 2,
      messages: [message('visible'), message('latest')],
      history: {
        workspace: { kind: 'chat', id: 'chat' }, parentThreadId: 'parent',
        nextCursor: 'previous', failed: false, loading: false, loadOlder
      }
    }
    const wrapper = mount(SubagentTranscriptPanel, {
      props: { agent },
      global: {
        stubs: {
          UButton: true,
          UBadge: true,
          UChatMessages: {
            props: ['messages'],
            template: '<div><slot v-for="message in messages" :key="message.id" name="content" :message="message" /></div>'
          },
          MessageContent: { template: '<div />' }
        }
      }
    })
    const viewport = wrapper.get('.overflow-y-auto')
    const element = viewport.element as HTMLElement
    const rows = () => [...element.querySelectorAll<HTMLElement>('[data-chat-message-id]')]
    Object.defineProperties(element, {
      clientHeight: { value: 200 },
      scrollHeight: { get: () => rows().length * 300 }
    })
    const visible = wrapper.get('[data-chat-message-id="visible"]').element as HTMLElement
    visible.getBoundingClientRect = () => new DOMRect(0, rows().indexOf(visible) * 300 - element.scrollTop, 200, 300)
    element.scrollTop = 220
    await viewport.trigger('scroll')
    element.scrollTop = 180
    await viewport.trigger('scroll')
    expect(loadOlder).not.toHaveBeenCalled()
    element.scrollTop = 50
    await viewport.trigger('scroll')
    expect(loadOlder).toHaveBeenCalledOnce()
    element.scrollTop = 150
    await viewport.trigger('scroll')
    await wrapper.setProps({ agent: {
      ...agent, messages: [message('earlier'), ...agent.messages, message('live')]
    } })
    await flushPromises()
    expect(element.scrollTop).toBe(450)
    expect(loadOlder).toHaveBeenCalledOnce()
    wrapper.unmount()
  })
})
