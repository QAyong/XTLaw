import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readingStyles = readFileSync(new URL('../markdownReading.scss', import.meta.url), 'utf8')
const viewerSource = readFileSync(new URL('../../markdown/DesktopMarkdownContent.vue', import.meta.url), 'utf8')

describe('markdown italic styles', () => {
  it('allows synthetic italic inside emphasis in both reading renderers', () => {
    expect(readingStyles).toContain('em {\n      font-synthesis: style;')
    expect(viewerSource).toContain(':deep(em) {\n  font-synthesis: style;')
  })
})

describe('markdown neutral editing highlights', () => {
  it('renders inline math in the surrounding text color instead of accent primary', () => {
    expect(readingStyles).toContain('span[data-type=\'math_inline\'] {\n      color: inherit;')
  })

  it('uses neutral secondary text for table insert guides and footnote labels', () => {
    expect(readingStyles).toContain('.line-handle {\n      background-color: var(--buddy-text-secondary);')
    expect(readingStyles).not.toMatch(/\.line-handle\s*\{[^}]*--crepe-color-primary/)
    expect(readingStyles).toContain('sup[data-type=\'footnote_reference\']')
    expect(readingStyles).toContain('dl[data-type=\'footnote_definition\'] dt')
    expect(readingStyles).toContain('.footnote-menu-label {\n    color: var(--buddy-text-secondary);')
  })
})
