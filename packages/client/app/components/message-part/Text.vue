<script setup lang="ts">
import { Markdown } from '@comark/vue'
import highlight from '@comark/plugin-shiki'
import math from '@comark/plugin-katex'
import { Math as ComarkMath } from '@comark/plugin-katex/vue'
import mermaid from '@comark/plugin-beautiful-mermaid'
import { computed, defineComponent, h } from 'vue'
import { ChatMarkdownMermaid } from './ChatMarkdownMermaid'
import ReviewPriorityBadge from './ReviewPriorityBadge.vue'
import SkillReferenceBadge from './SkillReferenceBadge.vue'
import { createChatMarkdownLocalFileLink } from './createChatMarkdownLocalFileLink'
import { createChatMarkdownLocalFileImage } from './createChatMarkdownLocalFileImage'
import { reviewPriorityBadgePlugin } from '../../utils/review-priority-badge'
import { skillReferenceBadgePlugin } from '../../utils/skill-reference-badge'
import type { WorkspaceLocalFileScope } from '../../../shared/local-files'

const props = defineProps<{
  role?: 'user' | 'assistant' | 'system'
  projectId?: string | null
  workspace?: WorkspaceLocalFileScope | null
  workspaceRootPath?: string | null
  part?: {
    type: 'text'
    text: string
    state?: 'done' | 'streaming'
  } | null
}>()

const ChatMarkdownLocalFileLink = createChatMarkdownLocalFileLink(() => ({
  projectId: props.projectId ?? null,
  workspace: props.workspace ?? null
}))

const ChatMarkdownLocalFileImage = createChatMarkdownLocalFileImage(() => ({
  projectId: props.projectId ?? null,
  workspace: props.workspace ?? null
}))

const ChatMarkdownSkillReferenceBadge = defineComponent({
  name: 'ChatMarkdownSkillReferenceBadge',
  props: {
    name: {
      type: String,
      required: true
    },
    path: {
      type: String,
      default: null
    },
    raw: {
      type: String,
      default: null
    }
  },
  setup(componentProps) {
    return () => h(SkillReferenceBadge, {
      name: componentProps.name,
      path: componentProps.path,
      projectId: props.projectId ?? null,
      workspace: props.workspace ?? null,
      workspaceRootPath: props.workspaceRootPath ?? null
    })
  }
})

const components = {
  a: ChatMarkdownLocalFileLink,
  img: ChatMarkdownLocalFileImage,
  math: ComarkMath,
  mermaid: ChatMarkdownMermaid,
  'review-priority-badge': ReviewPriorityBadge,
  'skill-reference-badge': ChatMarkdownSkillReferenceBadge
}

const plugins = [
  skillReferenceBadgePlugin(),
  math(),
  mermaid(),
  reviewPriorityBadgePlugin(),
  highlight({ preStyles: false })
]
const isStreaming = computed(() => props.part?.state === 'streaming')
const markdownClass = computed(() =>
  props.role === 'user'
    ? 'cd-markdown cd-markdown-user'
    : 'cd-markdown'
)
</script>

<template>
  <Suspense>
    <Markdown
      :class="markdownClass"
      :value="part?.text ?? ''"
      :streaming="isStreaming"
      :components="components"
      :plugins="plugins"
      caret
    />
  </Suspense>
</template>
