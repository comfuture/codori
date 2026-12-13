<script setup lang="ts">
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useChats } from '../composables/useChats'
import { useCodoriRouter } from '../composables/useCodoriRouter'
import { useProjects } from '../composables/useProjects'
import { useThreadSearch } from '../composables/useThreadSearch'
import {
  isEditableShortcutTarget,
  isGlobalCommandPaletteShortcut,
  isMacLikePlatform
} from '../utils/global-command-palette-shortcut'
import { sortSidebarProjects } from '../utils/project-sidebar-order'
import {
  resolveProjectDisplayName,
  toChatRoute,
  toChatsRoute,
  toProjectRoute
} from '~~/shared/codori'

const open = defineModel<boolean>('open', { default: false })
const searchTerm = ref('')
const platform = ref('')
const router = useCodoriRouter()
const {
  chats,
  loaded: chatsLoaded,
  loading: chatsLoading,
  refreshChats
} = useChats()
const {
  projects,
  loaded: projectsLoaded,
  loading: projectsLoading,
  refreshProjects,
} = useProjects()

const isMac = computed(() => isMacLikePlatform(platform.value))
const commandKbds = computed(() => [isMac.value ? 'meta' : 'ctrl', 'K'])
const query = computed(() => open.value ? searchTerm.value.trim() : '')
const { hits, loading: threadSearchLoading, error, more, loadMore } = useThreadSearch(
  query,
  computed(() => !projectsLoading.value && !chatsLoading.value),
  projects,
  chats
)

const ensurePaletteData = () => {
  if (!chatsLoaded.value) {
    void refreshChats()
  }
  if (!projectsLoaded.value) {
    void refreshProjects()
  }
}

const openPalette = () => {
  open.value = true
}

const closePalette = () => {
  open.value = false
}

const selectNewChat = async () => {
  closePalette()
  await router.push(toChatsRoute())
}

const selectChat = async (chatId: string) => {
  closePalette()
  await router.push(toChatRoute(chatId))
}

const selectProject = async (projectId: string) => {
  closePalette()
  await router.push(toProjectRoute(projectId))
}

const formatChatTitle = (chat: { chatId: string, title: string | null }) =>
  chat.title?.trim() || chat.chatId || 'New Chat'

const formatTimestamp = (timestamp: number | null) => {
  if (!timestamp) {
    return 'Date unavailable'
  }

  const milliseconds = timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(milliseconds))
}

const chatItems = computed(() => {
  if (chatsLoading.value && !chatsLoaded.value) {
    return [{
      label: 'Loading recent chats...',
      icon: 'i-lucide-loader-circle',
      disabled: true
    }]
  }

  const routes = new Set(hits.value.map(hit => hit.route))
  return chats.value.filter(chat => !routes.has(toChatRoute(chat.chatId))).map(chat => ({
    label: formatChatTitle(chat),
    suffix: formatTimestamp(chat.createdAt),
    icon: 'i-lucide-message-square',
    onSelect: () => selectChat(chat.chatId)
  }))
})

const projectItems = computed(() => {
  if (projectsLoading.value && !projectsLoaded.value) {
    return [{
      label: 'Loading projects...',
      icon: 'i-lucide-loader-circle',
      disabled: true
    }]
  }

  if (!projects.value.length && projectsLoaded.value) {
    return [{
      label: 'No projects found',
      icon: 'i-lucide-folder-x',
      disabled: true
    }]
  }

  return sortSidebarProjects(projects.value, null).map(project => ({
    label: resolveProjectDisplayName(project),
    suffix: project.projectPath,
    icon: 'i-lucide-folder-git-2',
    onSelect: () => selectProject(project.projectId)
  }))
})

const threadSearchGroup = computed<CommandPaletteGroup | null>(() => {
  if (query.value.length < 2) return null
  const items: CommandPaletteItem[] = hits.value.map(hit => ({
    label: hit.title,
    suffix: `${hit.location} • ${formatTimestamp(hit.updatedAt)}`,
    description: hit.snippet,
    // Bypass Nuxt UI's highlighted HTML so message excerpts stay plain text.
    descriptionHtml: '',
    ui: { itemDescription: 'line-clamp-2 whitespace-normal wrap-anywhere' },
    icon: 'i-lucide-message-square-text',
    onSelect: () => {
      closePalette()
      void router.push(hit.route)
    }
  }))
  if (error.value) {
    items.push({ label: error.value, icon: 'i-lucide-circle-alert', disabled: true })
  }
  if (more.value) {
    items.push({ label: 'Show more conversations', icon: 'i-lucide-chevron-down', onSelect: loadMore })
  } else if (!items.length) {
    items.push({
      label: threadSearchLoading.value ? 'Searching threads...' : 'No matching conversations',
      loading: threadSearchLoading.value,
      disabled: true
    })
  }
  return { id: 'threads', label: 'Matching Threads', ignoreFilter: true, items }
})

const groups = computed<CommandPaletteGroup[]>(() => [
  ...(threadSearchGroup.value ? [threadSearchGroup.value] : []),
  {
    id: 'actions',
    label: 'Actions',
    items: [{
      label: 'New Chat',
      icon: 'i-lucide-message-square-plus',
      kbds: commandKbds.value,
      onSelect: selectNewChat
    }]
  },
  {
    id: 'chats',
    label: 'Recent Chats',
    items: chatItems.value
  },
  {
    id: 'projects',
    label: 'Recent Projects',
    items: projectItems.value
  }
])

const onKeydown = (event: KeyboardEvent) => {
  if (
    isEditableShortcutTarget(event.target)
    || !isGlobalCommandPaletteShortcut(event, platform.value)
  ) {
    return
  }

  event.preventDefault()
  openPalette()
}

watch(open, (nextOpen) => {
  if (nextOpen) ensurePaletteData()
  else searchTerm.value = ''
}, { immediate: true })

onMounted(() => {
  if (typeof window === 'undefined') {
    return
  }

  platform.value = navigator.platform
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  if (typeof window === 'undefined') {
    return
  }

  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <UModal
    v-model:open="open"
    title="Search Codori"
    description="Find a project, chat or message."
    :ui="{ content: 'p-0 sm:max-w-2xl' }"
  >
    <template #content>
      <UCommandPalette
        v-model:search-term="searchTerm"
        :groups="groups"
        :fuse="{ resultLimit: Math.max(12, hits.length + 2) }"
        :loading="projectsLoading || chatsLoading || threadSearchLoading"
        placeholder="Search Codori"
        close
        class="max-h-[min(72vh,42rem)]"
        :ui="{
          root: 'min-h-0',
          content: 'max-h-[min(60vh,34rem)] overflow-y-auto p-2',
          item: 'rounded-lg',
          input: 'border-0 bg-transparent'
        }"
        @update:open="open = $event"
      />
    </template>
  </UModal>
</template>
