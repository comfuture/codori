<script setup lang="ts">
import { computed } from 'vue'
import { resolvePromptSubmitStatus, type PromptSubmitStatus } from '../utils/chat-turn-engagement'

const props = defineProps<{
  status: PromptSubmitStatus
  hasDraftContent: boolean
  disabled: boolean
}>()
const emit = defineEmits<{ stop: [] }>()

const submitStatus = computed(() => resolvePromptSubmitStatus(props))
const showSeparateStop = computed(() =>
  props.hasDraftContent && (props.status === 'streaming' || props.status === 'submitted')
)
</script>

<template>
  <div class="flex shrink-0 items-center gap-0.5">
    <UButton
      v-if="showSeparateStop"
      type="button"
      color="neutral"
      variant="subtle"
      icon="i-lucide-square"
      aria-label="Stop response"
      class="size-9 justify-center rounded-full p-0 md:size-8"
      @click="emit('stop')"
    />
    <UChatPromptSubmit
      :status="submitStatus"
      :disabled="submitStatus === 'ready' && (disabled || !hasDraftContent)"
      class="size-10 justify-center rounded-full p-0 md:size-8"
      @stop="emit('stop')"
    />
  </div>
</template>
