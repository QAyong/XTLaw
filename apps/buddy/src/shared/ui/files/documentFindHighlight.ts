import { scrollQuoteRange } from '@/shared/ui/selection/quoteText'

let sequence = 0

export interface DocumentFindHighlighter {
  show: (ranges: readonly Range[], index: number, scroller: HTMLElement) => void
  clear: () => void
  dispose: () => void
}

// CSS highlights paint over the rendered Markdown without inserting elements, so selection
// offsets used by quote capture stay stable. Names are per instance because the registry is global.
export function createDocumentFindHighlighter(): DocumentFindHighlighter {
  const matchName = `buddy-document-find-${++sequence}`
  const currentName = `buddy-document-find-current-${sequence}`
  let presentation: { document: Document, registry: HighlightRegistry, sheet: CSSStyleSheet } | undefined

  function clear() {
    presentation?.registry.delete(matchName)
    presentation?.registry.delete(currentName)
  }

  function show(ranges: readonly Range[], index: number, scroller: HTMLElement) {
    if (!ranges.length) {
      clear()
      return
    }
    const document = scroller.ownerDocument
    const owner = document.defaultView
    if (!owner?.CSS?.highlights || typeof owner.Highlight !== 'function' || typeof owner.CSSStyleSheet !== 'function')
      return
    if (presentation?.document !== document) {
      dispose()
      const sheet = new owner.CSSStyleSheet()
      sheet.replaceSync(`::highlight(${matchName}) { background-color: var(--buddy-accent-surface); color: inherit; } ::highlight(${currentName}) { background-color: var(--buddy-accent-solid); color: var(--buddy-text-on-accent); }`)
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
      presentation = { document, registry: owner.CSS.highlights, sheet }
    }
    const current = ranges[Math.min(index, ranges.length - 1)]!
    presentation.registry.set(matchName, new owner.Highlight(...ranges))
    presentation.registry.set(currentName, new owner.Highlight(current))
    scrollQuoteRange(current, scroller)
  }

  function dispose() {
    clear()
    if (presentation) {
      const { document, sheet } = presentation
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== sheet)
      presentation = undefined
    }
  }

  return { show, clear, dispose }
}
