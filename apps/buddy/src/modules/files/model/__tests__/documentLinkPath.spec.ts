import { describe, expect, it } from 'vitest'
import { documentLinkPath, documentLinkPosition, pathInsideGrant } from '../documentLinkPath'

describe('documentLinkPath', () => {
  it('resolves document links and decodes the path exactly once', () => {
    expect(documentLinkPath('specs/template.md', '0001-jobnet-picker/spec.md')).toBe('specs/0001-jobnet-picker/spec.md')
    expect(documentLinkPath('specs/feature/spec.md', '../计划%20%231%2520.md?raw#detail')).toBe('specs/计划 #1%20.md')
    expect(documentLinkPath('docs/readme.md', 'file:///project/plan%20A.md')).toBe('/project/plan A.md')
    expect(documentLinkPath('C:\\docs\\readme.md', '..\\plan.md')).toBe('C:\\plan.md')
  })

  it('never interprets remote URLs, anchors or paths escaping the binding as sibling files', () => {
    for (const href of ['#section', '?mode=1', '//cdn.test/plan.md', 'file://remote/doc.md', 'https://example.org/doc.md', 'javascript:alert(1)', '../../plan.md', '%2e%2e/%2e%2e/plan.md', '%2Fdoc.md', 'C%3A%5Cdoc.md', '%00.md', 'a%zz.md'])
      expect(documentLinkPath('docs/readme.md', href)).toBeNull()
  })

  it('retains the requested source coordinates without adding them to the path', () => {
    expect(documentLinkPath('docs/readme.md', '../main.ts#L101C4')).toBe('main.ts')
    expect(documentLinkPosition('../main.ts#L101C4')).toEqual({ lineNumber: 101, column: 4 })
    expect(documentLinkPosition('main.ts:3:5')).toEqual({ lineNumber: 3, column: 5 })
  })

  it('keeps absolute grant links within the original root', () => {
    expect(pathInsideGrant('C:\\Docs', 'c:/docs/report.docx')).toBe('report.docx')
    expect(pathInsideGrant('/docs', '/docs2/report.docx')).toBeNull()
    expect(pathInsideGrant('/docs', '/docs/../report.docx')).toBeNull()
  })
})
