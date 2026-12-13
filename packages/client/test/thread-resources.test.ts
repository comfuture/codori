import { flushPromises } from '@vue/test-utils'
import { effectScope, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useThreadResources, type ResourceClient } from '../app/composables/useThreadResources'
import { metadataResources } from '../shared/thread-resources'
import type { ThreadMetadataEntry, ThreadTurnMetadataRecord } from '../shared/generated/codex-app-server/v2'

const entry = (record: ThreadTurnMetadataRecord, sourceItemId: string | null = 'item'): ThreadMetadataEntry => ({
  turnId: 'turn', sourceItemId, firstSeenOrdinal: 1, record
})
const result = (url: string) => entry({
  type: 'webSearch', query: 'query', queries: ['query'], viewedUrl: 'https://example.test/',
  links: [{ title: 'Same title', url }]
})
const file = entry({ type: 'attachment', path: 'src/a.ts' }, null)
const page = (data: ThreadMetadataEntry[], nextCursor: string | null = null, unavailableTurnIds: string[] = []) =>
  ({ data, nextCursor, unavailableTurnIds })
const setup = (request: ResourceClient['request']) => {
  const scope = ref({ threadId: 'a' })
  const owner = effectScope()
  const view = owner.run(() => useThreadResources({ request }, scope, () => []))!
  return { ...view, scope, owner }
}

describe('thread metadata', () => {
  it('follows empty pages, accumulating coverage gaps and distinct links across overlap', async () => {
    const a = result('https://example.test/a')
    const b = result('https://example.test/b')
    const request = vi.fn().mockResolvedValueOnce(page([], 'next', ['missing']))
      .mockResolvedValueOnce(page([a, file], 'last'))
      .mockResolvedValueOnce(page([a, b, file], null, ['missing', 'other']))
    const view = setup(request)
    await flushPromises()
    expect(view.cursor.value).toBe('last')
    expect(view.rows.value.find(row => row.path)).toMatchObject({ turnId: 'turn', itemId: null })
    await view.loadMore()
    expect(view.rows.value.map(row => row.href).filter(Boolean)).toEqual([
      'https://example.test/', 'https://example.test/a', 'https://example.test/b'
    ])
    expect(view.rows.value).toHaveLength(5)
    expect([...view.unavailable.value.keys()]).toEqual(['missing', 'other'])
    expect(request.mock.calls.map(([, params]) => params.cursor)).toEqual([undefined, 'next', 'last'])
  })

  it('continues a summary in its original turn and restarts on refresh', async () => {
    const request = vi.fn().mockResolvedValue(page([]))
    const scope = ref({ threadId: 'a', turnId: 'turn', summary: { data: [file], nextCursor: 'from-summary' } })
    const view = effectScope().run(() => useThreadResources({ request }, scope, () => []))!
    expect(request).not.toHaveBeenCalled()
    expect(view.rows.value).toHaveLength(1)
    await view.loadMore()
    expect(request).toHaveBeenCalledWith('thread/metadata/list', {
      threadId: 'a', turnId: 'turn', cursor: 'from-summary', limit: 64
    })
    await view.refresh()
    expect(request).toHaveBeenLastCalledWith('thread/metadata/list', { threadId: 'a', turnId: 'turn', limit: 64 })
    expect(view.rows.value).toHaveLength(0)
  })

  it('bounds sparse scans and stops repeated continuations', async () => {
    const request = vi.fn()
    for (const cursor of ['1', '2', '3', '4', '2']) request.mockResolvedValueOnce(page([], cursor))
    const view = setup(request)
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(4)
    expect(view.cursor.value).toBe('4')
    await view.loadMore()
    expect(view.cursor.value).toBeNull()
    expect(view.error.value).toContain('Repeated')
  })

  it('drops in-flight requests on navigation and disposal', async () => {
    const request = vi.fn().mockResolvedValueOnce(page([file], 'old', ['stale'])).mockResolvedValueOnce(page([]))
    const view = setup(request)
    view.scope.value = { threadId: 'b' }
    await flushPromises()
    expect(view.rows.value).toEqual([])
    expect(view.unavailable.value.size).toBe(0)
    expect(view.cursor.value).toBeNull()
    request.mockResolvedValueOnce(page([file]))
    const pending = view.refresh()
    view.owner.stop()
    await pending
    expect(view.rows.value).toEqual([])
  })

  it('uses bounded scoped item pages only on demand and ignores a lookup after edits', async () => {
    const message = (id: string) => ({
      turnId: 'missing', item: { type: 'userMessage', id, content: [{ type: 'text', text: id }] }
    })
    const request = vi.fn().mockResolvedValueOnce(page([], null, ['missing']))
      .mockResolvedValueOnce({ data: [message('prompt')], nextCursor: 'next' })
      .mockResolvedValueOnce({ data: [message('steer')], nextCursor: 'last' })
      .mockResolvedValueOnce({ data: [message('obsolete')], nextCursor: null })
      .mockResolvedValueOnce(page([file]))
    const view = setup(request)
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(1)
    await view.lookup('missing')
    await view.lookup('missing')
    expect(request).toHaveBeenLastCalledWith('thread/items/list', {
      threadId: 'a', turnId: 'missing', limit: 32, cursor: 'next', sortDirection: 'asc',
      deferOutput: { commandExecution: true, mcpToolCall: true }
    })
    expect(view.rows.value.map(row => row.text)).toEqual(['steer'])
    await Promise.all([view.lookup('missing'), view.refresh()])
    expect(view.rows.value.map(row => row.text)).toEqual(['src/a.ts'])
    expect(view.unavailable.value.size).toBe(0)
  })

  it('falls back only to loaded messages on unsupported stores', async () => {
    const request = vi.fn().mockRejectedValue(new Error('Method not found'))
    const view = effectScope().run(() => useThreadResources({ request }, ref({ threadId: 'a' }), () => [{
      role: 'user', id: 'u', parts: [{ type: 'attachment', attachment: {
        kind: 'image', name: 'photo', mediaType: 'image/png', localPath: 'photo.png'
      } }]
    }]))!
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(1)
    expect(view.error.value).toContain('unavailable')
    expect(view.rows.value[0]).toMatchObject({ path: 'photo.png', turnId: null })
  })

  it('never makes unsafe URLs, paths or opaque IDs interactive', () => {
    for (const value of ['javascript:alert(0)', 'data:text/html,test', 'file:///a', '//example.test', '../secret']) {
      expect(metadataResources(result(value)).at(-1)).toMatchObject({ unavailable: 'Link unavailable' })
      expect(metadataResources(entry({ type: 'attachment', path: value }))[0]).not.toHaveProperty('path')
    }
    const image = metadataResources(entry({
      type: 'steer', input: { type: 'image', fileId: 'opaque' }, contentIndex: 0
    }))[0]
    expect(image).toMatchObject({ label: 'Steer', unavailable: 'Preview unavailable' })
    expect(JSON.stringify(image)).not.toContain('opaque')
  })
})
