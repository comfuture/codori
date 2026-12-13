// @vitest-environment jsdom
/* eslint-disable vue/one-component-per-file */
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ModelProviderSettings from '../app/components/ModelProviderSettings.client.vue'
import RuntimeBackendSettings from '../app/components/RuntimeBackendSettings.client.vue'

const request = vi.hoisted(() => vi.fn())
vi.mock('../app/composables/useRpc', () => ({
  listRpcWorkspaceClients: () => [{
    workspace: { kind: 'project', id: 'demo' },
    client: { request, isConnected: () => true }
  }]
}))

const fetchMock = vi.hoisted(() => vi.fn())

vi.mock('ofetch', () => ({
  $fetch: fetchMock
}))

const ButtonStub = defineComponent({
  inheritAttrs: false,
  props: {
    label: {
      type: String,
      default: ''
    }
  },
  template: '<button v-bind="$attrs">{{ label }}<slot /></button>'
})

const BadgeStub = defineComponent({
  template: '<span><slot /></span>'
})

const mountStatus = () => mount(RuntimeBackendSettings, {
  global: {
    stubs: {
      UButton: ButtonStub,
      UBadge: BadgeStub
    }
  }
})

beforeEach(() => {
  vi.useFakeTimers()
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible'
  })
})

afterEach(() => {
  request.mockReset()
  fetchMock.mockReset()
  vi.useRealTimers()
})

describe('RuntimeBackendSettings', () => {
  it('shows a ready first-party daemon without exposing its socket path', async () => {
    fetchMock.mockResolvedValue({
      backend: {
        backend: 'codex-daemon',
        transport: 'unix-socket',
        state: 'ready',
        version: '0.145.0',
        fallbackReason: null,
        codexExecutable: {
          path: '/usr/local/bin/codex',
          source: 'path',
          fallbackReason: null
        }
      }
    })

    const wrapper = mountStatus()
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/runtime\/backend$/)
    )
    expect(wrapper.text()).toContain('Codex daemon · Unix socket')
    expect(wrapper.text()).toContain('Ready')
    expect(wrapper.text()).toContain('First-party Codex')
    expect(wrapper.text()).toContain('Unix socket')
    expect(wrapper.text()).toContain('0.145.0')
    expect(wrapper.text()).toContain('/usr/local/bin/codex')
    expect(wrapper.text()).toContain('Discovered on PATH')
    expect(wrapper.text()).not.toContain('app-server-control.sock')

    wrapper.unmount()
  })

  it('explains a managed fallback and remains read-only', async () => {
    fetchMock.mockResolvedValue({
      backend: {
        backend: 'codori-managed',
        transport: 'tcp-websocket',
        state: 'fallback',
        version: null,
        fallbackReason: 'incompatible-realtime',
        codexExecutable: {
          path: '/srv/codori/node_modules/@openai/codex/bin/codex.js',
          source: 'bundle',
          fallbackReason: 'path-validation-failed'
        }
      }
    })

    const wrapper = mountStatus()
    await flushPromises()

    expect(wrapper.text()).toContain('Codori fallback · Local WebSocket')
    expect(wrapper.text()).toContain('Fallback')
    expect(wrapper.text()).toContain(
      'The daemon lacks the configured realtime voice capability.'
    )
    expect(wrapper.text()).toContain('Bundled dependency')
    expect(wrapper.text()).toContain('failed validation')
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.find('select').exists()).toBe(false)

    wrapper.unmount()
  })

  it('refreshes only while visible and cleans up timers and focus listeners', async () => {
    fetchMock.mockResolvedValue({
      backend: {
        backend: null,
        transport: null,
        state: 'idle',
        version: null,
        fallbackReason: null,
        codexExecutable: null
      }
    })

    const wrapper = mountStatus()
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(15_000)
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(2)

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden'
    })
    await vi.advanceTimersByTimeAsync(15_000)
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(2)

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible'
    })
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(3)

    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(15_000)
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('keeps the last safe status when a later refresh fails', async () => {
    fetchMock
      .mockResolvedValueOnce({
        backend: {
          backend: 'codex-daemon',
          transport: 'unix-socket',
          state: 'ready',
          version: '0.145.0',
          fallbackReason: null,
          codexExecutable: {
            path: '/opt/codex/bin/codex',
            source: 'override',
            fallbackReason: null
          }
        }
      })
      .mockRejectedValueOnce(new Error('offline'))

    const wrapper = mountStatus()
    await flushPromises()
    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('First-party Codex')
    expect(wrapper.text()).toContain('Backend status is temporarily unavailable.')
    wrapper.unmount()
  })
})

const providerList = (defaultProviderId = 'a', canChangeDefault = true) => ({
  defaultProviderId,
  canChangeDefault,
  data: [
    { id: 'a', name: 'Alpha', canEdit: true, settings: { token: 'private-token' } },
    { id: 'b', name: 'Beta', canEdit: false, baseUrl: 'https://private-host' }
  ]
})

const mountProviders = async () => {
  const wrapper = mount(ModelProviderSettings, {
    global: {
      stubs: {
        UButton: ButtonStub,
        UBadge: BadgeStub,
        UModal: defineComponent({
          props: { open: Boolean, description: { type: String, default: '' } },
          template: '<div v-if="open" role="dialog">{{ description }}<slot name="footer" /></div>'
        })
      }
    }
  })
  await flushPromises()
  return wrapper
}

const changeDefault = async (wrapper: Awaited<ReturnType<typeof mountProviders>>) => {
  await wrapper.get('[aria-label="Set Beta as default"]').trigger('click')
  expect(wrapper.get('[role="dialog"]').text()).toContain('all projects and chats')
  expect(request).toHaveBeenCalledTimes(1)
  await wrapper.get('[role="dialog"] button:last-child').trigger('click')
  await flushPromises()
}

describe('model provider settings', () => {
  it('keeps managed defaults read-only and exposes only names', async () => {
    request.mockResolvedValue(providerList('a', false))
    const wrapper = await mountProviders()
    expect(wrapper.text()).toContain('Alpha Default')
    expect(wrapper.text()).toContain('Beta')
    expect(wrapper.text()).toContain('host manages')
    expect(wrapper.html()).not.toContain('private-')
    expect(wrapper.find('li button').exists()).toBe(false)
    expect(request.mock.calls).toEqual([['modelProvider/list', {}]])
    wrapper.unmount()
  })

  it('confirms a host-wide change independently of canEdit and waits for readback', async () => {
    let finish!: (value: ReturnType<typeof providerList>) => void
    request.mockResolvedValueOnce(providerList())
      .mockResolvedValueOnce({ status: 'ok', filePath: 'private-config' })
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const wrapper = await mountProviders()
    await wrapper.get('li button').trigger('click')
    await wrapper.get('[role="dialog"] button:first-child').trigger('click')
    expect(request).toHaveBeenCalledOnce()
    await changeDefault(wrapper)
    expect(request.mock.calls).toEqual([
      ['modelProvider/list', {}],
      ['modelProvider/default/set', { providerId: 'b' }],
      ['modelProvider/list', {}]
    ])
    expect(wrapper.text()).not.toContain('is now the default')
    finish(providerList('b'))
    await flushPromises()
    expect(wrapper.text()).toContain('Beta Default')
    expect(wrapper.text()).toContain('Beta is now the default')
    expect(wrapper.html()).not.toContain('private-')
    wrapper.unmount()
  })

  it.each(['okOverridden', 'ok'])('reports the effective default when %s did not take effect', async (status) => {
    request.mockResolvedValueOnce(providerList())
      .mockResolvedValueOnce({ status, overriddenMetadata: { message: 'private-config' } })
      .mockResolvedValueOnce(providerList('a', false))
    const wrapper = await mountProviders()
    await changeDefault(wrapper)
    expect(wrapper.text()).toContain('effective default is Alpha')
    expect(wrapper.html()).not.toContain('private-')
    expect(wrapper.find('li button').exists()).toBe(false)
    wrapper.unmount()
  })

  it.each([
    [{ data: { type: 'modelProviderNotConfigured' } }, 'unavailable'],
    [{ data: { type: 'modelProviderPolicyConflict' } }, 'Host policy'],
    [new Error('Please restart Codex: private-config'), 'Restart Codex'],
    [new Error('private-config'), 'Could not change']
  ])('sanitizes rejected writes without retrying (%s)', async (error, label) => {
    request.mockResolvedValueOnce(providerList()).mockRejectedValueOnce(error)
    const wrapper = await mountProviders()
    await changeDefault(wrapper)
    expect(wrapper.get('[role="alert"]').text()).toContain(label)
    expect(wrapper.text()).toContain('Alpha Default')
    expect(wrapper.html()).not.toContain('private-')
    expect(request).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('does not report success or a stale default after failed verification', async () => {
    request.mockResolvedValueOnce(providerList()).mockResolvedValueOnce({ status: 'ok' })
      .mockRejectedValueOnce(new Error('private-config'))
    const wrapper = await mountProviders()
    await changeDefault(wrapper)
    expect(wrapper.text()).toContain('could not be verified')
    expect(wrapper.html()).not.toContain('private-')
    expect(wrapper.find('li').exists()).toBe(false)
    wrapper.unmount()
  })

  it('does not retry or write on unsupported hosts', async () => {
    request.mockRejectedValue({ code: -32601, message: 'private-config' })
    const wrapper = await mountProviders()
    expect(wrapper.text()).toContain('does not support')
    expect(wrapper.html()).not.toContain('private-')
    expect(request).toHaveBeenCalledOnce()
    wrapper.unmount()
  })
})
