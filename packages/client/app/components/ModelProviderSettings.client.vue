<script setup lang="ts">
import { useRoute, useRuntimeConfig } from '#imports'
import { computed, onMounted, ref } from 'vue'
import type { ConfigWriteResponse } from '~~/shared/generated/codex-app-server/v2/ConfigWriteResponse'
import type { ModelProviderDefaultSetParams } from '~~/shared/generated/codex-app-server/v2/ModelProviderDefaultSetParams'
import type { ModelProviderListResponse } from '~~/shared/generated/codex-app-server/v2/ModelProviderListResponse'
import type { ModelProviderSummary } from '~~/shared/generated/codex-app-server/v2/ModelProviderSummary'
import { providerErrorMessage } from '~~/shared/model-provider'
import { resolveWsBase } from '~~/shared/network'
import { selectSettingsRuntime } from '~~/shared/settings'
import { invalidateDefaultCatalogs } from '../composables/useChatSession'
import { listRpcWorkspaceClients } from '../composables/useRpc'
import { withPromptControlsTimeout } from '../utils/prompt-controls-readiness'

type Provider = Pick<ModelProviderSummary, 'id' | 'name'>
const config = useRuntimeConfig().public
const host = new URL(resolveWsBase(String(config.serverWsBase ?? ''), String(config.serverBase ?? ''))).host
const runtime = selectSettingsRuntime(useRoute().query.returnTo, listRpcWorkspaceClients())
const providers = ref<Provider[]>([])
const defaultId = ref('')
const canChange = ref(false)
const busy = ref(false)
const candidate = ref<Provider | null>(null)
const notice = ref('')
const failure = ref('')
const effective = computed(() => providers.value.find(provider => provider.id === defaultId.value))

const readProviders = async () => {
  if (!runtime) return
  const result = await withPromptControlsTimeout(
    runtime.client.request<ModelProviderListResponse>('modelProvider/list', {}),
    'model providers'
  )
  const rows = result.data.map(({ id, name }) => {
    if (typeof id !== 'string' || !id.trim() || typeof name !== 'string' || !name.trim()) {
      throw new Error('Invalid provider.')
    }
    return { id, name }
  })
  if (typeof result.defaultProviderId !== 'string') throw new Error('Invalid default.')
  providers.value = rows
  defaultId.value = result.defaultProviderId
  canChange.value = result.canChangeDefault === true
}

const refresh = async () => {
  if (!runtime || busy.value) return
  busy.value = true
  notice.value = ''
  failure.value = ''
  try {
    const previous = defaultId.value
    await readProviders()
    if (previous && previous !== defaultId.value) invalidateDefaultCatalogs()
  } catch (error) {
    providers.value = []
    canChange.value = false
    failure.value = providerErrorMessage(error) ?? 'Could not load model providers. Check the host and try again.'
  } finally {
    busy.value = false
  }
}

const confirm = async () => {
  const provider = candidate.value
  if (!runtime || !provider || busy.value || !canChange.value || provider.id === defaultId.value) return
  candidate.value = null
  busy.value = true
  notice.value = ''
  failure.value = ''
  let written = false
  try {
    const result = await withPromptControlsTimeout(
      runtime.client.request<ConfigWriteResponse>('modelProvider/default/set', {
        providerId: provider.id
      } satisfies ModelProviderDefaultSetParams),
      'default provider'
    )
    written = true
    invalidateDefaultCatalogs()
    await readProviders()
    if (result.status === 'okOverridden' || defaultId.value !== provider.id) {
      notice.value = effective.value
        ? `The host overrode the change. The effective default is ${effective.value.name}.`
        : 'The host overrode the change. The effective provider is unavailable.'
    } else if (result.status === 'ok' && effective.value) {
      notice.value = `${effective.value.name} is now the default for new threads.`
    } else {
      failure.value = 'Could not verify the new default. Refresh to check the host.'
    }
  } catch (error) {
    if (written) {
      providers.value = []
      canChange.value = false
      failure.value = 'The host accepted the change, but the effective default could not be verified. Refresh to check it.'
    } else {
      failure.value = providerErrorMessage(error) ?? 'Could not change the default. Refresh to check the host.'
    }
  } finally {
    busy.value = false
  }
}

onMounted(refresh)
</script>

<template>
  <section
    aria-labelledby="provider-heading"
    class="border-b border-default py-6"
  >
    <div class="flex items-center justify-between gap-3">
      <h3
        id="provider-heading"
        class="text-sm font-medium text-highlighted"
      >
        Model providers
      </h3>
      <UButton
        v-if="runtime"
        color="neutral"
        variant="outline"
        label="Refresh"
        icon="i-lucide-refresh-cw"
        aria-label="Refresh model providers"
        size="sm"
        :loading="busy"
        @click="refresh"
      />
    </div>
    <p class="mt-2 text-sm leading-6 text-muted">
      The default applies to new threads across all projects and chats on
      <strong class="break-all font-medium text-default">{{ host }}</strong>.
      Existing threads keep their provider.
    </p>
    <p
      v-if="!runtime"
      class="mt-2 text-sm text-muted"
    >
      Open a project or chat, then return to Settings to see its host’s providers.
    </p>
    <ul
      v-if="providers.length"
      class="mt-3 divide-y divide-default"
    >
      <li
        v-for="provider in providers"
        :key="provider.id"
        class="flex items-center justify-between gap-3 py-3 text-sm"
      >
        <span class="min-w-0 break-words">{{ provider.name }}</span>
        <UBadge
          v-if="provider.id === defaultId"
          variant="soft"
          size="sm"
        >
          Default
        </UBadge>
        <UButton
          v-else-if="canChange"
          color="neutral"
          variant="outline"
          size="sm"
          class="shrink-0"
          label="Set default"
          :aria-label="`Set ${provider.name} as default`"
          :disabled="busy"
          @click="candidate = provider"
        />
      </li>
    </ul>
    <div
      class="space-y-2 text-sm leading-6 text-muted"
      role="status"
    >
      <p v-if="runtime && !busy && !failure && !effective">
        The default provider is unavailable on this host.
      </p>
      <p v-if="providers.length && !canChange">
        The host manages the default provider. Changes are disabled.
      </p>
      <p v-if="notice">
        {{ notice }}
      </p>
    </div>
    <p
      v-if="failure"
      role="alert"
      class="mt-2 text-sm text-error"
    >
      {{ failure }}
    </p>

    <UModal
      :open="!!candidate"
      title="Change the host default?"
      :description="`Use ${candidate?.name} for new threads across all projects and chats on ${host}? Existing threads keep their provider.`"
      :ui="{ footer: 'justify-end', description: 'break-words' }"
      @update:open="candidate = null"
    >
      <template #footer>
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="candidate = null"
        />
        <UButton
          label="Change default"
          :loading="busy"
          @click="confirm"
        />
      </template>
    </UModal>
  </section>
</template>
