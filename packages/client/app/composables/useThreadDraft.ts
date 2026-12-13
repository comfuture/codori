import { onBeforeUnmount, watch, type Ref } from 'vue'
import type { DraftAttachment } from './useChatAttachments'
import type { SkillAutocompleteSelection } from '~~/shared/skill-autocomplete'
import type { MentionAutocompleteSelection } from '~~/shared/mention-autocomplete'
import type { ReasoningEffort } from '~~/shared/generated/codex-app-server/ReasoningEffort'

type ThreadDraft = {
  text: string
  skills: SkillAutocompleteSelection[]
  mentions: MentionAutocompleteSelection[]
  attachments: DraftAttachment[]
  model: string
  effort: ReasoningEffort
  serviceTier: string | null
}

// Keep unsent content (including File references) in memory only. A project
// shares a session across its thread routes, while chat routes remount it.
export const useThreadDraft = (options: {
  threadId: Ref<string | null>
  drafts: Map<string, ThreadDraft>
  read: () => ThreadDraft
  restore: (draft?: ThreadDraft) => void
}) => {
  const save = (id: string | null) => {
    if (id) options.drafts.set(id, options.read())
  }
  watch(options.threadId, (id, previous) => {
    save(previous ?? null)
    const draft = id ? options.drafts.get(id) : undefined
    if (previous || draft) options.restore(draft)
  }, { immediate: true, flush: 'sync' })
  onBeforeUnmount(() => save(options.threadId.value))
}

export type ThreadDrafts = Map<string, ThreadDraft>
