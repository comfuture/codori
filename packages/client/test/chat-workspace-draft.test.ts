// @vitest-environment jsdom

import { shallowMount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import ChatWorkspace from '../app/components/ChatWorkspace.vue'
import { useChatSession } from '../app/composables/useChatSession'
import { buildMentionAutocompleteSubmission } from '../shared/mention-autocomplete'

vi.mock('#imports', async importOriginal => ({
  ...await importOriginal<typeof import('#imports')>(),
  useRouter: () => ({ currentRoute: { value: { fullPath: '/chats/fixture' } } })
}))
vi.mock('@nuxt/ui/composables', () => ({ useToast: () => ({ add: vi.fn() }) }))
vi.mock('../app/components/MessageContent.vue', () => ({ default: {} }))
vi.mock('ofetch', () => ({ $fetch: async () => ({ projects: [], chats: [] }) }))
vi.mock('../app/composables/useRpc', () => ({
  useRpc: () => ({
    getWorkspaceClient: () => ({
      subscribe: () => vi.fn(), subscribeConnectionState: () => vi.fn(), setServerRequestHandler: () => vi.fn(),
      connect: async () => {}, request: async () => ({ data: [], nextCursor: null })
    })
  })
}))

describe('restored composer selections', () => {
  it.each(['remount', 'identical restore', 'batched restore'])('reconciles the first edit after %s', async (mode) => {
    const chatId = 'fixture-' + mode
    const session = useChatSession(`chat:${chatId}`)
    session.activeThreadId.value = 'parent'
    session.promptControlsLoaded.value = true
    session.drafts.set('parent', {
      text: '@Ada $check', attachments: [], model: 'fixture', effort: 'medium', serviceTier: null,
      mentions: [{ kind: 'agent', name: 'Ada', token: '@Ada', threadId: 'agent', start: 0, end: 4 }],
      skills: [{ name: 'check', path: '/skills/check', start: 5, end: 11 }]
    })
    const mount = () => shallowMount(ChatWorkspace, {
      props: { workspaceKind: 'chat', chatId, threadId: 'parent' },
      global: {
        stubs: {
          UAlert: true, UAvatar: true, UButton: true, UChatAttachment: true, UChatMessages: true,
          UChatPrompt: {
            inheritAttrs: false,
            props: ['modelValue'],
            template: '<textarea :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
          },
          UChatPromptSubmit: true, UChatShimmer: true, UDropdownMenu: true, UIcon: true,
          UPopover: true, USelect: true, USelectMenu: true, USwitch: true, UTooltip: true
        }
      }
    })
    const saved = session.drafts.get('parent')!
    const restore = () => {
      const wrapper = mount()
      const workspace = wrapper.vm as unknown as {
        scrollViewport: HTMLElement
        applyDraftTextState: (text: string, skills: typeof saved.skills, mentions: typeof saved.mentions) => void
      }
      workspace.scrollViewport.scrollTo = vi.fn()
      if (mode === 'batched restore') workspace.applyDraftTextState('', [], [])
      if (mode !== 'remount') workspace.applyDraftTextState(saved.text, saved.skills, saved.mentions)
      return wrapper
    }
    const untouched = restore()
    await nextTick()
    expect(untouched.get('textarea').element.value).toBe(saved.text)
    untouched.unmount()
    expect(session.drafts.get('parent')!.mentions).toEqual(saved.mentions)
    expect(session.drafts.get('parent')!.skills).toEqual(saved.skills)

    const edited = restore()
    await nextTick()
    await edited.get('textarea').setValue('Send this here')
    edited.unmount()
    const draft = session.drafts.get('parent')!
    expect(draft.text).toBe('Send this here')
    expect(draft.mentions).toEqual([])
    expect(buildMentionAutocompleteSubmission(draft.mentions).agentThreadIds).toEqual([])
    expect(draft.skills).toEqual([])
  })
})
