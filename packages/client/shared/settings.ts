export const SETTINGS_SECTIONS = [
  {
    label: 'General',
    icon: 'i-lucide-settings',
    path: '/settings/general'
  },
  {
    label: 'Notifications',
    icon: 'i-lucide-bell',
    path: '/settings/notifications'
  },
  {
    label: 'Voice',
    icon: 'i-lucide-audio-waveform',
    path: '/settings/voice'
  },
  {
    label: 'Backend',
    icon: 'i-lucide-server',
    path: '/settings/backend'
  }
] as const

export const DEFAULT_SETTINGS_ROUTE = SETTINGS_SECTIONS[0].path

export const resolveSettingsReturnTo = (value: unknown) => {
  if (
    typeof value !== 'string'
    || !value.startsWith('/')
    || value.startsWith('//')
    || /^\/settings(?:[/?#]|$)/.test(value)
  ) {
    return '/'
  }

  return value
}

// A project may span several path segments. Only reuse a client already
// opened by the app, never start a runtime based on a query string.
export const selectSettingsRuntime = <T extends {
  workspace: { kind: 'project' | 'chat', id: string }
  client: { isConnected(): boolean }
}>(returnTo: unknown, runtimes: T[]) => {
  const path = resolveSettingsReturnTo(returnTo).split(/[?#]/)[0] ?? '/'
  const workspace = path.match(/^\/(projects|chats)\/(.+?)\/?$/)
  if (!workspace) return runtimes.find(entry => entry.client.isConnected())

  const kind = workspace[1] === 'projects' ? 'project' : 'chat'
  const segment = workspace[2] ?? ''
  try {
    const id = decodeURIComponent(kind === 'project' ? segment.replace(/\/threads\/[^/]+$/, '') : segment)
    return runtimes.find(entry => entry.workspace.kind === kind && entry.workspace.id === id)
  } catch {
    return undefined
  }
}
