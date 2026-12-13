// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import ThreadLibraryDrawer from '../app/components/ThreadLibraryDrawer.vue'
import { useThreadLibrary, type ThreadMemory } from '../app/composables/useThreadLibrary'
import type { RpcWorkspace } from '../shared/workspace'

const setup = () => {
  const threadId = ref<string | null>('a')
  const workspace = ref<RpcWorkspace>({ kind: 'chat', id: 'demo' })
  const client = { request: vi.fn(), isConnected: vi.fn(() => true) }
  let library!: ReturnType<typeof useThreadLibrary>
  const wrapper = mount({
    setup() {
      library = useThreadLibrary(workspace, threadId, () => client)
      return () => null
    }
  })
  return { ...library, wrapper, threadId, workspace, client }
}

describe('thread memory', () => {
  it('only reads a loaded thread on demand, re-reading on refresh and reopen', async () => {
    const { threadId, client, readMemory, memory, close } = setup()
    expect(client.request).not.toHaveBeenCalled()
    threadId.value = null
    await readMemory()
    threadId.value = 'b'
    client.isConnected.mockReturnValueOnce(false)
    await readMemory()
    expect(client.request).not.toHaveBeenCalled()
    client.request.mockResolvedValueOnce({ summary: 'one' }).mockResolvedValueOnce({ summary: null })
      .mockResolvedValueOnce({ summary: 'two' })
    const first = readMemory()
    expect(memory.value.status).toBe('loading')
    await first
    expect(memory.value).toEqual({ status: 'available', summary: 'one' })
    await readMemory()
    expect(memory.value).toEqual({ status: 'empty' })
    close()
    await readMemory()
    expect(memory.value).toEqual({ status: 'available', summary: 'two' })
    close()
    expect(memory.value).toEqual({ status: 'empty' })
    expect(client.request.mock.calls).toEqual(Array(3).fill(['thread/memory/read', { threadId: 'b' }]))
  })

  it('does not request or retain memory while browsing resources', async () => {
    const { panel, client, openResources, readMemory, memory } = setup()
    openResources()
    expect(panel.value).toBe('resources')
    expect(client.request).not.toHaveBeenCalled()
    client.request.mockResolvedValue({ summary: 'stale' })
    const pending = readMemory()
    openResources()
    await pending
    expect(memory.value).toEqual({ status: 'empty' })
  })

  it.each(['thread', 'workspace', 'close', 'dispose'])('drops stale reads on %s', async (change) => {
    const { threadId, workspace, wrapper, client, readMemory, memory, panel, close } = setup()
    client.request.mockResolvedValue({ summary: 'stale' })
    const pending = readMemory()
    if (change === 'thread') threadId.value = 'b'
    if (change === 'workspace') workspace.value = { kind: 'project', id: 'demo' }
    if (change === 'close') close()
    if (change === 'dispose') wrapper.unmount()
    await pending
    expect(panel.value).toBeNull()
    expect(memory.value).toEqual({ status: 'empty' })
  })

  it('distinguishes unsupported and retryable errors without exposing payloads', async () => {
    const { client, readMemory, memory } = setup()
    client.request.mockRejectedValueOnce(Object.assign(new Error('private'), { code: -32601 }))
      .mockRejectedValueOnce(new Error('private')).mockResolvedValueOnce({ summary: '  ' })
    await readMemory()
    expect(memory.value).toEqual({ status: 'unavailable' })
    await readMemory()
    expect(memory.value).toEqual({ status: 'failed' })
    await readMemory()
    expect(memory.value).toEqual({ status: 'empty' })
  })
})

const drawer = (memory: ThreadMemory) => mount(ThreadLibraryDrawer, {
  props: { memory },
  global: {
    stubs: {
      USlideover: { template: '<section><slot name="body" /><button @click="$emit(\'update:open\', false)">Close</button></section>' },
      UButton: { props: ['label'], template: '<button>{{ label }}</button>' }
    }
  }
})

describe('ThreadLibraryDrawer', () => {
  it('keeps formatting as focusable inert text and exposes refresh and close', async () => {
    const summary = '<img src="x">\n[link](https://example.test)'
    const wrapper = drawer({ status: 'available', summary })
    expect(wrapper.get('[role="region"][tabindex="0"]').text()).toBe(summary)
    expect(wrapper.find('img, a').exists()).toBe(false)
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('refresh')).toHaveLength(1)
    await wrapper.findAll('button').at(-1)!.trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('labels empty and retry states', async () => {
    const wrapper = drawer({ status: 'empty' })
    expect(wrapper.get('[role="status"]').text()).toBe('No memory summary for this thread.')
    await wrapper.setProps({ memory: { status: 'failed' } })
    expect(wrapper.get('button').text()).toBe('Retry')
  })
})
