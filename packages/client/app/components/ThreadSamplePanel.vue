<script setup lang="ts">
import { computed, ref } from 'vue'
import type { useThreadSample } from '../composables/useThreadSample'

const props = defineProps<{ sample: ReturnType<typeof useThreadSample> }>()
const question = ref('')
const allowRunning = ref(false)
const canAsk = computed(() => props.sample.visible && question.value.trim().length > 0
  && (!props.sample.source?.running || allowRunning.value))
</script>

<template>
  <USlideover
    :open="true"
    title="Side question"
    description="Experimental · One question about this thread"
    :ui="{ wrapper: 'pe-8' }"
    @update:open="!$event && sample.close()"
  >
    <template #body>
      <form
        class="space-y-4"
        @submit.prevent="sample.ask(question, allowRunning)"
      >
        <p class="text-sm leading-6 text-muted">
          Each question sends a separate model request and may cost extra, even if canceled.
          Tool access depends on the server. Requests for approval or input may fail.
        </p>
        <UFormField label="Question">
          <UTextarea
            v-model="question"
            autofocus
            class="w-full"
            :rows="4"
            :disabled="sample.pending || !!sample.text"
            placeholder="What does this change affect?"
          />
        </UFormField>
        <UCheckbox
          v-if="sample.source?.running"
          v-model="allowRunning"
          :disabled="sample.pending || !!sample.text"
          label="Use a snapshot of the running turn"
          description="The answer may miss work that is still in progress."
        />
        <UButton
          v-if="sample.pending"
          label="Cancel question"
          color="neutral"
          variant="outline"
          type="button"
          @click="sample.cancel"
        />
        <UButton
          v-else-if="!sample.text"
          label="Ask side question"
          :disabled="!canAsk"
          type="submit"
        />
      </form>

      <div class="mt-6 space-y-2">
        <p
          v-if="sample.pending"
          role="status"
          class="text-sm text-muted"
        >
          Waiting for the final answer…
        </p>
        <p
          v-if="sample.error"
          role="alert"
          class="text-sm text-error wrap-anywhere"
        >
          {{ sample.error }}
        </p>
        <div
          v-if="sample.text"
          :aria-busy="sample.pending"
          aria-live="polite"
          class="whitespace-pre-wrap wrap-anywhere text-sm leading-6"
        >
          {{ sample.text }}
        </div>
        <p
          v-if="sample.usage"
          class="text-xs text-muted"
        >
          Tokens · {{ sample.usage }}
        </p>
      </div>
    </template>
  </USlideover>
</template>
