// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { provideThreadActions, useThreadAction } from '../app/composables/useThreadActions'
import type { RpcWorkspace } from '../shared/workspace'

it('limits reactive actions to the mounted workspace and removes stale registrations', () => {
  const workspace = ref<RpcWorkspace>({ kind: 'chat', id: 'a' })
  const visible = ref(true)
  const disabled = ref(true)
  const onSelect = vi.fn()
  const Child = defineComponent(() => {
    useThreadAction(workspace, {
      id: 'find', label: 'Find', icon: 'search', onSelect,
      visible: () => visible.value, disabled: () => disabled.value
    })
    return () => null
  })
  let menu!: ReturnType<typeof provideThreadActions>
  const shell = mount(defineComponent(() => {
    menu = provideThreadActions(computed(() => ({ kind: 'chat', id: 'a' })))
    return () => h(Child)
  }))
  expect(menu.value[0]?.disabled).toBe(true)
  disabled.value = false
  expect(menu.value[0]?.disabled).toBe(false)
  menu.value[0]?.onSelect()
  expect(onSelect).toHaveBeenCalledOnce()
  visible.value = false
  expect(menu.value).toEqual([])
  visible.value = true
  workspace.value = { kind: 'project', id: 'a' }
  expect(menu.value).toEqual([])
  workspace.value = { kind: 'chat', id: 'a' }
  expect(menu.value).toHaveLength(1)
  shell.unmount()
  expect(menu.value).toEqual([])
})
