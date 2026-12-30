import type { BuddyComposerResource } from '@buddy-shared/conversation/composerResource'

export function pastedTextLineCount(text: string): number {
  return text.split(/\r\n|\r|\n/u).length
}

export function shouldAttachPastedText(text: string): boolean {
  return text.length > 1500 || pastedTextLineCount(text) > 20
}

export function shouldImportPastedTextDirectly(text: string): boolean {
  return text.length >= 10000 || pastedTextLineCount(text) >= 5000
}

export function createPastedTextFile(text: string): File {
  return new File([text], `pasted-text-${crypto.randomUUID().slice(0, 8)}.txt`, { type: 'text/plain' })
}

export function isPastedTextResource(resource: BuddyComposerResource): boolean {
  return resource.kind === 'text' && resource.nameSource === 'clipboard' && !resource.localReference
}
