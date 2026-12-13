/* eslint-disable vue/one-component-per-file */
// @vitest-environment jsdom

import { defineComponent, h, nextTick, shallowReactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { provideDeferredToolOutput } from '../app/composables/useDeferredToolOutput'
import type { CodexRpcClient } from '../shared/codex-rpc'
import { createFallbackCommandItemData, createFallbackMcpToolItemData, DEFAULT_TOOL_OUTPUT_CHARACTER_LIMIT } from '../shared/tool-items'
import MessagePartToolGroup from '../app/components/message-part/ToolGroup.vue'
import {
  ITEM_PART,
  TOOL_GROUP_PART,
  type ChatPart
} from '../shared/codex-chat'

const UChatToolStub = defineComponent({
  name: 'UChatTool',
  props: {
    text: {
      type: String,
      default: ''
    },
    suffix: {
      type: String,
      default: ''
    },
    open: {
      type: Boolean,
      default: false
    }
  },
  emits: ['update:open'],
  template: `
    <section data-testid="tool-group">
      <button type="button" data-testid="trigger" @click="$emit('update:open', !open)">
        <span data-testid="text">{{ text }}</span>
        <span data-testid="suffix">{{ suffix }}</span>
      </button>
      <div v-if="open" data-testid="body">
        <slot />
      </div>
    </section>
  `
})

const MessagePartItemStub = defineComponent({
  name: 'MessagePartItem',
  props: {
    part: {
      type: Object,
      required: true
    }
  },
  template: '<article data-testid="child">{{ part.data.kind }}:{{ part.data.item.id }}</article>'
})

describe('MessagePartToolGroup', () => {
  it('renders a collapsed summary and expands existing child item renderers', async () => {
    const part: Extract<ChatPart, { type: typeof TOOL_GROUP_PART }> = {
      type: TOOL_GROUP_PART,
      data: {
        id: 'tool-group:2:cmd-1:search-1',
        summary: '2 tool calls',
        details: '1 command, 1 web search',
        messages: [{
          id: 'cmd-1',
          role: 'system',
          parts: [{
            type: ITEM_PART,
            data: {
              kind: 'command_execution',
              item: {
                type: 'commandExecution',
                id: 'cmd-1',
                pluginId: null,
                scriptPath: null,
                command: 'rg grouped',
                cwd: '/tmp',
                processId: null,
                source: 'agent',
                status: 'completed',
                commandActions: [],
                aggregatedOutput: null,
                exitCode: 0,
                durationMs: 10
              }
            }
          }]
        }, {
          id: 'search-1',
          role: 'system',
          parts: [{
            type: ITEM_PART,
            data: {
              kind: 'web_search',
              item: {
                type: 'webSearch',
                id: 'search-1',
                query: 'openai codex grouping',
                action: null,
                results: null
              },
              status: 'completed'
            }
          }]
        }]
      }
    }

    const wrapper = mount(MessagePartToolGroup, {
      props: { part },
      global: {
        stubs: {
          UChatTool: UChatToolStub,
          MessagePartItem: MessagePartItemStub
        }
      }
    })

    expect(wrapper.get('[data-testid="text"]').text()).toBe('2 tool calls')
    expect(wrapper.get('[data-testid="suffix"]').text()).toBe('1 command, 1 web search')
    expect(wrapper.find('[data-testid="body"]').exists()).toBe(false)

    await wrapper.get('[data-testid="trigger"]').trigger('click')

    expect(wrapper.findAll('[data-testid="child"]').map(child => child.text())).toEqual([
      'command_execution:cmd-1',
      'web_search:search-1'
    ])
  })
})

const groupedTools = (threadId = 'thread'): Extract<ChatPart, { type: typeof TOOL_GROUP_PART }> => {
  const command = createFallbackCommandItemData('command')
  const mcp = createFallbackMcpToolItemData('mcp')
  command.item.status = 'completed'
  mcp.item.status = 'completed'
  return {
    type: TOOL_GROUP_PART,
    data: {
      id: 'tools', summary: '2 tools', details: '1 command, 1 MCP',
      messages: [command, mcp].map(data => ({
        id: data.item.id,
        role: 'system',
        parts: [{
          type: ITEM_PART,
          data: {
            ...data,
            deferredOutput: { threadId, turnId: 'turn', itemId: data.item.id }
          }
        }]
      }))
    }
  }
}

const mountTools = (request: CodexRpcClient['request'], part = groupedTools()) => {
  const client = { request }
  return mount(defineComponent({
    setup() {
      provideDeferredToolOutput(() => client)
      return () => h(MessagePartToolGroup, { part })
    }
  }), {
    global: {
      stubs: {
        UChatTool: UChatToolStub,
        UAlert: true,
        UButton: { props: ['label'], template: '<button>{{ label }}</button>' }
      }
    }
  })
}

const savedCommand = (text: string) => ({
  turnId: 'turn',
  item: { ...createFallbackCommandItemData('command').item, status: 'completed', aggregatedOutput: text }
})

describe('deferred grouped outputs', () => {
  it('waits for the selected child and caches only its bounded preview across remounts', async () => {
    const request = vi.fn().mockResolvedValue({
      data: [savedCommand('omitted header' + 'x'.repeat(DEFAULT_TOOL_OUTPUT_CHARACTER_LIMIT) + 'tail')]
    })
    const wrapper = mountTools(request)
    const trigger = (index: number) => wrapper.findAll('[data-testid="trigger"]')[index]!.trigger('click')
    await trigger(0)
    expect(request).not.toHaveBeenCalled()
    await trigger(1)
    await flushPromises()
    expect(request).toHaveBeenCalledExactlyOnceWith('thread/items/read', {
      threadId: 'thread', turnId: 'turn', itemIds: ['command']
    })
    expect(wrapper.text()).toContain('Saved output preview')
    expect(wrapper.text()).not.toContain('omitted header')
    expect(wrapper.get('[data-ansi-output]').text()).toHaveLength(DEFAULT_TOOL_OUTPUT_CHARACTER_LIMIT)
    expect(wrapper.text()).toContain('tail')
    await trigger(0)
    await trigger(0)
    await trigger(1)
    await flushPromises()
    expect(wrapper.text()).toContain('tail')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('falls back to full pages of the selected turn only when targeted reads are unsupported', async () => {
    const request = vi.fn()
      .mockRejectedValueOnce(new Error('Method not found'))
      .mockResolvedValueOnce({ data: [savedCommand('other output')], nextCursor: 'next' })
      .mockResolvedValueOnce({
        data: [{
          turnId: 'turn',
          item: { ...createFallbackMcpToolItemData('mcp').item, result: { content: ['result text'] } }
        }],
        nextCursor: 'unused'
      })
    const wrapper = mountTools(request)
    await wrapper.get('[data-testid="trigger"]').trigger('click')
    await wrapper.findAll('[data-testid="trigger"]')[2]!.trigger('click')
    await flushPromises()
    expect(request.mock.calls).toEqual([
      ['thread/items/read', { threadId: 'thread', turnId: 'turn', itemIds: ['mcp'] }],
      ['thread/items/list', { threadId: 'thread', turnId: 'turn', cursor: null, limit: 25 }],
      ['thread/items/list', { threadId: 'thread', turnId: 'turn', cursor: 'next', limit: 25 }]
    ])
    expect(wrapper.text()).toContain('result text')
    expect(wrapper.text()).not.toContain('other output')
  })

  it('reports partial reads and transient errors without scanning siblings or poisoning retries', async () => {
    const request = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: [{ ...savedCommand('wrong turn'), turnId: 'other' }] })
      .mockResolvedValueOnce({ data: [savedCommand('recovered')] })
    const wrapper = mountTools(request)
    await wrapper.get('[data-testid="trigger"]').trigger('click')
    await wrapper.findAll('[data-testid="trigger"]')[1]!.trigger('click')
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(1)
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('wrong turn')
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('recovered')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('stops a scoped fallback at a repeated cursor and offers retry', async () => {
    const request = vi.fn()
      .mockRejectedValueOnce(new Error('Method not found'))
      .mockResolvedValueOnce({ data: [], nextCursor: 'same' })
      .mockResolvedValueOnce({ data: [], nextCursor: 'same' })
    const wrapper = mountTools(request)
    await wrapper.get('[data-testid="trigger"]').trigger('click')
    await wrapper.findAll('[data-testid="trigger"]')[1]!.trigger('click')
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(3)
    expect(wrapper.get('[role="alert"] button').text()).toBe('Retry')
  })

  it('does not open a reused ID or display a late result after switching threads', async () => {
    let resolve!: (result: unknown) => void
    const pending = new Promise((done) => { resolve = done })
    const request = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce({ data: [savedCommand('new result')] })
    const part = shallowReactive(groupedTools())
    const wrapper = mountTools(request, part)
    await wrapper.get('[data-testid="trigger"]').trigger('click')
    await wrapper.findAll('[data-testid="trigger"]')[1]!.trigger('click')
    expect(wrapper.get('[role="status"]').text()).toContain('Loading')
    part.data = groupedTools('other').data
    await nextTick()
    expect(request).toHaveBeenCalledTimes(1)
    await wrapper.findAll('[data-testid="trigger"]')[1]!.trigger('click')
    expect(request).toHaveBeenLastCalledWith('thread/items/read', {
      threadId: 'other', turnId: 'turn', itemIds: ['command']
    })
    resolve({ data: [savedCommand('old result')] })
    await flushPromises()
    expect(wrapper.text()).toContain('new result')
    expect(wrapper.text()).not.toContain('old result')
  })

  it('keeps failed commands and inline MCP results visible without reads', async () => {
    const part = groupedTools()
    const command = createFallbackCommandItemData('command')
    command.item.status = 'failed'
    command.item.aggregatedOutput = 'failed command'
    const mcp = createFallbackMcpToolItemData('mcp')
    mcp.item.status = 'completed'
    mcp.item.result = { content: ['inline result'], structuredContent: null, _meta: null }
    part.data.messages[0]!.parts = [{ type: ITEM_PART, data: command }]
    part.data.messages[1]!.parts = [{ type: ITEM_PART, data: mcp }]
    const request = vi.fn()
    const wrapper = mountTools(request, part)
    await wrapper.get('[data-testid="trigger"]').trigger('click')
    expect(wrapper.text()).toContain('failed command')
    await wrapper.findAll('[data-testid="trigger"]')[2]!.trigger('click')
    expect(wrapper.text()).toContain('inline result')
    expect(request).not.toHaveBeenCalled()
  })
})
