import type { BuddyTextQuote } from '@buddy-shared/conversation/buddyUserContent'
import { quoteExcludedSelector, readQuoteTextOffset } from './quoteText'

export function readResourceTextSelection(root: HTMLElement, selection: Selection | null, source: BuddyTextQuote['source']): BuddyTextQuote | null {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1)
    return null
  const range = selection.getRangeAt(0)
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer))
    return null
  const excluded = (node: Node) => (node.nodeType === 1 ? node as Element : node.parentElement)?.closest(quoteExcludedSelector)
  // Markdown tables render textless column resize buttons between header cells.
  const crossesExcluded = (node: Element) => !node.matches('button.table-node__resize-handle') && range.intersectsNode(node)
  if (excluded(range.startContainer) || excluded(range.endContainer)
    || Array.from(root.querySelectorAll(quoteExcludedSelector)).some(crossesExcluded)) {
    return null
  }
  const text = selection.toString()
  if (!text.trim())
    return null
  return { id: crypto.randomUUID(), source, text, textOffset: readQuoteTextOffset(root, range) }
}
