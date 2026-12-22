import { localFileLinkPath } from '@buddy-shared/files/fileLink'
import { isAbsolutePath } from '@buddy-shared/runtime/apiValidation'
import { documentRelativePath } from '@/shared/ui/markdown/markdownImage'

const filePosition = /(?:#L|:)([1-9]\d{0,7})(?:(?:C|:)([1-9]\d{0,7}))?(?:-L?\d+)?$/i

export function documentLinkPosition(href: string) {
  const match = filePosition.exec(href.trim())
  return match ? { lineNumber: Number(match[1]), column: Number(match[2] ?? 1) } : undefined
}

export function documentLinkPath(documentPath: string, href: string): string | null {
  const address = href.trim().replace(filePosition, '')
  if (!/^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(address))
    return documentRelativePath(documentPath, address)
  const path = localFileLinkPath(address)
  return path && isAbsolutePath(path) && !/^[\\/]{2}/.test(path) ? path : null
}

// A task grant is rooted in the original conversation, even in an independent panel.
export function pathInsideGrant(root: string, path: string): string | null {
  const windows = /^[a-z]:[\\/]/i.test(root)
  const normalize = (value: string) => windows ? value.replaceAll('\\', '/') : value
  const prefix = `${normalize(root).replace(/\/+$/, '')}/`
  const absolute = normalize(path)
  if (windows ? !absolute.toLowerCase().startsWith(prefix.toLowerCase()) : !absolute.startsWith(prefix))
    return null
  const relative = absolute.slice(prefix.length)
  return relative.split(/[\\/]/).some(part => !part || part === '.' || part === '..') ? null : relative
}
