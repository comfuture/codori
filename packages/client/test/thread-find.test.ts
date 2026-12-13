// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import ThreadFind from '../app/components/ThreadFind.vue'
import { isTranscriptFind } from '../app/utils/thread-find'

const hit = {
  itemId: 'i', turnId: 't', turnCursor: 'turn',
  snippet: '🙂한글.*한글.*<img>', snippetMatchRange: { start: 2, end: 6 }
}
const setup = (search = vi.fn()) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const reveal = vi.fn().mockResolvedValue(true)
  const wrapper = mount(ThreadFind, {
    props: { search, reveal, threadId: 'thread', visible: () => true },
    global: { stubs: { UButton: { template: '<button />' } } }
  })
  const query = async (term: string) => {
    await wrapper.get('input').setValue(term)
    await vi.advanceTimersByTimeAsync(250)
    await flushPromises()
  }
  return { search, wrapper, query, reveal }
}
afterEach(() => vi.useRealTimers())

it('pages repeated hits independently, renders text only and goes back by keyboard', async () => {
  const { search, wrapper, query, reveal } = setup()
  search.mockResolvedValueOnce({ data: [hit], nextCursor: 'occurrence' })
    .mockResolvedValueOnce({ data: [{ ...hit, snippetMatchRange: { start: 6, end: 10 } }], nextCursor: null })
  await query('한글.*')
  expect(wrapper.get('mark').text()).toBe('한글.*')
  expect(wrapper.find('img').exists()).toBe(false)
  await wrapper.get('[aria-label="Next match"]').trigger('click')
  await flushPromises()
  expect(search).toHaveBeenLastCalledWith({ threadId: 'thread', searchTerm: '한글.*', cursor: 'occurrence', limit: 30 })
  expect(wrapper.get('mark').element.previousSibling?.textContent).toBe('🙂한글.*')
  await wrapper.get('input').trigger('keydown', { key: 'Enter', shiftKey: true })
  expect(reveal).toHaveBeenLastCalledWith(hit)
  wrapper.unmount()
})

it('discards late hits after a query change or unmount', async () => {
  const { search, wrapper, query, reveal } = setup()
  const pending = Promise.withResolvers<unknown>()
  search.mockReturnValue(pending.promise)
  await query('one')
  await query('two')
  wrapper.unmount()
  pending.resolve({ data: [hit], nextCursor: null })
  await flushPromises()
  expect(reveal).not.toHaveBeenCalled()
})

it('distinguishes empty, stale, removed and unsupported results, withholding hidden snippets', async () => {
  const { search, wrapper, query, reveal } = setup()
  search.mockResolvedValueOnce({ data: [], nextCursor: null })
    .mockRejectedValueOnce(new Error('expired cursor'))
    .mockResolvedValueOnce({ data: [hit], nextCursor: null })
    .mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: -32601 }))
  reveal.mockResolvedValue(false)
  for (const term of ['No matches', 'Results changed', 'removed', 'browser find']) {
    await query(term)
    expect(wrapper.text()).toContain(term)
    expect(wrapper.find('mark').exists()).toBe(false)
  }
  wrapper.unmount()
})

it('scopes browser shortcuts to transcript content outside editors', () => {
  const viewport = document.createElement('div')
  const editor = document.createElement('textarea')
  viewport.append(editor)
  const find = (target: HTMLElement) => isTranscriptFind({ target, key: 'f', ctrlKey: true } as unknown as KeyboardEvent, viewport)
  expect(find(viewport)).toBe(true)
  expect(find(editor)).toBe(false)
  expect(find(document.createElement('div'))).toBe(false)
})
