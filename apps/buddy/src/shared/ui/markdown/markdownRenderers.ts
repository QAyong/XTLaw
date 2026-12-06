import { setCustomComponents, setMermaidLoader } from 'markstream-vue'
import DesktopMarkdownCodeBlock from './DesktopMarkdownCodeBlock.vue'
import DesktopMarkdownImage from './DesktopMarkdownImage.vue'
import DesktopMermaidBlock from './DesktopMermaidBlock.vue'
import { loadDesktopMermaid } from './mermaidLoader'
import SafeMarkdownHtmlBlock from './SafeMarkdownHtmlBlock.vue'
import SafeMarkdownHtmlInline from './SafeMarkdownHtmlInline.vue'

export const markdownCustomId = 'lexora-markdown'

setCustomComponents(markdownCustomId, {
  code_block: DesktopMarkdownCodeBlock,
  image: DesktopMarkdownImage,
  mermaid: DesktopMermaidBlock,
  html_block: SafeMarkdownHtmlBlock,
  html_inline: SafeMarkdownHtmlInline,
})
setMermaidLoader(loadDesktopMermaid)
