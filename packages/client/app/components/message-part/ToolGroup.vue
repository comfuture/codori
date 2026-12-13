<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ITEM_PART,
  TOOL_GROUP_PART,
  type ChatPart
} from '~~/shared/codex-chat'
import MessagePartItem from './Item'

const props = defineProps<{
  part: Extract<ChatPart, { type: typeof TOOL_GROUP_PART }>
}>()

const open = ref(false)

const childItemParts = computed(() =>
  props.part.data.messages.flatMap(message =>
    message.parts
      .filter(part => part.type === ITEM_PART)
      .map(part => ({
        key: JSON.stringify([message.turnId, part.data.kind, part.data.item.id]),
        part
      }))
  )
)
</script>

<template>
  <UChatTool
    :text="part.data.summary"
    :suffix="part.data.details"
    icon="i-lucide-list-collapse"
    variant="card"
    chevron="leading"
    :open="open"
    :default-open="false"
    @update:open="open = $event"
  >
    <div class="space-y-3">
      <MessagePartItem
        v-for="child in childItemParts"
        :key="child.key"
        :part="child.part"
      />
    </div>
  </UChatTool>
</template>
