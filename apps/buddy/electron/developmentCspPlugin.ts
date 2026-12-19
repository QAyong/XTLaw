import type { Plugin } from 'vite'

export function allowDevelopmentWebSockets() {
  return {
    name: 'lexora-buddy-development-csp',
    apply: 'serve',
    transformIndexHtml(this: void, html: string) {
      return html.replace(/connect-src [^;]+;/, directive => directive.slice(0, -1).concat(' ws://localhost:* ws://127.0.0.1:*;'))
    },
  } satisfies Plugin
}
