/* eslint-disable vue/one-component-per-file */
// @vitest-environment jsdom

import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ThreadResources from '../app/components/ThreadResources.vue'
import LocalFileViewerModal from '../app/components/LocalFileViewerModal.vue'
import { useLocalFileViewer } from '../app/composables/useLocalFileViewer'

const rpcRequestMock = vi.fn()

vi.mock('../app/composables/useRpc', () => ({
  useRpc: () => ({
    getWorkspaceClient: () => ({ request: rpcRequestMock })
  })
}))

vi.mock('@comark/plugin-shiki', () => ({
  default: () => ({ name: 'highlight' })
}))

vi.mock('@comark/vue', () => ({
  Markdown: defineComponent({
    name: 'MockMarkdown',
    props: {
      value: {
        type: String,
        required: true
      }
    },
    setup(props) {
      return () => {
        const lines = props.value
          .split('\n')
          .slice(1, -1)
        return h('pre', { class: 'shiki' }, [
          h('code', lines.map(line => h('span', { class: 'line' }, line)))
        ])
      }
    }
  })
}))

const ModalStub = defineComponent({
  name: 'ModalStub',
  props: {
    open: {
      type: Boolean,
      default: false
    }
  },
  setup(props, { slots }) {
    return () => props.open
      ? h('div', { class: 'modal-stub' }, slots.body?.())
      : null
  }
})

const ButtonStub = defineComponent({
  name: 'ButtonStub',
  props: {
    ariaLabel: {
      type: String,
      default: ''
    }
  },
  emits: ['click'],
  setup(props, { emit }) {
    return () => h('button', {
      'aria-label': props.ariaLabel,
      onClick: (event: MouseEvent) => emit('click', event)
    })
  }
})

const AlertStub = defineComponent({
  name: 'AlertStub',
  props: {
    title: {
      type: String,
      default: ''
    }
  },
  setup(props) {
    return () => h('div', { class: 'alert-stub' }, props.title)
  }
})

const openViewer = (input: { path: string, line?: number | null }) => {
  const { openViewer: openLocalFileViewer } = useLocalFileViewer()
  openLocalFileViewer({
    workspace: { kind: 'project', id: 'demo' },
    path: input.path,
    line: input.line ?? null
  })
}

const mountModal = () =>
  mount(LocalFileViewerModal, {
    global: {
      stubs: {
        UModal: ModalStub,
        UButton: ButtonStub,
        UAlert: AlertStub
      }
    }
  })

describe('LocalFileViewerModal', () => {
  beforeEach(() => {
    rpcRequestMock.mockReset()
    const { state } = useLocalFileViewer()
    state.value = {
      open: false,
      workspace: null,
      projectId: null,
      path: null,
      line: null,
      column: null
    }
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      setTimeout(() => callback(0), 0)
      return 1
    })
    Element.prototype.scrollIntoView = vi.fn()
  })

  it('opens only selected resource paths via workspace RPC and keeps the turn usable on missing files', async () => {
    const request = vi.fn().mockResolvedValue({
      data: [{
        turnId: 'turn', sourceItemId: null, firstSeenOrdinal: 1, record: { type: 'attachment', path: 'missing.png' }
      }], nextCursor: null, unavailableTurnIds: []
    })
    const revealSource = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const wrapper = mount(ThreadResources, {
      props: { threadId: 'thread', workspace: { kind: 'chat', id: 'demo' }, messages: [], client: { request }, revealSource },
      global: { stubs: {
        UButton: { props: ['label'], template: '<button>{{ label }}</button>' },
        UIcon: true, UAlert: AlertStub
      } }
    })
    await flushPromises()
    expect(rpcRequestMock).not.toHaveBeenCalled()
    rpcRequestMock.mockRejectedValue(new Error('Local file not found.'))
    const click = (label: string) => wrapper.findAll('button').find(button => button.text() === label)!.trigger('click')
    await click('missing.png')
    await flushPromises()
    expect(rpcRequestMock).toHaveBeenCalledWith('codori/localFile/read', { path: 'missing.png' })
    expect(wrapper.get('.alert-stub').text()).toBe('Local file not found.')
    await click('Back')
    await click('Go to source')
    expect(revealSource).toHaveBeenCalledWith({ turnId: 'turn', itemId: null })
    expect(wrapper.text()).toContain('Source unavailable.')
    await click('Go to source')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('keeps text previews in the highlighted source viewer with target-line metadata', async () => {
    openViewer({
      path: '/Users/demo/Project/codori/src/viewer.ts',
      line: 2
    })
    rpcRequestMock.mockResolvedValue({
      file: {
        kind: 'text',
        path: '/Users/demo/Project/codori/src/viewer.ts',
        relativePath: 'src/viewer.ts',
        name: 'viewer.ts',
        size: 35,
        updatedAt: Date.UTC(2026, 4, 9, 6, 0),
        text: 'const first = 1\nconst second = 2\n'
      }
    })

    const wrapper = mountModal()
    await flushPromises()
    await nextTick()
    await flushPromises()
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(rpcRequestMock).toHaveBeenCalledWith('codori/localFile/read', {
      path: '/Users/demo/Project/codori/src/viewer.ts'
    })
    expect(wrapper.find('.local-file-viewer-code').exists()).toBe(true)
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toContain('src/viewer.ts')
    expect(wrapper.text()).toContain('3 lines')
    expect(wrapper.text()).toContain('TypeScript')
    expect(wrapper.text()).toContain('Line 2')
    expect(wrapper.get('[data-file-line="2"]').classes()).toContain('is-target-line')
  })

  it('renders image previews without the markdown source viewer metadata', async () => {
    openViewer({
      path: '/Users/demo/Project/codori/assets/pixel.png'
    })
    rpcRequestMock.mockResolvedValue({
      file: {
        kind: 'image',
        path: '/Users/demo/Project/codori/assets/pixel.png',
        relativePath: 'assets/pixel.png',
        name: 'pixel.png',
        size: 68,
        updatedAt: Date.UTC(2026, 4, 9, 6, 0),
        mediaType: 'image/png',
        base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ'
      }
    })

    const wrapper = mountModal()
    await flushPromises()
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 0))

    const image = wrapper.get('img')
    expect(wrapper.find('.local-file-viewer-image').exists()).toBe(true)
    expect(wrapper.find('.local-file-viewer-code').exists()).toBe(false)
    expect(image.attributes('src')).toBe('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ')
    expect(image.attributes('alt')).toBe('pixel.png')
    expect(wrapper.text()).toContain('assets/pixel.png')
    expect(wrapper.text()).toContain('image/png')
    expect(wrapper.text()).not.toContain('lines')
    expect(wrapper.text()).not.toContain('Line')
  })
})
