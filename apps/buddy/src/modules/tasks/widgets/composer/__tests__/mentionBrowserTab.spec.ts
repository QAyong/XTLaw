// @vitest-environment jsdom
import { composerMentionShortcuts } from '@buddy-shared/shortcuts/composerMentionShortcut'
import { expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import DesktopComposerSuggestions from '../DesktopComposerSuggestions.vue'

it('keeps web sources in the fifth tab, separate from bulk selection, and shows authorization errors in place', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const changeTab = vi.fn()
  const select = vi.fn()
  const selecting = shallowRef(false)
  const app = createApp({
    render: () => h(DesktopComposerSuggestions, {
      language: 'zh-CN',
      activeIndex: 0,
      trigger: { kind: 'mention', query: '' },
      mentionTab: 'pages',
      shortcutLabels: composerMentionShortcuts().labels,
      contextOptions: { files: [], skills: [] },
      suggestionOptions: selecting.value
        ? []
        : [
            { kind: 'browser', label: '内置浏览器', value: 'builtin', description: null, path: null },
            { kind: 'browser', label: 'Chromium', value: 'chromium', description: null, path: null },
          ],
      browserNotice: selecting.value ? undefined : '未授权网页访问',
      selectedMentions: selecting.value ? new Map([['a', { kind: 'file', label: 'a', value: 'a', description: null, path: '/a' }]]) : new Map(),
      visitedDirectories: new Set<string>(),
      loading: false,
      contextLoadFailed: false,
      deepSearch: false,
      canManageSkills: false,
      sessionLimitReached: false,
      reediting: false,
      editingPending: false,
      selectionSlow: false,
      onChangeTab: changeTab,
      onSelect: select,
    }),
  })
  try {
    app.mount(root)
    await nextTick()
    const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tablist"] [role="tab"]')]
    expect(tabs.map(tab => tab.getAttribute('aria-label'))).toEqual(['全部', '文件', '伙伴', '会话', '网页', '引用'])
    expect(tabs[4]!.getAttribute('aria-selected')).toBe('true')
    expect(root.querySelector('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe(tabs[4]!.id)
    expect(root.querySelector('[role="listbox"]')?.getAttribute('aria-multiselectable')).toBe('false')
    expect(root.querySelectorAll('[role="option"]')).toHaveLength(2)
    expect(root.querySelector('[role="switch"]')).toBeNull()
    expect(root.textContent).toContain('未授权网页访问')
    expect(select).not.toHaveBeenCalled()
    selecting.value = true
    await nextTick()
    expect(root.textContent).toContain('请先确认或取消多选')
    expect(root.querySelector('[role="option"]')).toBeNull()
    tabs[1]!.click()
    expect(changeTab).toHaveBeenCalledWith('files')
    expect(select).not.toHaveBeenCalled()
  }
  finally {
    app.unmount()
    root.remove()
  }
})
