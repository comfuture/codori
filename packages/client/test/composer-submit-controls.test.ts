// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ComposerSubmitControls from '../app/components/ComposerSubmitControls.vue'

const mountControls = () => mount(ComposerSubmitControls, {
  props: { status: 'ready', hasDraftContent: false, disabled: false },
  global: {
    stubs: {
      UButton: { template: '<button />' },
      UChatPromptSubmit: { template: '<button data-submit />', emits: ['stop'] }
    }
  }
})

describe('composer actions', () => {
  it('keeps an interrupt button alongside steer without submitting or clearing the draft', async () => {
    const wrapper = mountControls()
    const submit = wrapper.get('[data-submit]')
    expect(submit.attributes('disabled')).toBeDefined()
    for (const status of ['submitted', 'streaming'] as const) {
      await wrapper.setProps({ status, hasDraftContent: false })
      expect(wrapper.findAll('button')).toHaveLength(1)
      expect(submit.attributes('status')).toBe(status)

      await wrapper.setProps({ hasDraftContent: true })
      expect(submit.attributes('status')).toBe('ready')
      expect(submit.attributes('disabled')).toBeUndefined()
      const stop = wrapper.get('[aria-label="Stop response"]')
      expect(stop.attributes('type')).toBe('button')
      await stop.trigger('click')
    }
    expect(wrapper.emitted('stop')).toHaveLength(2)
    await wrapper.setProps({ status: 'ready', disabled: true })
    expect(wrapper.findAll('button')).toHaveLength(1)
    expect(submit.attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})
