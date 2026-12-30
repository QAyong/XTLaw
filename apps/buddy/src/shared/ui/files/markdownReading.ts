import type { CrepeLocale } from '@milkdown/crepe'
import type { EditorView as ProseMirrorView } from '@milkdown/kit/prose/view'
import type { MarkdownImageResolver } from '@/shared/ui/markdown/markdownImage'
import { EditorView } from '@codemirror/view'
import { Crepe, CrepeFeature } from '@milkdown/crepe'
import { setCodeMirrorTheme } from '@milkdown/crepe/feature/code-mirror'
import { editorViewCtx } from '@milkdown/kit/core'
import { NodeSelection, Plugin, TextSelection } from '@milkdown/kit/prose/state'
import { CellSelection } from '@milkdown/kit/prose/tables'
import { $prose } from '@milkdown/kit/utils'
import { normalizeMarkdownImage, remoteMarkdownImageUrl } from '@/shared/ui/markdown/markdownImage'
import '@milkdown/crepe/theme/common/style.css'
import './markdownReading.scss'

const tableMenuIcon = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><circle cx="3" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="13" cy="8" r="1.4"/></svg>'

const chinese: Partial<CrepeLocale> = {
  'common.confirm': '确定',
  'format.bold': '加粗',
  'format.italic': '斜体',
  'format.strikethrough': '删除线',
  'format.inlineCode': '行内代码',
  'format.inlineMath': '行内公式',
  'format.link': '链接',
  'format.footnote': '脚注',
  'block.heading1': '一级标题',
  'block.heading2': '二级标题',
  'block.heading3': '三级标题',
  'block.heading4': '四级标题',
  'block.heading5': '五级标题',
  'block.heading6': '六级标题',
  'block.quote': '引用',
  'block.divider': '分隔线',
  'block.image': '图片',
  'block.table': '表格',
  'block.frontmatter': '文档元数据',
  'slashMenu.textGroup': '文本',
  'slashMenu.listGroup': '列表',
  'slashMenu.advancedGroup': '高级',
  'slashMenu.text': '正文',
  'slashMenu.bulletList': '无序列表',
  'slashMenu.orderedList': '有序列表',
  'slashMenu.taskList': '任务列表',
  'slashMenu.codeBlock': '代码块',
  'slashMenu.math': '公式',
  'blockHandle.add': '插入',
  'link.placeholder': '粘贴链接',
  'link.copy': '复制链接',
  'link.edit': '编辑链接',
  'link.remove': '取消链接',
  'image.upload': '插入图片',
  'image.uploadFile': '选择图片',
  'image.pasteLink': '或输入图片路径',
  'image.caption': '图片说明',
  'code.searchLanguage': '搜索语言',
  'code.noResult': '无结果',
  'code.noLanguage': '文本',
  'code.copy': '复制',
  'code.edit': '编辑',
  'code.hide': '隐藏',
  'code.preview': '预览',
  'table.addRow': '添加行',
  'table.addColumn': '添加列',
  'table.deleteRow': '删除行',
  'table.deleteColumn': '删除列',
  'table.alignLeft': '左对齐',
  'table.alignCenter': '居中',
  'table.alignRight': '右对齐',
}

// Read document offsets rather than concatenating highlighted spans and line widgets.
export function readCodeSelection(content: HTMLElement, range: Range): string | null {
  const view = EditorView.findFromDOM(content)
  if (!view || view.contentDOM !== content || !content.contains(range.commonAncestorContainer))
    return null
  const from = view.posAtDOM(range.startContainer, range.startOffset)
  const to = view.posAtDOM(range.endContainer, range.endOffset)
  return view.state.doc.sliceString(from, to)
}

function selectDivider(view: ProseMirrorView, event: MouseEvent) {
  if (!(event.target instanceof HTMLHRElement) || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || view.composing)
    return false
  const pos = view.posAtDOM(event.target, 0)
  if (view.state.doc.nodeAt(pos)?.type !== view.state.schema.nodes.hr)
    return false
  // Select before GapCursor handles a click on the first divider in a document.
  event.preventDefault()
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)))
  view.focus()
  return true
}

function handleBlockBackspace(view: ProseMirrorView, event: KeyboardEvent) {
  if (event.key !== 'Backspace' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || event.keyCode === 229 || view.composing || !view.editable)
    return false
  const { doc, schema, selection, tr } = view.state
  const { hr, code_block: code } = schema.nodes
  if (selection instanceof NodeSelection && (selection.node.type === hr || selection.node.type === code)) {
    tr.delete(selection.from, selection.to)
  }
  else {
    const cursor = selection instanceof TextSelection && selection.$cursor
    if (!cursor || cursor.parentOffset || cursor.parent.type !== schema.nodes.paragraph)
      return false
    const boundary = doc.resolve(cursor.before())
    const block = boundary.nodeBefore
    if (!block || (block.type !== hr && block.type !== code))
      return false
    const from = boundary.pos - block.nodeSize
    // A normal join would pull the next paragraph into CodeMirror.
    if (block.type === code && block.content.size)
      tr.setSelection(NodeSelection.create(doc, from))
    else
      tr.delete(from, boundary.pos)
  }
  view.dispatch(tr.scrollIntoView())
  // Selecting a code node focuses its nested editor. Keep the next key in ProseMirror.
  view.focus()
  return true
}

type CodeMirrorTheme = Parameters<typeof setCodeMirrorTheme>[0]

export function createReadingEditor(root: HTMLElement, options: {
  text: string
  name: string
  language: string
  isDark?: boolean
  resolveImage?: MarkdownImageResolver
  edit: (text: string) => void
}) {
  let source = options.text
  let applying = false
  let dark = options.isDark ?? false
  let darkCodeTheme: CodeMirrorTheme | undefined
  // Crepe defaults CodeMirror to `oneDark`. Light mode drops that extension so
  // `basicSetup`'s `defaultHighlightStyle` and Crepe's light base theme apply.
  const codeTheme = (): CodeMirrorTheme => (dark && darkCodeTheme ? darkCodeTheme : [])
  const crepe = new Crepe({
    root,
    ariaLabel: options.name,
    defaultValue: source,
    preserveSource: true,
    locale: options.language === 'zh-CN' ? chinese : {},
    features: {
      [CrepeFeature.Placeholder]: false,
      [CrepeFeature.Toolbar]: false,
      [CrepeFeature.BlockEdit]: false,
    },
    featureConfigs: {
      // A virtual caret prepends a DOM node, toggling the first block's :first-child margin on selection.
      [CrepeFeature.Cursor]: { virtual: false },
      [CrepeFeature.ListItem]: {
        orderedListMarkers: ['decimal'],
        checkBoxCheckedIcon: '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12 3 3 5-6" fill="none" stroke="var(--buddy-surface-base)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        checkBoxUncheckedIcon: '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
      },
      [CrepeFeature.Table]: {
        selectCellOnClick: false,
        colDragHandleIcon: tableMenuIcon,
        rowDragHandleIcon: tableMenuIcon,
      },
      [CrepeFeature.ImageBlock]: {
        resizable: false,
        blockUploadPlaceholderText: options.language === 'zh-CN' ? '图片路径或 HTTPS 链接' : 'Image path or HTTPS URL',
        inlineUploadPlaceholderText: options.language === 'zh-CN' ? '图片路径或 HTTPS 链接' : 'Image path or HTTPS URL',
        proxyDomURL(url) {
          const resolve = (value: Awaited<ReturnType<MarkdownImageResolver>>) => {
            const result = normalizeMarkdownImage(value)
            if (result.kind === 'local')
              return result.src
            return result.kind === 'default' ? remoteMarkdownImageUrl(url) ?? '' : ''
          }
          const value = options.resolveImage?.(url) ?? null
          return value instanceof Promise ? value.then(resolve, () => '') : resolve(value)
        },
      },
    },
  })
  // Feature configs run first in registration order, so the default dark theme
  // is already injected when this runs and can be reused across mode switches.
  crepe.editor.config((ctx) => {
    if (!ctx.isInjected('CodeMirrorThemeCtx'))
      return
    darkCodeTheme = ctx.get<CodeMirrorTheme, 'CodeMirrorThemeCtx'>('CodeMirrorThemeCtx')
    setCodeMirrorTheme(codeTheme())(ctx)
  })
  crepe.editor.use($prose(() => new Plugin({
    props: {
      handleKeyDown: handleBlockBackspace,
      handleDOMEvents: { mousedown: selectDivider },
    },
  })))
  // The debounced markdownUpdated event can arrive after a save or mode switch.
  // Publish document transactions immediately, ignoring selection and host updates.
  crepe.editor.use($prose(() => new Plugin({
    props: { attributes: { 'data-markdown-quote-root': '' } },
    view: () => ({
      update(view, previous) {
        if (applying || previous.doc === view.state.doc)
          return
        const markdown = crepe.getMarkdown()
        if (source !== markdown) {
          source = markdown
          options.edit(markdown)
        }
      },
    }),
  })))
  return {
    crepe,
    readCodeSelection,
    readTableSelection(target: Element) {
      const view = crepe.editor.action(ctx => ctx.get(editorViewCtx))
      const selection = view.state.selection
      // CellSelection can leave only a caret in Chromium. Use the editor's exact
      // rectangle, including empty cells, rather than the bounding text range.
      if (!(selection instanceof CellSelection || (selection instanceof NodeSelection && selection.node.type.spec.tableRole === 'table')))
        return null
      const rows = new Map<number, string[]>()
      let first: Node | null = null
      const wholeTable = selection instanceof NodeSelection || (selection.isRowSelection() && selection.isColSelection())
      let hit = false
      function append(pos: number, text: string) {
        const cell = view.nodeDOM(pos)
        if (!cell)
          return
        first ??= cell
        hit ||= cell.contains(target) || (wholeTable && target.contains(cell))
        const row = view.state.doc.resolve(pos).start()
        const cells = rows.get(row) ?? []
        cells.push(text)
        rows.set(row, cells)
      }
      if (selection instanceof CellSelection) {
        selection.forEachCell((cell, pos) => append(pos, cell.textBetween(0, cell.content.size, '\n', '\n')))
      }
      else {
        selection.node.forEach((row, offset) => {
          row.forEach((cell, inner) => append(selection.from + 2 + offset + inner, cell.textBetween(0, cell.content.size, '\n', '\n')))
        })
      }
      if (!hit || !first)
        return null
      const text = Array.from(rows.values(), cells => cells.join('\t')).join('\n')
      if (!text.trim())
        return null
      const range = root.ownerDocument.createRange()
      range.selectNodeContents(first)
      return { text, range }
    },
    setLanguage(language: string) {
      crepe.setLocale(language === 'zh-CN' ? chinese : {})
    },
    setTheme(isDark: boolean) {
      if (dark === isDark)
        return
      dark = isDark
      crepe.editor.action((ctx) => {
        if (ctx.isInjected('CodeMirrorThemeCtx'))
          setCodeMirrorTheme(codeTheme())(ctx)
      })
    },
    setText(text: string) {
      if (text === source)
        return
      applying = true
      try {
        const composing = crepe.editor.action(ctx => ctx.get(editorViewCtx).composing)
        crepe.setMarkdown(text, { addToHistory: false, origin: 'working-copy' })
        if (!composing && crepe.getMarkdown() !== text)
          return false
        source = text
      }
      finally {
        applying = false
      }
    },
  }
}
