import type { LocalRunEvent } from '@buddy-shared/runs/runApi'

export function isChatRunStartEvidence(event: LocalRunEvent): boolean {
  return event.type === 'run.started'
    || (event.type === 'run.progress' && typeof event.payload.phase === 'string' && event.payload.phase !== 'idle')
    || event.type === 'message.started'
    || event.type === 'message.delta'
    || event.type === 'message.completed'
    || event.type.startsWith('message.block.')
    || event.type.startsWith('tool.')
    || event.type.startsWith('approval.')
    || event.type.startsWith('context.compaction.')
}
