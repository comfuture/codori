<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import BottomDrawerShell from './BottomDrawerShell.vue'

const props = defineProps<{
  open: boolean
  creating?: boolean
  newThreadError?: string | null
}>()

const emit = defineEmits<{
  implement: []
  implementNew: []
  revisePlan: [prompt: string]
  'update:open': [open: boolean]
}>()

const revisionPrompt = ref('')
const implementButton = ref<{ $el?: HTMLElement } | HTMLElement | null>(null)

const trimmedRevisionPrompt = computed(() => revisionPrompt.value.trim())
const focusImplementButton = () => {
  const element = implementButton.value instanceof HTMLElement
    ? implementButton.value
    : implementButton.value?.$el

  element?.focus()
}

watch(() => props.open, async (open) => {
  if (open) {
    await nextTick()
    focusImplementButton()
    return
  }

  if (!open) {
    revisionPrompt.value = ''
  }
}, { immediate: true })

const submitRevisionPrompt = () => {
  if (props.creating || !trimmedRevisionPrompt.value) {
    return
  }

  emit('revisePlan', trimmedRevisionPrompt.value)
  revisionPrompt.value = ''
}
</script>

<template>
  <BottomDrawerShell
    :open="props.open"
    title="Implement this plan?"
    :dismissible="!creating"
    description="Continue here, start a new thread with just the plan, or ask for changes."
    body-class="px-4 pb-4 pt-2 md:px-5"
    @update:open="emit('update:open', $event)"
  >
    <div class="space-y-3">
      <UButton
        ref="implementButton"
        :disabled="creating"
        type="button"
        color="primary"
        block
        class="justify-center rounded-lg"
        @click="emit('implement')"
      >
        Yes, implement this plan
      </UButton>

      <UButton
        type="button"
        color="neutral"
        variant="outline"
        block
        class="justify-center rounded-lg"
        :loading="creating"
        :disabled="creating || !!newThreadError"
        @click="emit('implementNew')"
      >
        Implement in new thread
      </UButton>
      <p
        v-if="newThreadError"
        role="status"
        class="text-sm text-muted"
      >
        {{ newThreadError }}
      </p>

      <form
        class="space-y-2"
        @submit.prevent="submitRevisionPrompt"
      >
        <UInput
          v-model="revisionPrompt"
          :disabled="creating"
          size="lg"
          class="w-full"
          aria-label="Plan revision instructions"
          placeholder="What should change?"
        />

        <UButton
          type="submit"
          color="neutral"
          variant="ghost"
          block
          class="justify-center rounded-lg"
          :disabled="creating || !trimmedRevisionPrompt"
        >
          Update the plan
        </UButton>
      </form>
    </div>
  </BottomDrawerShell>
</template>
