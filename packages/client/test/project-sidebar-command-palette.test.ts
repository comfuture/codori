/* eslint-disable vue/one-component-per-file */
// @vitest-environment jsdom

import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveSearchHit } from '../app/composables/useThreadSearch'
import type { ThreadSearchResult } from '../shared/generated/codex-app-server/v2'
import ProjectSidebar from '../app/components/ProjectSidebar.vue'
import {
  resolveProjectThreadSummaryKey,
  useThreadSummaries
} from '../app/composables/useThreadSummaries'
import type { ChatSessionRecord, ProjectInventory, ProjectRecord } from '../shared/codori'
import type { ThreadListResponse } from '../shared/generated/codex-app-server/v2/ThreadListResponse'
import type { CodexRpcNotification } from '../shared/codex-rpc'

const INLINE_THREAD_SOURCE_KINDS = [
  'cli',
  'vscode',
  'exec',
  'appServer',
  'subAgent',
  'subAgentReview',
  'subAgentCompact',
  'subAgentThreadSpawn',
  'subAgentOther',
  'unknown'
]

const mockRoute = reactive({
  params: {} as Record<string, unknown>
})
const mockRouterPush = vi.fn()
const mockRefreshProjects = vi.fn()
const mockRefreshChats = vi.fn()
const mockStartProject = vi.fn()
const mockGetClient = vi.fn()
const mockRpcRequest = vi.fn()
const mockRpcSubscribe = vi.fn()
const mockRpcConnectionSubscribe = vi.fn()
const mockRpcSubscribers = new Set<(notification: CodexRpcNotification) => void>()
const mockProjects = ref<ProjectRecord[]>([])
const mockChats = ref<ChatSessionRecord[]>([])
const mockProjectsLoaded = ref(true)
const mockProjectsLoading = ref(false)
const mockProjectInventory = ref<ProjectInventory | null>(null)
const mockProjectDiscoveryStatus = ref<'idle' | 'loading' | 'retrying' | 'ready' | 'error'>('ready')
const mockProjectDiscoveryAttempt = ref(1)
const mockProjectDiscoveryMaxAttempts = ref(5)
const mockProjectDiscoveryError = ref<string | null>(null)
const mockCancelProjectDiscovery = vi.fn()

vi.mock('../app/composables/useCodoriRoute', () => ({
  useCodoriRoute: () => mockRoute
}))

vi.mock('../app/composables/useCodoriRouter', () => ({
  useCodoriRouter: () => ({
    push: mockRouterPush
  })
}))

vi.mock('../app/composables/useProjects', () => ({
  useProjects: () => ({
    projects: mockProjects,
    inventory: mockProjectInventory,
    loaded: mockProjectsLoaded,
    loading: mockProjectsLoading,
    discoveryStatus: mockProjectDiscoveryStatus,
    discoveryAttempt: mockProjectDiscoveryAttempt,
    discoveryMaxAttempts: mockProjectDiscoveryMaxAttempts,
    error: mockProjectDiscoveryError,
    refreshProjects: mockRefreshProjects,
    cancelProjectDiscovery: mockCancelProjectDiscovery,
    startProject: mockStartProject,
    getProject: (projectId: string | null) =>
      mockProjects.value.find(project => project.projectId === projectId) ?? null
  })
}))

vi.mock('../app/composables/useRpc', () => ({
  useRpc: () => ({
    getClient: mockGetClient
  })
}))

vi.mock('../app/composables/useChats', () => ({
  useChats: () => ({
    chats: mockChats,
    loaded: ref(true),
    loading: ref(false),
    createPending: ref(false),
    deletePendingId: ref(null),
    refreshChats: mockRefreshChats,
    deleteChat: vi.fn()
  })
}))

const ButtonStub = defineComponent({
  name: 'ButtonStub',
  props: {
    label: {
      type: String,
      default: ''
    },
    ariaLabel: {
      type: String,
      default: ''
    }
  },
  emits: ['click'],
  setup(props, { attrs, emit, slots }) {
    const ariaLabel = () =>
      String(attrs['aria-label'] ?? (props.ariaLabel || props.label) ?? '')

    return () => h('button', {
      type: 'button',
      'aria-label': ariaLabel(),
      'data-icon': String(attrs.icon ?? ''),
      'data-color': String(attrs.color ?? ''),
      'data-variant': String(attrs.variant ?? ''),
      onClick: (event: MouseEvent) => emit('click', event)
    }, [
      slots.default?.() ?? props.label,
      slots.trailing?.()
    ])
  }
})

const TooltipStub = defineComponent({
  name: 'TooltipStub',
  setup(_, { slots }) {
    return () => h('div', { class: 'tooltip-stub' }, slots.default?.())
  }
})

const KbdStub = defineComponent({
  name: 'KbdStub',
  props: {
    value: {
      type: String,
      default: ''
    }
  },
  setup(props) {
    return () => h('kbd', { class: 'kbd-stub' }, props.value)
  }
})

const NavigationMenuStub = defineComponent({
  name: 'NavigationMenuStub',
  props: {
    items: {
      type: Array,
      default: () => []
    },
    modelValue: {
      type: [Array, String],
      default: undefined
    }
  },
  setup(props, { slots }) {
    const flattenNavigationItems = (
      items: unknown[],
      depth = 0
    ): Array<{ item: Record<string, unknown>, depth: number }> =>
      items
        .flatMap((entry) => {
          const groupItems = Array.isArray(entry) ? entry : [entry]
          return groupItems.flatMap((item) => {
            if (!item || typeof item !== 'object') {
              return []
            }
            const navigationItem = item as Record<string, unknown>
            const children = Array.isArray(navigationItem.children)
              ? flattenNavigationItems(navigationItem.children, depth + 1)
              : []
            return [{
              item: navigationItem,
              depth
            }, ...children]
          })
        })

    return () => h('nav', {
      class: 'navigation-menu-stub',
      'data-model-value': JSON.stringify(props.modelValue)
    }, flattenNavigationItems(props.items as unknown[]).map(({ item, depth }) => {
      const itemUi = item.ui && typeof item.ui === 'object'
        ? item.ui as Record<string, unknown>
        : null
      const children = [
        h('span', {
          class: ['navigation-menu-icon', itemUi?.linkLeadingIcon],
          'data-icon': String(item.icon ?? '')
        }, String(item.icon ?? '')),
        slots['item-label']?.({ item }) ?? h('span', String(item.label ?? '')),
        slots['item-trailing']?.({ item })
      ]
      const baseAttrs = {
        class: [
          'navigation-menu-item',
          item.itemKind ? `navigation-menu-item-${String(item.itemKind)}` : '',
          item.class
        ],
        'data-kind': String(item.itemKind ?? ''),
        'data-label': String(item.label ?? ''),
        'data-to': String(item.to ?? ''),
        'data-value': String(item.value ?? ''),
        'data-depth': String(depth),
        'data-active': item.active ? 'true' : 'false',
        onClick: (event: MouseEvent) => {
          const onClick = item.onClick
          if (typeof onClick === 'function') {
            onClick(event)
          }
          const onSelect = item.onSelect
          if (typeof onSelect === 'function') {
            event.preventDefault()
            onSelect(event)
          }
        }
      }

      return item.to
        ? h('a', {
            ...baseAttrs,
            href: String(item.to)
          }, children)
        : h('button', {
            ...baseAttrs,
            type: 'button',
            disabled: Boolean(item.disabled)
          }, children)
    }))
  }
})

const makeProject = (input: Partial<ProjectRecord> & Pick<ProjectRecord, 'projectId' | 'projectPath'>): ProjectRecord => ({
  status: 'running',
  pid: 101,
  port: 46000,
  startedAt: 1,
  lastActivityAt: 1,
  activeSessionCount: 0,
  idleTimeoutMs: null,
  idleDeadlineAt: null,
  error: null,
  ...input
})

const makeThread = (index: number) => ({
  id: `thread-${index}`,
  projectId: 'codori',
  name: `Thread ${index}`,
  preview: null,
  updatedAt: 1_000 - index,
  status: { type: 'idle' as const }
})

const makeThreadReadResponse = (input: {
  id: string
  cwd?: string
  projectId?: string | null
  status?: unknown
  updatedAt?: number
  name?: string | null
}) => ({
  thread: {
    id: input.id,
    projectId: input.projectId ?? 'codori',
    cwd: input.cwd ?? '/repo/codori',
    name: input.name ?? input.id,
    preview: '',
    updatedAt: input.updatedAt ?? 2_000,
    status: input.status ?? { type: 'idle' },
    turns: []
  }
})

const emitRpcNotification = (notification: CodexRpcNotification) => {
  for (const subscriber of mockRpcSubscribers) {
    subscriber(notification)
  }
}

const makeChat = (input: Partial<ChatSessionRecord> & Pick<ChatSessionRecord, 'chatId'>): ChatSessionRecord => {
  const { chatId, ...rest } = input
  return {
    chatId,
    chatPath: `/chats/${chatId}`,
    threadId: null,
    title: null,
    createdAt: 1,
    updatedAt: null,
    status: 'running',
    pid: 101,
    port: 46000,
    startedAt: 1,
    lastActivityAt: 1,
    activeSessionCount: 0,
    idleTimeoutMs: null,
    idleDeadlineAt: null,
    error: null,
    ...rest
  }
}

const makeThreadListResponse = (
  count: number,
  nextCursor: string | null = null,
  startIndex = 1
) => ({
  data: Array.from({ length: count }, (_, index) => makeThread(startIndex + index)),
  nextCursor,
  backwardsCursor: null
}) as unknown as ThreadListResponse

const waitForSidebar = async () => {
  await flushPromises()
  await nextTick()
}

const createDeferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return {
    promise,
    resolve
  }
}

const resetThreadSummaries = () => {
  for (const projectId of ['codori', 'other']) {
    const summaries = useThreadSummaries(resolveProjectThreadSummaryKey(projectId))
    summaries.setThreads([])
    summaries.setLoading(false)
    summaries.setError(null)
  }
}

const mountedWrappers: Array<{ unmount: () => void }> = []

const resetRpcClientMocks = () => {
  mockRpcSubscribers.clear()
  mockRpcSubscribe.mockReset()
  mockRpcSubscribe.mockImplementation((subscriber: (notification: CodexRpcNotification) => void) => {
    mockRpcSubscribers.add(subscriber)
    return () => {
      mockRpcSubscribers.delete(subscriber)
    }
  })
  mockRpcConnectionSubscribe.mockReset()
  mockRpcConnectionSubscribe.mockImplementation((subscriber: (state: string) => void) => {
    subscriber('idle')
    return vi.fn()
  })
  mockGetClient.mockReturnValue({
    request: mockRpcRequest,
    subscribe: mockRpcSubscribe,
    subscribeConnectionState: mockRpcConnectionSubscribe
  })
}

const mountSidebar = (props: Record<string, unknown> = {}) => {
  const wrapper = mount(ProjectSidebar, {
    props,
    global: {
      stubs: {
        UModal: defineComponent({
          props: { title: { type: String, required: true }, description: { type: String, required: true } },
          setup: (props, { slots }) => () => h('div', [props.title, props.description, slots.body?.()])
        }),
        UFormField: { template: '<div><slot /></div>' },
        UInput: {
          props: ['modelValue'],
          template: `<input :value="modelValue" @input="$emit('update:modelValue', $event.target.value)">`
        },
        UIcon: true,
        USeparator: true,
        UTooltip: TooltipStub,
        UButton: ButtonStub,
        UKbd: KbdStub,
        UNavigationMenu: NavigationMenuStub,
        AddProjectModal: defineComponent({
          name: 'AddProjectModalStub',
          setup() {
            return () => null
          }
        }),
        ProjectStatusDot: defineComponent({
          name: 'ProjectStatusDotStub',
          setup() {
            return () => h('span', { class: 'status-dot-stub' })
          }
        })
      }
    }
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) {
    wrapper.unmount()
  }
})

describe('project sidebar command palette trigger', () => {
  let platformSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    mockRoute.params = {}
    resetThreadSummaries()
    mockRouterPush.mockReset()
    mockRefreshProjects.mockReset()
    mockRefreshChats.mockReset()
    mockStartProject.mockReset()
    mockGetClient.mockReset()
    mockRpcRequest.mockReset()
    mockProjects.value = []
    mockChats.value = []
    mockProjectsLoaded.value = true
    mockProjectsLoading.value = false
    mockProjectInventory.value = {
      status: 'empty',
      source: 'app-server-project-registry',
      scope: 'server-local',
      host: { hostname: 'ssh-test' },
      codexAppCatalog: {
        status: 'unsupported',
        upstreamIssue: 'https://github.com/openai/codex/issues/23527'
      },
      registration: { supported: true, method: 'project/create' }
    }
    mockProjectDiscoveryStatus.value = 'ready'
    mockProjectDiscoveryAttempt.value = 1
    mockProjectDiscoveryMaxAttempts.value = 5
    mockProjectDiscoveryError.value = null
    mockCancelProjectDiscovery.mockReset()
    resetRpcClientMocks()
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(0))
    platformSpy = vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel')
  })

  afterEach(() => {
    platformSpy.mockRestore()
  })

  it('keeps expanded search out of the navigation rows', () => {
    const wrapper = mountSidebar({
      collapsed: false
    })

    const actionLabels = wrapper.findAll('button').map(button => button.attributes('aria-label') ?? button.text())
    expect(actionLabels.indexOf('New Chat')).toBeLessThan(actionLabels.indexOf('Add project'))
    expect(actionLabels).not.toContain('Search Codori')
    expect(actionLabels).not.toContain('Refresh projects')

    const addProject = wrapper.get('button[aria-label="Add project"]')
    expect(addProject.attributes('data-icon')).toBe('i-lucide-folder-plus')
    expect(addProject.attributes('data-color')).toBe('primary')
    expect(addProject.attributes('data-variant')).toBe('soft')

  })

  it('renders loading, retrying, and exhausted discovery states accurately', async () => {
    mockProjectsLoaded.value = false
    mockProjectDiscoveryStatus.value = 'loading'
    mockProjectsLoading.value = true
    const wrapper = mountSidebar({ collapsed: false })

    expect(wrapper.text()).toContain('Loading server projects…')

    mockProjectDiscoveryStatus.value = 'retrying'
    mockProjectDiscoveryAttempt.value = 1
    mockProjectDiscoveryError.value = 'The app-server project registry is temporarily unavailable.'
    await nextTick()
    expect(wrapper.text()).toContain('Retrying (2 of 5)')
    expect(wrapper.text()).toContain('temporarily unavailable')

    mockProjectsLoading.value = false
    mockProjectDiscoveryStatus.value = 'error'
    await nextTick()
    expect(wrapper.text()).toContain('Project registry unavailable')

    await wrapper.get('button[aria-label="Retry project discovery"]').trigger('click')
    expect(mockRefreshProjects).toHaveBeenCalled()
  })

  it('distinguishes an empty server registry from unsupported Codex App catalog sync', () => {
    const wrapper = mountSidebar({ collapsed: false })

    expect(wrapper.text()).toContain('No projects are registered on this server.')
    expect(wrapper.text()).toContain('empty app-server project registry on ssh-test')
    expect(wrapper.text()).toContain('Codex App catalog sync is unavailable')
    expect(wrapper.text()).not.toContain('configured root')
    expect(wrapper.get('a').attributes('href')).toBe('https://github.com/openai/codex/issues/23527')
    expect(wrapper.get('button[aria-label="Add a server project"]').attributes('data-icon'))
      .toBe('i-lucide-folder-plus')
  })

  it('renders a compact search trigger when collapsed', async () => {
    const wrapper = mountSidebar({
      collapsed: true
    })

    expect(wrapper.text()).not.toContain('Search')
    expect(wrapper.text()).toContain('⌘')
    expect(wrapper.text()).toContain('K')

    await wrapper.get('button[aria-label="Search Codori"]').trigger('click')

    expect(wrapper.emitted('openCommandPalette')).toHaveLength(1)
  })

  it('emphasizes the active chat row', async () => {
    mockRoute.params = {
      chatId: 'chat-a'
    }
    mockChats.value = [
      makeChat({
        chatId: 'chat-a',
        title: 'Chat A'
      }),
      makeChat({
        chatId: 'chat-b',
        title: 'Chat B'
      })
    ]

    const wrapper = mountSidebar({
      collapsed: false
    })
    await waitForSidebar()

    const chatRoot = wrapper.get('[data-kind="chat-root"]')
    const activeChat = wrapper.get('[data-to="/chats/chat-a"]')
    const inactiveChat = wrapper.get('[data-to="/chats/chat-b"]')
    expect(chatRoot.attributes('data-depth')).toBe('0')
    expect(chatRoot.attributes('data-value')).toBe('chat-root')
    expect(chatRoot.text()).toContain('Projectless Chats')
    expect(chatRoot.text()).toContain('2')
    expect(activeChat.attributes('data-depth')).toBe('1')
    expect(activeChat.attributes('data-active')).toBe('true')
    expect(activeChat.classes()).toContain('before:bg-primary/5')
    expect(activeChat.classes()).not.toContain('ring-1')
    expect(activeChat.classes()).not.toContain('shadow-sm')
    expect(inactiveChat.attributes('data-depth')).toBe('1')
    expect(inactiveChat.attributes('data-active')).toBe('false')
    expect(inactiveChat.classes()).not.toContain('before:bg-primary/5')
    expect(wrapper.get('.navigation-menu-stub').attributes('data-model-value')).toBe('["chat-root"]')
  })

  it('opens the projectless chat group after an in-app route transition', async () => {
    mockChats.value = [makeChat({
      chatId: 'chat-a',
      title: 'Chat A'
    })]

    const wrapper = mountSidebar({
      collapsed: false
    })
    await waitForSidebar()
    expect(wrapper.get('.navigation-menu-stub').attributes('data-model-value')).toBe('[]')

    mockRoute.params = {
      chatId: 'chat-a'
    }
    await waitForSidebar()

    expect(wrapper.get('.navigation-menu-stub').attributes('data-model-value')).toBe('["chat-root"]')
  })
})

describe('project sidebar inline threads', () => {
  let platformSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    mockRoute.params = {
      projectId: 'codori'
    }
    resetThreadSummaries()
    mockRouterPush.mockReset()
    mockRefreshProjects.mockReset()
    mockRefreshChats.mockReset()
    mockStartProject.mockReset()
    mockGetClient.mockReset()
    mockRpcRequest.mockReset()
    mockProjects.value = [
      makeProject({
        projectId: 'codori',
        projectPath: '/repo/codori'
      }),
      makeProject({
        projectId: 'other',
        projectPath: '/repo/other'
      })
    ]
    mockChats.value = []
    mockProjectsLoaded.value = true
    mockProjectsLoading.value = false
    resetRpcClientMocks()
    platformSpy = vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel')
  })

  afterEach(() => {
    platformSpy.mockRestore()
  })

  it('uses the displayed revision and keeps newer receipts when an update resolves late', async () => {
    const update = createDeferred<unknown>()
    mockRpcRequest.mockResolvedValueOnce({
      ...makeThreadListResponse(2),
      readStates: { 'thread-1': { firstUnread: { type: 'threadStart' }, revision: 'a' } }
    }).mockReturnValueOnce(update.promise)

    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()
    expect(wrapper.findAll('[aria-label^="Mark as"]')).toHaveLength(1)
    await wrapper.get('[aria-label="Mark as read"]').trigger('click')
    expect(mockRpcRequest).toHaveBeenCalledWith('thread/readState/update', {
      threadId: 'thread-1', operation: { type: 'read' }, expectedRevision: 'a'
    })
    emitRpcNotification({
      method: 'thread/readState/changed',
      params: { threadId: 'thread-1', readState: { revision: 'c', firstUnread: { type: 'turn', turnId: 'new' } } }
    })
    update.resolve({ readState: { firstUnread: null, revision: 'b' } })
    await waitForSidebar()
    expect(wrapper.find('[aria-label="Mark as read"]').exists()).toBe(true)

    emitRpcNotification({
      method: 'thread/readState/changed',
      params: { threadId: 'thread-1', readState: { revision: 'd', firstUnread: null } }
    })
    await waitForSidebar()
    mockRpcRequest.mockRejectedValueOnce(new Error('Conflict')).mockResolvedValueOnce({
      ...makeThreadReadResponse({ id: 'thread-1' }),
      readState: { revision: 'e', firstUnread: { type: 'threadStart' } }
    })
    await wrapper.get('[aria-label="Mark as unread"]').trigger('click')
    await waitForSidebar()
    expect(mockRpcRequest).toHaveBeenCalledWith('thread/readState/update', {
      threadId: 'thread-1', operation: { type: 'unread' }, expectedRevision: 'd'
    })
    expect(mockRpcRequest.mock.calls.filter(([method]) => method === 'thread/readState/update')).toHaveLength(2)
    expect(wrapper.find('[aria-label="Mark as read"]').exists()).toBe(true)
    expect(wrapper.get('[role="alert"]').text()).toContain('Could not update read status')
  })

  it('refreshes conflicts without retrying, reconciles off-screen marks and re-reads on reconnect', async () => {
    const list = createDeferred<ThreadListResponse>()
    mockRpcRequest.mockReturnValueOnce(list.promise)
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()
    const readState = { revision: 'new', firstUnread: { type: 'threadStart' as const } }
    for (const threadId of ['thread-1', 'other']) {
      emitRpcNotification({ method: 'thread/readState/changed', params: { threadId, readState } })
    }
    list.resolve({ ...makeThreadListResponse(1), readStates: null })
    await waitForSidebar()
    expect(wrapper.findAll('[aria-label="Mark as read"]')).toHaveLength(1)
    mockRpcRequest.mockRejectedValueOnce(Object.assign(new Error('Conflict'), {
      code: -32600, data: { reason: 'readStateConflict' }
    })).mockResolvedValueOnce({
      ...makeThreadReadResponse({ id: 'thread-1' }), readState: { revision: 'next', firstUnread: null }
    })
    await wrapper.get('[aria-label="Mark as read"]').trigger('click')
    await waitForSidebar()
    expect(wrapper.get('[role="alert"]').text()).toContain('Read status changed')
    expect(wrapper.find('[aria-label="Mark as unread"]').exists()).toBe(true)
    mockRpcRequest.mockResolvedValueOnce({ ...makeThreadListResponse(1), readStates: { 'thread-1': readState } })
    const connection = mockRpcConnectionSubscribe.mock.calls.at(-1)![0]
    connection('disconnected')
    connection('connected')
    await waitForSidebar()
    expect(wrapper.find('[aria-label="Mark as read"]').exists()).toBe(true)
    expect(mockRpcRequest.mock.calls.filter(([method]) => method === 'thread/readState/update')).toHaveLength(1)
  })

  describe('server sections', () => {
    const section = { id: 'review', name: 'Review', appearance: { icon: 'book', color: 'blue' } }
    const member = (index: number) => ({ ...makeThread(index), section })
    const catalog = { data: [section], nextCursor: null }
    const labels = (wrapper: ReturnType<typeof mountSidebar>) =>
      wrapper.findAll('[data-kind="thread"]').map(row => row.attributes('data-label'))
    const click = async (wrapper: ReturnType<typeof mountSidebar>, label: string) => {
      await wrapper.get(`button[aria-label="${label}"]`).trigger('click')
      await waitForSidebar()
    }

    it('pages server sections and project members independently, retaining live row state through reorder and reconnect', async () => {
      let order = [4, 3, 2, 1, 5, 6]
      mockRoute.params.threadId = 'thread-4'
      mockRpcRequest.mockImplementation(async (method, params) => {
        if (method === 'threadSection/list') return params.cursor
          ? catalog
          : { data: [{ ...section, id: 'other', name: 'Other' }], nextCursor: 'sections-2' }
        if (params.sectionId === undefined) return makeThreadListResponse(1)
        return {
          data: params.cursor
            ? [member(order[4]!), member(order[5]!), { ...member(99), projectId: 'other' }]
            : order.slice(0, 5).map(member),
          nextCursor: params.cursor ? null : 'members-2',
          readStates: { 'thread-4': { firstUnread: { type: 'threadStart' }, revision: 'one' } }
        }
      })
      const wrapper = mountSidebar()
      await waitForSidebar()
      await click(wrapper, 'Sections')
      expect(mockRpcRequest.mock.calls.filter(([method]) => method === 'threadSection/list')).toEqual([
        ['threadSection/list', { limit: 50 }],
        ['threadSection/list', { cursor: 'sections-2', limit: 50 }]
      ])
      await click(wrapper, 'Review')
      expect(labels(wrapper)).toEqual(order.slice(0, 5).map(index => member(index).name))
      await wrapper.get('[data-kind="more"]').trigger('click')
      await waitForSidebar()
      expect(mockRpcRequest).toHaveBeenLastCalledWith('thread/list', {
        sectionId: 'review', projectId: 'codori', cursor: 'members-2', limit: 5,
        sourceKinds: INLINE_THREAD_SOURCE_KINDS, sortKey: 'section_position', sortDirection: 'asc'
      })
      expect(labels(wrapper)).toEqual(order.map(index => member(index).name))
      expect(wrapper.find('[data-kind="more"]').exists()).toBe(false)
      // The desktop sidebar can refresh Recent while the mobile drawer is open.
      useThreadSummaries(resolveProjectThreadSummaryKey('codori')).setThreads([])
      emitRpcNotification({
        method: 'thread/status/changed',
        params: { threadId: 'thread-4', status: { type: 'active', activeFlags: ['waitingOnApproval'] } }
      })
      await waitForSidebar()
      const active = wrapper.get('[data-kind="thread"][data-active="true"]')
      expect(active.attributes('href')).toBe('/projects/codori/threads/thread-4')
      expect(active.find('[aria-label="Mark as read"]').exists()).toBe(true)
      expect(active.get('[role="status"]').text()).toContain('waiting for approval')
      expect(labels(wrapper)).toEqual(order.map(index => member(index).name))

      const delayed = createDeferred<unknown>()
      mockRpcRequest.mockReturnValueOnce(delayed.promise)
      const event = { method: 'thread/section/changed', params: { threadId: 'thread-6', sectionId: 'review' } } as const
      emitRpcNotification(event)
      order = [6, 4, 3, 2, 1, 5]
      emitRpcNotification(event)
      emitRpcNotification({
        method: 'thread/readState/changed',
        params: { threadId: 'thread-4', readState: { revision: 'two', firstUnread: null } }
      })
      emitRpcNotification({
        method: 'thread/status/changed',
        params: { threadId: 'thread-4', status: { type: 'active', activeFlags: [] } }
      })
      await waitForSidebar()
      delayed.resolve({ data: [member(99)], nextCursor: null })
      await waitForSidebar()
      expect(labels(wrapper)).toEqual(order.map(index => member(index).name))
      expect(wrapper.find('[aria-label="Mark as unread"]').exists()).toBe(true)
      expect(wrapper.find('[role="status"]').exists()).toBe(true)
      const connection = mockRpcConnectionSubscribe.mock.calls[0]![0]
      connection('disconnected')
      order = [1, 2, 3, 4, 5, 6]
      connection('connected')
      await waitForSidebar()
      expect(labels(wrapper)).toEqual(order.map(index => member(index).name))
      await click(wrapper, 'Recent')
      expect(labels(wrapper)).toEqual(['Thread 1'])
      expect(mockRpcRequest.mock.calls.at(-1)?.[1]).not.toHaveProperty('sectionId')
    })

    it('moves before a member, appends, clears membership and filters explicitly unsectioned rows', async () => {
      let assigned = true
      mockRpcRequest.mockImplementation(async (method, params) => {
        if (method === 'threadSection/list') return catalog
        if (method === 'thread/section/move') {
          assigned = params.sectionId !== null
          return {}
        }
        return {
          data: params.sectionId === null
            ? [{ ...makeThread(2), section: null }]
            : [member(1), ...(assigned ? [member(2)] : [])],
          nextCursor: null
        }
      })
      const wrapper = mountSidebar()
      await waitForSidebar()
      await click(wrapper, 'Sections')
      await click(wrapper, 'Review')
      for (const action of ['Move before Thread 1', 'Move to end', 'Remove from section']) {
        await click(wrapper, 'Move Thread 2 to section')
        await click(wrapper, action)
      }
      expect(labels(wrapper)).toEqual(['Thread 1'])
      await click(wrapper, 'Sections')
      await click(wrapper, 'Unsectioned')
      expect(mockRpcRequest).toHaveBeenLastCalledWith('thread/list', expect.objectContaining({
        sectionId: null, projectId: 'codori', sortKey: 'updated_at', sortDirection: 'desc'
      }))
      await click(wrapper, 'Move Thread 2 to section')
      await click(wrapper, 'Review')
      expect(mockRpcRequest.mock.calls.filter(([method]) => method === 'thread/section/move').map(([, params]) => params)).toEqual([
        { threadId: 'thread-2', sectionId: 'review', beforeThreadId: 'thread-1' },
        { threadId: 'thread-2', sectionId: 'review' },
        { threadId: 'thread-2', sectionId: null },
        { threadId: 'thread-2', sectionId: 'review' }
      ])
      expect(mockRouterPush).not.toHaveBeenCalled()
    })

    it('creates and renames by server ID without sending appearance or project settings', async () => {
      mockRpcRequest.mockImplementation(async method =>
        method === 'threadSection/list' ? catalog : makeThreadListResponse(1)
      )
      const wrapper = mountSidebar()
      await waitForSidebar()
      await click(wrapper, 'Sections')
      await click(wrapper, 'New section')
      await wrapper.get('input').setValue('  Ideas  ')
      await wrapper.get('form').trigger('submit')
      await waitForSidebar()
      expect(mockRpcRequest).toHaveBeenCalledWith('threadSection/create', { name: 'Ideas' })
      await click(wrapper, 'Rename Review')
      await wrapper.get('input').setValue('Discuss')
      await wrapper.get('form').trigger('submit')
      await waitForSidebar()
      expect(mockRpcRequest).toHaveBeenCalledWith('threadSection/update', { name: 'Discuss', sectionId: 'review' })
    })

    it('requires server-wide confirmation and refreshes after rejection without touching threads', async () => {
      let exists = true
      mockRpcRequest.mockImplementation(async (method) => {
        if (method === 'threadSection/list') return exists ? catalog : { data: [], nextCursor: null }
        if (method === 'threadSection/delete') throw new Error('Section not empty')
        return { data: [member(1)], nextCursor: null }
      })
      const wrapper = mountSidebar()
      await waitForSidebar()
      await click(wrapper, 'Sections')
      await click(wrapper, 'Review')
      await click(wrapper, 'Sections')
      await click(wrapper, 'Delete Review')
      expect(wrapper.text()).toContain('every project on this server')
      expect(wrapper.text()).toContain('stay in their original projects')
      await click(wrapper, 'Cancel')
      expect(mockRpcRequest).not.toHaveBeenCalledWith('threadSection/delete', expect.anything())
      await click(wrapper, 'Delete Review')
      await click(wrapper, 'Delete section')
      expect(wrapper.get('[role="alert"]').text()).toContain('remaining members across projects')
      const methods = mockRpcRequest.mock.calls.map(([method]) => method)
      expect(methods.slice(-3)).toEqual(['threadSection/delete', 'threadSection/list', 'thread/list'])
      expect(mockRpcRequest).toHaveBeenCalledWith('threadSection/delete', { sectionId: 'review' })
      expect(new Set(methods)).toEqual(new Set(['thread/list', 'threadSection/list', 'threadSection/delete']))
      exists = false
      window.dispatchEvent(new Event('focus'))
      await waitForSidebar()
      expect(wrapper.find('[aria-label="Delete Review"]').exists()).toBe(false)
      expect(wrapper.find('[aria-label="Unsectioned"]').exists()).toBe(true)
      expect(mockRpcRequest.mock.calls.at(-1)?.[1]).not.toHaveProperty('sectionId')
    })

    it('keeps Recent usable on unsupported stores and ignores stale catalogs across project changes', async () => {
      mockRpcRequest.mockResolvedValue(makeThreadListResponse(1))
      const wrapper = mountSidebar()
      await waitForSidebar()
      mockRpcRequest.mockRejectedValueOnce(new Error('Unknown method'))
      await click(wrapper, 'Sections')
      expect(wrapper.get('[role="alert"]').text()).toContain('Sections unavailable')
      await click(wrapper, 'Recent')
      expect(labels(wrapper)).toEqual(['Thread 1'])
      const delayed = createDeferred<unknown>()
      mockRpcRequest.mockReturnValueOnce(delayed.promise)
      await click(wrapper, 'Sections')
      mockRoute.params.projectId = 'other'
      await waitForSidebar()
      delayed.resolve(catalog)
      await waitForSidebar()
      expect(wrapper.text()).not.toContain('Review')
      expect(labels(wrapper)).toEqual([])
    })
  })

  it('renders selected project threads inline without project status dots', async () => {
    mockProjects.value = mockProjects.value.map(project => project.projectId === 'codori'
      ? { ...project, projectName: 'Codori Console' }
      : project
    )
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(2))

    const wrapper = mountSidebar({
      collapsed: false
    })
    await waitForSidebar()

    expect(wrapper.find('.status-dot-stub').exists()).toBe(false)
    expect(wrapper.text()).toContain('Codori Console')
    expect(wrapper.text()).toContain('other')
    expect(wrapper.text()).toContain('Thread 1')
    expect(wrapper.text()).toContain('Thread 2')
    expect(wrapper.text()).not.toContain('/repo/codori')
    expect(wrapper.text()).not.toContain('/repo/other')

    const threadLink = wrapper.get('[data-kind="thread"][data-to="/projects/codori/threads/thread-1"]')
    expect(threadLink.text()).toContain('Thread 1')
    expect(threadLink.attributes('data-depth')).toBe('1')
    expect(wrapper.find('[data-kind="thread"][data-to="/projects/other/threads/thread-1"]').exists()).toBe(false)

    const activeProject = wrapper.get('[data-kind="project"][data-value="project:codori"]')
    const inactiveProject = wrapper.get('[data-kind="project"][data-value="project:other"]')
    expect(activeProject.attributes('data-depth')).toBe('0')
    expect(activeProject.attributes('data-value')).toBe('project:codori')
    expect(activeProject.attributes('data-active')).toBe('true')
    expect(activeProject.get('.navigation-menu-icon').attributes('data-icon'))
      .toBe('i-lucide-folder')
    expect(activeProject.classes()).toContain('before:bg-primary/5')
    expect(activeProject.classes()).not.toContain('ring-1')
    expect(activeProject.classes()).not.toContain('shadow-sm')
    expect(inactiveProject.attributes('data-depth')).toBe('0')
    expect(inactiveProject.attributes('data-active')).toBe('false')
    expect(inactiveProject.classes()).not.toContain('before:bg-primary/5')
    expect(wrapper.get('.navigation-menu-stub').attributes('data-model-value')).toBe('["project:codori"]')
    expect(mockGetClient).toHaveBeenCalledTimes(1)
    expect(mockGetClient).toHaveBeenCalledWith('codori')
    expect(mockRpcRequest).toHaveBeenCalledWith('thread/list', {
      limit: 5,
      sortKey: 'updated_at',
      sortDirection: 'desc',
      sourceKinds: INLINE_THREAD_SOURCE_KINDS,
      projectId: 'codori'
    })
  })

  it('falls back to unassigned threads from the selected project roots', async () => {
    mockProjects.value = mockProjects.value.map(project => project.projectId === 'codori'
      ? { ...project, projectRoots: ['/repo/codori', '/repo/codori-docs'] }
      : project
    )
    mockRpcRequest
      .mockResolvedValueOnce(makeThreadListResponse(0))
      .mockResolvedValueOnce({
        ...makeThreadListResponse(2),
        data: [1, 2].map(index => ({
          ...makeThread(index),
          projectId: null,
          cwd: '/repo/codori'
        }))
      } as unknown as ThreadListResponse)

    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    expect(mockRpcRequest).toHaveBeenNthCalledWith(1, 'thread/list', {
      limit: 5,
      sortKey: 'updated_at',
      sortDirection: 'desc',
      sourceKinds: INLINE_THREAD_SOURCE_KINDS,
      projectId: 'codori'
    })
    expect(mockRpcRequest).toHaveBeenNthCalledWith(2, 'thread/list', {
      limit: 5,
      sortKey: 'updated_at',
      sortDirection: 'desc',
      sourceKinds: INLINE_THREAD_SOURCE_KINDS,
      projectId: null,
      cwd: ['/repo/codori', '/repo/codori-docs']
    })
    expect(wrapper.text()).toContain('Thread 1')
    expect(wrapper.text()).toContain('Thread 2')
  })

  it('restarts with assigned threads after a legacy fallback and project change', async () => {
    mockRpcRequest
      .mockResolvedValueOnce(makeThreadListResponse(0))
      .mockResolvedValueOnce({
        ...makeThreadListResponse(1),
        data: [{
          ...makeThread(1),
          id: 'legacy-thread',
          name: 'Legacy thread',
          projectId: null
        }]
      } as unknown as ThreadListResponse)
      .mockResolvedValueOnce({
        ...makeThreadListResponse(1),
        data: [{
          ...makeThread(2),
          id: 'assigned-other-thread',
          name: 'Assigned other thread',
          projectId: 'other'
        }]
      } as unknown as ThreadListResponse)

    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()
    expect(wrapper.text()).toContain('Legacy thread')

    mockRoute.params = { projectId: 'other' }
    await waitForSidebar()

    expect(mockRpcRequest).toHaveBeenNthCalledWith(3, 'thread/list', {
      limit: 5,
      sortKey: 'updated_at',
      sortDirection: 'desc',
      sourceKinds: INLINE_THREAD_SOURCE_KINDS,
      projectId: 'other'
    })
    expect(wrapper.text()).toContain('Assigned other thread')
    expect(wrapper.text()).not.toContain('Legacy thread')
  })

  it('refreshes the app-server project inventory when another client changes a project', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(0))
    mountSidebar({ collapsed: false })
    await waitForSidebar()

    emitRpcNotification({
      method: 'project/changed',
      params: { projectId: 'other', changeType: 'updated' }
    } as CodexRpcNotification)
    await waitForSidebar()

    expect(mockRefreshProjects).toHaveBeenCalledTimes(1)
  })

  it('removes a visible thread when its app-server project assignment changes', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(1))
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()
    expect(wrapper.find('[data-to="/projects/codori/threads/thread-1"]').exists()).toBe(true)

    emitRpcNotification({
      method: 'thread/project/updated',
      params: { threadId: 'thread-1', projectId: 'other' }
    } as CodexRpcNotification)
    await waitForSidebar()

    expect(wrapper.find('[data-to="/projects/codori/threads/thread-1"]').exists()).toBe(false)
  })

  it('starts a new thread from an explicit project-row chat-plus button', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(1))
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    const projectRow = wrapper.get('[data-kind="project"][data-value="project:other"]')
    const newThreadButton = projectRow.get('button[aria-label="New thread in other"]')
    expect(newThreadButton.attributes('data-icon')).toBe('i-lucide-message-square-plus')
    expect(newThreadButton.attributes('data-variant')).toBe('ghost')
    expect(newThreadButton.attributes('data-color')).toBe('neutral')
    expect(newThreadButton.element.parentElement?.parentElement?.className)
      .toContain('opacity-0')
    expect(newThreadButton.element.parentElement?.parentElement?.className)
      .toContain('group-hover:opacity-100')

    await newThreadButton.trigger('click')
    await waitForSidebar()

    expect(mockRouterPush).toHaveBeenCalledWith('/projects/other')
  })

  it('routes a project-row click to a new thread while keeping inline threads expanded', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(1))
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    const projectRow = wrapper.get('[data-kind="project"][data-value="project:other"]')
    expect(projectRow.attributes('data-to')).toBe('/projects/other')

    await projectRow.trigger('click')
    await waitForSidebar()

    expect(mockRouterPush).not.toHaveBeenCalled()
    expect(wrapper.get('.navigation-menu-stub').attributes('data-model-value'))
      .toBe('["project:codori"]')
    expect(wrapper.findAll('[data-kind="project"] [data-icon="i-lucide-chevron-down"]'))
      .toHaveLength(0)
  })

  it('keeps the active project chat-plus button visible', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(1))
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    const projectRow = wrapper.get('[data-kind="project"][data-value="project:codori"]')
    const newThreadButton = projectRow.get('button[aria-label="New thread in codori"]')
    expect(newThreadButton.element.parentElement?.parentElement?.className)
      .toContain('opacity-100')
    expect(newThreadButton.element.parentElement?.parentElement?.className)
      .not.toContain('opacity-0')
  })

  it('omits the project-row plus button while the sidebar is collapsed', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(1))
    const wrapper = mountSidebar({ collapsed: true })
    await waitForSidebar()

    expect(wrapper.find('button[aria-label="New thread in codori"]').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="New thread in other"]').exists()).toBe(false)
    // Collapsed rows show no children and no plus button, so the row itself must
    // stay the way into a project.
    expect(wrapper.get('[data-kind="project"][data-value="project:other"]').attributes('data-to'))
      .toBe('/projects/other')
  })

  it('appends cursor pages from an icon-free muted Show more row', async () => {
    mockRpcRequest
      .mockResolvedValueOnce(makeThreadListResponse(5, 'next-page'))
      .mockResolvedValueOnce(makeThreadListResponse(3, null, 5))
      .mockResolvedValueOnce(makeThreadListResponse(0))

    const wrapper = mountSidebar({
      collapsed: false
    })
    await waitForSidebar()

    expect(wrapper.text()).toContain('Thread 1')
    expect(wrapper.text()).toContain('Thread 5')
    expect(wrapper.text()).toContain('Show more')
    expect(wrapper.text()).not.toContain('more..')
    expect(wrapper.findAll('[data-kind="thread"]')).toHaveLength(5)

    const showMore = wrapper.get('[data-kind="more"]')
    expect(showMore.attributes('data-label')).toBe('Show more')
    expect(showMore.find('.navigation-menu-icon').text()).toBe('')
    expect(showMore.find('.text-muted').exists()).toBe(true)

    await showMore.trigger('click')
    await waitForSidebar()

    expect(mockRpcRequest).toHaveBeenNthCalledWith(2, 'thread/list', {
      cursor: 'next-page',
      limit: 5,
      sortKey: 'updated_at',
      sortDirection: 'desc',
      sourceKinds: INLINE_THREAD_SOURCE_KINDS,
      projectId: 'codori'
    })
    expect(wrapper.findAll('[data-kind="thread"]')).toHaveLength(7)
    expect(wrapper.text()).toContain('Thread 6')
    expect(wrapper.text()).toContain('Thread 7')

    await wrapper.get('[data-kind="more"]').trigger('click')
    await waitForSidebar()

    expect(mockRpcRequest).toHaveBeenNthCalledWith(3, 'thread/list', {
      limit: 5,
      sortKey: 'updated_at',
      sortDirection: 'desc',
      sourceKinds: INLINE_THREAD_SOURCE_KINDS,
      projectId: null,
      cwd: '/repo/codori'
    })
    expect(wrapper.find('[data-kind="more"]').exists()).toBe(false)
  })

  it('ignores repeated Show more selection while the next page is pending', async () => {
    const nextPage = createDeferred<ThreadListResponse>()
    mockRpcRequest
      .mockResolvedValueOnce(makeThreadListResponse(5, 'next-page'))
      .mockReturnValueOnce(nextPage.promise)

    const wrapper = mountSidebar({
      collapsed: false
    })
    await waitForSidebar()

    const showMore = wrapper.get('[data-kind="more"]')
    await showMore.trigger('click')
    await showMore.trigger('click')

    expect(mockRpcRequest).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('[data-kind="thread"]')).toHaveLength(5)

    nextPage.resolve(makeThreadListResponse(1, null, 6))
    await waitForSidebar()

    expect(wrapper.findAll('[data-kind="thread"]')).toHaveLength(6)
  })

  it('keeps loaded threads and adds context when pagination fails', async () => {
    mockRpcRequest
      .mockResolvedValueOnce(makeThreadListResponse(5, 'next-page'))
      .mockRejectedValueOnce(new Error('Failed to fetch'))

    const wrapper = mountSidebar({
      collapsed: false
    })
    await waitForSidebar()

    await wrapper.get('[data-kind="more"]').trigger('click')
    await waitForSidebar()

    expect(wrapper.findAll('[data-kind="thread"]')).toHaveLength(5)
    expect(wrapper.text()).toContain('Could not load more threads: Failed to fetch')
    expect(wrapper.get('[data-kind="more"]').attributes('disabled')).toBeUndefined()
  })

  it('emphasizes the active inline thread row', async () => {
    mockRoute.params = {
      projectId: 'codori',
      threadId: 'thread-1'
    }
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(2))

    const wrapper = mountSidebar({
      collapsed: false
    })
    await waitForSidebar()

    const activeProject = wrapper.get('[data-kind="project"][data-value="project:codori"]')
    const activeThread = wrapper.get('[data-kind="thread"][data-to="/projects/codori/threads/thread-1"]')
    const inactiveThread = wrapper.get('[data-kind="thread"][data-to="/projects/codori/threads/thread-2"]')
    expect(activeProject.attributes('data-active')).toBe('true')
    expect(activeProject.classes()).toContain('before:bg-primary/5')
    expect(activeProject.classes()).not.toContain('ring-1')
    expect(activeProject.classes()).not.toContain('shadow-sm')
    expect(activeThread.attributes('data-depth')).toBe('1')
    expect(activeThread.attributes('data-active')).toBe('true')
    expect(activeThread.classes()).toContain('before:bg-primary/5')
    expect(activeThread.classes()).not.toContain('ring-1')
    expect(activeThread.classes()).not.toContain('shadow-sm')
    expect(inactiveThread.attributes('data-depth')).toBe('1')
    expect(inactiveThread.attributes('data-active')).toBe('false')
    expect(inactiveThread.classes()).not.toContain('before:bg-primary/5')
  })

  it('opens the next active project group after an in-app route transition', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(2))

    const wrapper = mountSidebar({
      collapsed: false
    })
    await waitForSidebar()
    expect(wrapper.get('.navigation-menu-stub').attributes('data-model-value')).toBe('["project:codori"]')

    mockRoute.params = {
      projectId: 'other',
      threadId: 'thread-2'
    }
    await waitForSidebar()

    expect(wrapper.get('.navigation-menu-stub').attributes('data-model-value')).toBe('["project:other"]')
  })

  it('keeps selected project inline rows synced with shared thread summaries', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(1))

    const wrapper = mountSidebar({
      collapsed: false
    })
    await waitForSidebar()

    expect(wrapper.text()).toContain('Thread 1')

    const summaries = useThreadSummaries(resolveProjectThreadSummaryKey('codori'))
    summaries.syncThreadSummary({
      id: 'thread-new',
      name: 'Fresh thread',
      preview: '',
      updatedAt: 2_000
    })
    summaries.updateThreadSummaryTitle('thread-1', 'Renamed thread', 3_000)
    await nextTick()

    expect(wrapper.text()).toContain('Fresh thread')
    expect(wrapper.text()).toContain('Renamed thread')
    expect(wrapper.text()).not.toContain('Thread 1')
  })

  it('does not render stale inline threads under a newly selected project', async () => {
    mockRpcRequest.mockResolvedValueOnce(makeThreadListResponse(2))

    const wrapper = mountSidebar({
      collapsed: false
    })
    await waitForSidebar()

    expect(wrapper.text()).toContain('Thread 1')

    mockRpcRequest.mockResolvedValueOnce(makeThreadListResponse(0))
    mockRoute.params = {
      projectId: 'other'
    }
    await nextTick()

    expect(wrapper.text()).not.toContain('Thread 1')
    expect(wrapper.text()).toContain('Loading threads...')
  })

  it('waits for an in-flight project refresh before loading selected project threads', async () => {
    mockProjects.value = []
    mockProjectsLoaded.value = false
    mockProjectsLoading.value = true
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(1))

    const wrapper = mountSidebar({
      collapsed: false
    })
    await waitForSidebar()

    expect(mockRefreshProjects).toHaveBeenCalledTimes(1)
    expect(mockGetClient).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('Project "codori" was not found.')

    mockProjects.value = [
      makeProject({
        projectId: 'codori',
        projectPath: '/repo/codori'
      })
    ]
    mockProjectsLoaded.value = true
    mockProjectsLoading.value = false
    await waitForSidebar()

    expect(mockGetClient).toHaveBeenCalledWith('codori')
    expect(mockRpcRequest).toHaveBeenCalledWith('thread/list', {
      limit: 5,
      sortKey: 'updated_at',
      sortDirection: 'desc',
      sourceKinds: INLINE_THREAD_SOURCE_KINDS,
      projectId: 'codori'
    })
    expect(wrapper.text()).toContain('Thread 1')
  })

  it('refreshes projects when mounted collapsed with an active project', async () => {
    mockProjects.value = []
    mockProjectsLoaded.value = false
    mockProjectsLoading.value = false
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(1))

    mountSidebar({
      collapsed: true
    })
    await waitForSidebar()

    expect(mockRefreshProjects).toHaveBeenCalledTimes(1)
    expect(mockGetClient).not.toHaveBeenCalled()
  })

  it('does not continue a stale stopped-project fetch after project selection changes', async () => {
    const startProject = createDeferred<unknown>()
    mockProjects.value = [
      makeProject({
        projectId: 'codori',
        projectPath: '/repo/codori',
        status: 'stopped',
        pid: null,
        port: null
      }),
      makeProject({
        projectId: 'other',
        projectPath: '/repo/other'
      })
    ]
    mockStartProject.mockReturnValue(startProject.promise)
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(0))

    mountSidebar({
      collapsed: false
    })
    await waitForSidebar()

    expect(mockStartProject).toHaveBeenCalledWith('codori')

    mockRoute.params = {
      projectId: 'other'
    }
    await waitForSidebar()

    startProject.resolve({})
    await waitForSidebar()

    expect(mockGetClient).not.toHaveBeenCalledWith('codori')
    expect(mockGetClient).toHaveBeenCalledWith('other')
  })

  it('keeps an active parent and a separate idle fork in the project list', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(0))
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()
    for (const id of ['parent', 'fork']) {
      emitRpcNotification({
        method: 'thread/started',
        params: {
          thread: {
            id, projectId: 'codori', cwd: '/repo/codori', updatedAt: 2000,
            preview: 'Same preview', name: null, forkedFromId: id === 'fork' ? 'parent' : null,
            status: id === 'parent' ? { type: 'active', activeFlags: [] } : { type: 'idle' }
          }
        }
      } as unknown as CodexRpcNotification)
    }
    await waitForSidebar()
    const parent = wrapper.get('[data-to="/projects/codori/threads/parent"]')
    expect(parent.get('[role="status"]').attributes('aria-label')).toBe('Thread running')
    expect(wrapper.get('[data-to="/projects/codori/threads/fork"]').text()).toContain('Same preview')
    expect(mockRouterPush).not.toHaveBeenCalled()
  })

  it('adds a matching thread/started notification and renders its active status without navigating', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(0))
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    emitRpcNotification({
      method: 'thread/started',
      params: {
        thread: {
          id: 'spawned-thread',
          projectId: 'codori',
          cwd: '/repo/codori',
          name: 'Spawned worker',
          preview: '',
          updatedAt: 2_000,
          status: { type: 'active', activeFlags: [] }
        }
      }
    } as unknown as CodexRpcNotification)
    await waitForSidebar()

    const thread = wrapper.get('[data-kind="thread"][data-to="/projects/codori/threads/spawned-thread"]')
    expect(thread.text()).toContain('Spawned worker')
    expect(thread.get('.navigation-menu-icon').attributes('data-icon')).toBe('i-lucide-loader-circle')
    expect(thread.get('.navigation-menu-icon').classes()).toContain('animate-spin')
    expect(thread.get('[role="status"]').attributes('aria-label')).toBe('Thread running')
    expect(mockRouterPush).not.toHaveBeenCalled()
  })

  it('hydrates an unknown status thread once and follows authoritative active-to-idle transitions', async () => {
    mockRpcRequest.mockImplementation((method: string) => {
      if (method === 'thread/read') {
        return Promise.resolve(makeThreadReadResponse({
          id: 'status-thread',
          status: { type: 'idle' }
        }))
      }
      return Promise.resolve(makeThreadListResponse(0))
    })
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    emitRpcNotification({
      method: 'thread/status/changed',
      params: {
        threadId: 'status-thread',
        status: { type: 'active', activeFlags: ['waitingOnUserInput'] }
      }
    } as CodexRpcNotification)
    emitRpcNotification({
      method: 'thread/status/changed',
      params: {
        threadId: 'status-thread',
        status: { type: 'active', activeFlags: ['waitingOnUserInput'] }
      }
    } as CodexRpcNotification)
    await waitForSidebar()

    expect(mockRpcRequest).toHaveBeenCalledWith('thread/read', {
      threadId: 'status-thread',
      includeTurns: false
    })
    expect(mockRpcRequest.mock.calls.filter(([method]) => method === 'thread/read')).toHaveLength(1)
    expect(wrapper.get('[data-to="/projects/codori/threads/status-thread"] [role="status"]')
      .attributes('aria-label')).toBe('Thread running, waiting for input')
    expect(wrapper.get('[data-to="/projects/codori/threads/status-thread"] .navigation-menu-icon')
      .classes()).toContain('animate-spin')

    emitRpcNotification({
      method: 'thread/status/changed',
      params: {
        threadId: 'status-thread',
        status: { type: 'idle' }
      }
    } as CodexRpcNotification)
    await waitForSidebar()

    expect(wrapper.find('[data-to="/projects/codori/threads/status-thread"] [role="status"]').exists()).toBe(false)
    expect(wrapper.get('[data-to="/projects/codori/threads/status-thread"] .navigation-menu-icon')
      .attributes('data-icon')).toBe('')
  })

  it('starts and stops the spinner from correlated turn lifecycle evidence', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(1))
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    const threadSelector = '[data-to="/projects/codori/threads/thread-1"]'
    expect(wrapper.get(`${threadSelector} .navigation-menu-icon`).attributes('data-icon'))
      .toBe('')

    emitRpcNotification({
      method: 'turn/started',
      params: {
        threadId: 'thread-1',
        turn: { id: 'turn-current', status: 'inProgress', items: [], error: null }
      }
    } as unknown as CodexRpcNotification)
    await waitForSidebar()

    expect(wrapper.get(`${threadSelector} .navigation-menu-icon`).attributes('data-icon'))
      .toBe('i-lucide-loader-circle')
    expect(wrapper.get(`${threadSelector} .navigation-menu-icon`).classes()).toContain('animate-spin')
    expect(wrapper.get(`${threadSelector} [role="status"]`).attributes('aria-label'))
      .toBe('Thread running')

    emitRpcNotification({
      method: 'turn/completed',
      params: {
        threadId: 'thread-1',
        turn: { id: 'turn-current', status: 'completed', items: [], error: null }
      }
    } as unknown as CodexRpcNotification)
    await waitForSidebar()

    expect(wrapper.get(`${threadSelector} .navigation-menu-icon`).attributes('data-icon'))
      .toBe('')
    expect(wrapper.get(`${threadSelector} .navigation-menu-icon`).classes()).not.toContain('animate-spin')
    expect(wrapper.find(`${threadSelector} [role="status"]`).exists()).toBe(false)
  })

  it('stops an active snapshot spinner when its terminal turn event arrives', async () => {
    mockRpcRequest.mockResolvedValue({
      ...makeThreadListResponse(1),
      data: [{
        ...makeThread(1),
        status: { type: 'active', activeFlags: [] }
      }]
    } as unknown as ThreadListResponse)
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    const threadSelector = '[data-to="/projects/codori/threads/thread-1"]'
    expect(wrapper.get(`${threadSelector} .navigation-menu-icon`).attributes('data-icon'))
      .toBe('i-lucide-loader-circle')

    emitRpcNotification({
      method: 'turn/completed',
      params: {
        threadId: 'thread-1',
        turn: { id: 'already-running-turn', status: 'completed', items: [], error: null }
      }
    } as unknown as CodexRpcNotification)
    await waitForSidebar()

    expect(wrapper.get(`${threadSelector} .navigation-menu-icon`).attributes('data-icon'))
      .toBe('')
    expect(wrapper.find(`${threadSelector} [role="status"]`).exists()).toBe(false)
  })

  it('keeps live turn evidence over an older delayed idle list response', async () => {
    useThreadSummaries(resolveProjectThreadSummaryKey('codori')).setThreads([{
      id: 'cached-active-thread',
      title: 'Cached active thread',
      updatedAt: 2_000,
      status: { type: 'active', activeFlags: ['waitingOnApproval'] }
    }])
    const initialList = createDeferred<ThreadListResponse>()
    mockRpcRequest.mockReturnValueOnce(initialList.promise)
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    emitRpcNotification({
      method: 'turn/started',
      params: {
        threadId: 'cached-active-thread',
        turn: { id: 'turn-current', status: 'inProgress', items: [], error: null }
      }
    } as unknown as CodexRpcNotification)

    initialList.resolve({
      data: [{
        ...makeThread(1),
        id: 'cached-active-thread',
        name: 'Stale idle thread',
        status: { type: 'idle' }
      }],
      nextCursor: null,
      backwardsCursor: null
    } as unknown as ThreadListResponse)
    await waitForSidebar()

    const thread = wrapper.get('[data-to="/projects/codori/threads/cached-active-thread"]')
    expect(thread.get('.navigation-menu-icon').attributes('data-icon')).toBe('i-lucide-loader-circle')
    expect(thread.get('.navigation-menu-icon').classes()).toContain('animate-spin')
    expect(thread.get('[role="status"]').attributes('aria-label'))
      .toBe('Thread running, waiting for approval')
  })

  it('does not let a stale turn completion stop a newer turn spinner', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(1))
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    for (const turnId of ['turn-old', 'turn-new']) {
      emitRpcNotification({
        method: 'turn/started',
        params: {
          threadId: 'thread-1',
          turn: { id: turnId, status: 'inProgress', items: [], error: null }
        }
      } as unknown as CodexRpcNotification)
    }

    emitRpcNotification({
      method: 'turn/completed',
      params: {
        threadId: 'thread-1',
        turn: { id: 'turn-old', status: 'interrupted', items: [], error: null }
      }
    } as unknown as CodexRpcNotification)
    await waitForSidebar()

    const icon = wrapper.get('[data-to="/projects/codori/threads/thread-1"] .navigation-menu-icon')
    expect(icon.attributes('data-icon')).toBe('i-lucide-loader-circle')
    expect(icon.classes()).toContain('animate-spin')

    emitRpcNotification({
      method: 'turn/completed',
      params: {
        threadId: 'thread-1',
        turn: { id: 'turn-new', status: 'failed', items: [], error: { message: 'failed' } }
      }
    } as unknown as CodexRpcNotification)
    await waitForSidebar()

    expect(wrapper.get('[data-to="/projects/codori/threads/thread-1"] .navigation-menu-icon')
      .attributes('data-icon')).toBe('')
  })

  it('keeps a newer thread/started status when an older list request resolves later', async () => {
    const initialList = createDeferred<ThreadListResponse>()
    mockRpcRequest.mockReturnValueOnce(initialList.promise)
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    emitRpcNotification({
      method: 'thread/started',
      params: {
        thread: {
          id: 'race-thread',
          projectId: 'codori',
          cwd: '/repo/codori',
          name: 'Live worker',
          preview: '',
          updatedAt: 2_000,
          status: { type: 'active', activeFlags: [] }
        }
      }
    } as unknown as CodexRpcNotification)
    await waitForSidebar()

    initialList.resolve({
      data: [{
        ...makeThread(1),
        id: 'race-thread',
        name: 'Stale worker',
        status: { type: 'idle' }
      }],
      nextCursor: null,
      backwardsCursor: null
    } as unknown as ThreadListResponse)
    await waitForSidebar()

    expect(wrapper.get('[data-to="/projects/codori/threads/race-thread"] [role="status"]')
      .attributes('aria-label')).toBe('Thread running')
  })

  it('hydrates a valid thread id even when a future status variant is unknown', async () => {
    mockRpcRequest.mockImplementation((method: string) => {
      if (method === 'thread/read') {
        return Promise.resolve(makeThreadReadResponse({ id: 'future-status-thread' }))
      }
      return Promise.resolve(makeThreadListResponse(0))
    })
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    emitRpcNotification({
      method: 'thread/status/changed',
      params: {
        threadId: 'future-status-thread',
        status: { type: 'futureStatus', busy: true }
      }
    } as unknown as CodexRpcNotification)
    await waitForSidebar()

    expect(wrapper.find('[data-to="/projects/codori/threads/future-status-thread"]').exists()).toBe(true)
  })

  it('uses cross-thread interaction as discovery without inferring that the recipient is running', async () => {
    mockRpcRequest.mockImplementation((method: string) => {
      if (method === 'thread/read') {
        return Promise.resolve(makeThreadReadResponse({ id: 'message-target' }))
      }
      return Promise.resolve(makeThreadListResponse(0))
    })
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    emitRpcNotification({
      method: 'item/completed',
      params: {
        threadId: 'parent-thread',
        turnId: 'parent-turn',
        item: {
          type: 'subAgentActivity',
          id: 'message-activity',
          kind: 'interacted',
          agentThreadId: 'message-target',
          agentPath: '/root/worker'
        },
        completedAtMs: 2_000
      }
    } as unknown as CodexRpcNotification)
    await waitForSidebar()

    expect(wrapper.find('[data-to="/projects/codori/threads/message-target"]').exists()).toBe(true)
    expect(wrapper.find('[data-to="/projects/codori/threads/message-target"] [role="status"]').exists()).toBe(false)
  })

  it('hydrates legacy collaboration targets found only in agent states', async () => {
    mockRpcRequest.mockImplementation((method: string, params?: { threadId?: string }) => {
      if (method === 'thread/read') {
        return Promise.resolve(makeThreadReadResponse({ id: params?.threadId ?? 'missing-thread' }))
      }
      return Promise.resolve(makeThreadListResponse(0))
    })
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    emitRpcNotification({
      method: 'item/completed',
      params: {
        threadId: 'parent-thread',
        turnId: 'parent-turn',
        item: {
          type: 'collabAgentToolCall',
          id: 'legacy-message-activity',
          tool: 'sendInput',
          receiverThreadIds: [],
          agentsStates: {
            'legacy-message-target': { status: 'running', message: null }
          }
        }
      }
    } as unknown as CodexRpcNotification)
    await waitForSidebar()

    expect(mockRpcRequest).toHaveBeenCalledWith('thread/read', {
      threadId: 'legacy-message-target',
      includeTurns: false
    })
    expect(wrapper.find('[data-to="/projects/codori/threads/legacy-message-target"]').exists()).toBe(true)
    expect(wrapper.find('[data-to="/projects/codori/threads/legacy-message-target"] [role="status"]').exists())
      .toBe(false)
  })

  it('filters hydrated threads by project id and releases the notification subscription on unmount', async () => {
    mockRpcRequest.mockImplementation((method: string) => {
      if (method === 'thread/read') {
        return Promise.resolve(makeThreadReadResponse({
          id: 'other-project-thread',
          cwd: '/repo/other',
          projectId: 'other',
          status: { type: 'active', activeFlags: [] }
        }))
      }
      return Promise.resolve(makeThreadListResponse(0))
    })
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    emitRpcNotification({
      method: 'thread/status/changed',
      params: {
        threadId: 'other-project-thread',
        status: { type: 'active', activeFlags: [] }
      }
    } as CodexRpcNotification)
    await waitForSidebar()

    expect(wrapper.find('[data-to="/projects/codori/threads/other-project-thread"]').exists()).toBe(false)
    expect(mockRpcSubscribers.size).toBe(1)

    wrapper.unmount()
    expect(mockRpcSubscribers.size).toBe(0)
  })

  it('removes archived threads and hydrates them again after unarchive', async () => {
    mockRpcRequest.mockImplementation((method: string) => {
      if (method === 'thread/read') {
        return Promise.resolve(makeThreadReadResponse({ id: 'lifecycle-thread' }))
      }
      return Promise.resolve(makeThreadListResponse(0))
    })
    const wrapper = mountSidebar({ collapsed: false })
    await waitForSidebar()

    emitRpcNotification({
      method: 'thread/started',
      params: {
        thread: {
          id: 'lifecycle-thread',
          projectId: 'codori',
          cwd: '/repo/codori',
          name: 'Lifecycle worker',
          preview: '',
          updatedAt: 2_000,
          status: { type: 'idle' }
        }
      }
    } as unknown as CodexRpcNotification)
    await waitForSidebar()
    expect(wrapper.find('[data-to="/projects/codori/threads/lifecycle-thread"]').exists()).toBe(true)

    emitRpcNotification({
      method: 'thread/archived',
      params: { threadId: 'lifecycle-thread' }
    } as CodexRpcNotification)
    await waitForSidebar()
    expect(wrapper.find('[data-to="/projects/codori/threads/lifecycle-thread"]').exists()).toBe(false)

    emitRpcNotification({
      method: 'thread/unarchived',
      params: { threadId: 'lifecycle-thread' }
    } as CodexRpcNotification)
    await waitForSidebar()
    expect(wrapper.find('[data-to="/projects/codori/threads/lifecycle-thread"]').exists()).toBe(true)
  })

  it('keeps collapsed sidebar project-only and does not fetch inline threads', async () => {
    mockRpcRequest.mockResolvedValue(makeThreadListResponse(2))

    const wrapper = mountSidebar({
      collapsed: true
    })
    await waitForSidebar()

    expect(mockGetClient).not.toHaveBeenCalled()
    expect(mockRpcRequest).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('Thread 1')
    expect(wrapper.findAll('[data-kind="thread"]')).toHaveLength(0)
  })
})

describe('command palette workspace identity', () => {
  const projects = [
    makeProject({ projectId: 'a', projectName: 'Docs', projectPath: '/a', projectRoots: ['/common', '/secondary'] }),
    makeProject({ projectId: 'b', projectName: 'Docs', projectPath: '/common' })
  ]
  const row = (projectId: string | null, cwd = '/common') => ({
    thread: { ...makeThread(1), projectId, cwd }, snippet: 'message'
  } as unknown as ThreadSearchResult)

  it('prefers a registered ID, recognizes secondary roots and omits ambiguous or unknown hits', () => {
    expect(resolveSearchHit(row('b'), projects, [])).toMatchObject({
      route: '/projects/b/threads/thread-1', location: 'Docs · /common'
    })
    expect(resolveSearchHit(row(null, '/secondary/'), projects, [])?.route).toBe('/projects/a/threads/thread-1')
    expect(resolveSearchHit(row(null), projects, [])).toBeNull()
    expect(resolveSearchHit(row('foreign', '/a'), projects, [])).toBeNull()
    expect(resolveSearchHit(row(null, '/another'), projects, [])).toBeNull()
  })

  it('uses an unambiguous chat mapping before legacy root matching', () => {
    const chat = { chatId: 'chat A', threadId: 'thread-1' } as ChatSessionRecord
    expect(resolveSearchHit(row(null, '/a'), projects, [chat])?.route).toBe('/chats/chat%20A')
    expect(resolveSearchHit(row(null), projects, [chat, { ...chat, chatId: 'B' }])).toBeNull()
    expect(resolveSearchHit(row('b'), projects, [chat])).toBeNull()
  })
})
