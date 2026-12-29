// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import DesktopRuntimePane from '../DesktopRuntimePane.vue'
import { runtimeAvailabilityKey } from '../runtimeAvailability'

it('routes retries to the failed conversation unless the runtime itself is unavailable', async () => {
  const runtimeFailed = shallowRef(false)
  const retryRuntime = vi.fn(async () => {})
  const retryConversation = vi.fn()
  const failed = shallowRef(true)
  const element = document.createElement('div')
  const app = createApp(() => h(DesktopRuntimePane, {
    failed: failed.value,
    animate: false,
    onRetry: retryConversation,
  }, () => h('textarea')))
  app.provide(runtimeAvailabilityKey, {
    loading: shallowRef(false),
    maintenance: shallowRef(null),
    failed: runtimeFailed,
    language: shallowRef('zh-CN' as const),
    retry: retryRuntime,
  })
  app.mount(element)
  try {
    const input = element.querySelector('textarea')!
    input.value = 'unsent'
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('重试')
    element.querySelector('button')!.click()
    expect(retryConversation).toHaveBeenCalledOnce()
    expect(retryRuntime).not.toHaveBeenCalled()
    runtimeFailed.value = true
    await nextTick()
    element.querySelector('button')!.click()
    expect(retryRuntime).toHaveBeenCalledOnce()
    expect(retryConversation).toHaveBeenCalledOnce()
    failed.value = runtimeFailed.value = false
    await nextTick()
    expect(element.querySelector('[role="alert"]')).toBeNull()
    expect(element.querySelector('textarea')?.value).toBe('unsent')
  }
  finally {
    app.unmount()
  }
})
