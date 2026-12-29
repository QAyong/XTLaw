<script setup lang="ts">
import type { BuddyLocale } from '@/i18n/buddyI18n'
import DesktopMarkdownContent from '@/shared/ui/markdown/DesktopMarkdownContent.vue'
import { useChatContent, useChatImageResolver } from './chatContentContext'

defineProps<{
  language: BuddyLocale
  text: string
}>()

const actions = useChatContent()
const resolveImage = useChatImageResolver()

function handleMarkdownLink(href: string) {
  actions.previewFile(href)
}
</script>

<template>
  <DesktopMarkdownContent
    class="buddy-chat-narration-body"
    :content="text"
    :language="language"
    :write-clipboard-text="actions.writeClipboardText"
    :open-web-link="actions.openWebLink"
    :file-link-menu="actions.fileLinkMenu"
    :web-link-menu="actions.webLinkMenu"
    :resolve-image="resolveImage"
    :on-link-error="actions.onLinkError"
    @open-link="handleMarkdownLink"
  />
</template>

<style scoped lang="scss">
.buddy-chat-narration-body {
  color: var(--buddy-text-primary);
  --buddy-chat-final-font-size: 14px;
  --buddy-chat-final-line-height: 1.6;
  --buddy-chat-final-heading-font-size: 14px;

  // Keep top-level lists on the same rhythm across Markdown's mobile breakpoint.
  :deep(.buddy-chat-markdown > .node-slot .node-content > ul.list-disc) {
    margin-block: var(--ms-flow-list-y);
  }

  :deep(.buddy-chat-markdown > .node-slot:first-of-type .node-content > :is(ul, ol):first-child),
  :deep(.buddy-chat-markdown > .node-slot:first-of-type .node-content > :is(ul, ol):first-child > li:first-child) {
    margin-top: 0;
  }

  :deep(.buddy-chat-markdown > .node-slot:last-of-type .node-content > :is(ul, ol):last-child),
  :deep(.buddy-chat-markdown > .node-slot:last-of-type .node-content > :is(ul, ol):last-child > li:last-child) {
    margin-bottom: 0;
  }
}
</style>
