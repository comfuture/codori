<script setup lang="ts">
import { definePageMeta } from '#imports'
import { useSideQuestionExperiment } from '../../composables/useThreadSample'

const sideQuestions = useSideQuestionExperiment()

definePageMeta({
  layout: 'settings'
})
</script>

<template>
  <section>
    <header class="border-b border-default pb-6">
      <h2 class="text-2xl font-semibold tracking-tight text-highlighted">
        General
      </h2>
      <p class="mt-2 max-w-2xl text-sm leading-6 text-muted">
        Manage appearance and experiments for this Codori server. Workspace folders are owned by Codex app-server
        projects and are managed from the dashboard.
      </p>
    </header>

    <AppearanceSettings />

    <div class="border-t border-default py-6">
      <USwitch
        v-model="sideQuestions"
        label="Side questions (experimental)"
        description="Add Side question to Thread actions in this tab. Each question may cost extra. Live snapshots can be incomplete. Tool access depends on the server."
        :ui="{ root: 'flex-row-reverse justify-between gap-5', wrapper: 'ms-0 max-w-xl', description: 'mt-2 leading-6' }"
      />
    </div>
  </section>
</template>
