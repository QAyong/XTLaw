import type { WorkingCopyService } from '@/workbench/services/WorkingCopyService'
import { describe, expect, it } from 'vitest'
import { ViewRendererRegistry } from '@/workbench/browser/ViewRendererRegistry'
import { ContributionRegistry } from '@/workbench/services/ContributionRegistry'
import { WorkbenchController } from '@/workbench/services/WorkbenchController'
import { registerDesktopContributions } from '../registerDesktopContributions'

describe('instant task view switching', () => {
  it('commits a regular task replacement without waiting for the view to become ready', async () => {
    const controller = new WorkbenchController(new ContributionRegistry())
    const copies = {} as WorkingCopyService
    registerDesktopContributions(controller, new ViewRendererRegistry(), copies, () => 'en-US')

    try {
      expect(controller.registry.views.get('tasks.editor')?.prepareBeforeOpen).toBe(false)
      expect(controller.configuration.get('files.autoSave')).toBe('afterDelay')

      const first = await controller.open({ scheme: 'task', id: 'conversation-a', data: {} }, 'Conversation A')
      const second = await controller.open({ scheme: 'task', id: 'conversation-b', data: {} }, 'Conversation B')

      expect(second).not.toBeNull()
      expect(controller.pane(controller.layout.activePane)?.view).toBe(second)
      expect(controller.layout.views[first!]).toBeUndefined()
      expect(controller.navigation.entries.size).toBe(0)
    }
    finally {
      await controller.dispose()
      controller.registry.dispose()
    }
  })

  it('cycles focus and moves to the next pane inside the invoking window', async () => {
    const controller = new WorkbenchController(new ContributionRegistry())
    registerDesktopContributions(controller, new ViewRendererRegistry(), {} as WorkingCopyService, () => 'en-US')
    try {
      const first = await controller.open({ scheme: 'task', id: 'a', data: {} }, 'A')
      const second = controller.detachToWindow('secondary', { scheme: 'task', id: 'b', data: {} }, 'B')!
      const main = controller.layout.root
      const third = (await controller.open({ scheme: 'task', id: 'c', data: {} }, 'C', { paneId: controller.owner(second)!.id, direction: 'down' }))!
      await controller.commands.execute('view.focusNext')
      expect(controller.context.view?.id).toBe(second)
      expect(controller.commands.isEnabled('view.close', { viewId: first! })).toBe(false)
      await controller.commands.execute('view.moveNext')
      expect(controller.layout.root).toBe(main)
      expect(controller.layout.views[third]).toBeUndefined()
      expect(controller.windowRoot('secondary')).toEqual(controller.owner(second))
      expect(controller.commands.isEnabled('view.close', { viewId: second })).toBe(true)
    }
    finally {
      await controller.dispose()
      controller.registry.dispose()
    }
  })
})
