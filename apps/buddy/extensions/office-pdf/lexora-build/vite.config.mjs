import path from 'node:path'
import process from 'node:process'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const here = import.meta.dirname
const shim = name => path.join(here, 'shims', name)
const pdfFile = (...parts) => path.join('apps', 'pdf', 'src', ...parts)

// Source edits. Each one is pinned to the upstream commit checked in build.mjs: the build fails when the text is not found,
// so a new upstream version is reviewed instead of silently producing a different editor.
const edits = {
  [pdfFile('renderer', 'App.tsx')]: [
    // The plugin already owns a complete immutable snapshot. Keep one independent copy for pdf.js transfer.
    ['const bytes = await readFileBytes(window.pdfApi, path)', 'const bytes = new Uint8Array(await window.pdfApi.readFile(path))'],
    // Start the next scan before it enters the viewport. Leave thumbnails behind the document in the render queue.
    ['\'800px 0px\'', '\'1800px 0px\''],
    // Scroll used to recompute every preceding row's geometry for every row at each event.
    [`  const rowTop = useCallback(
    (rowIdx: number) => {
      let y = PAGE_GAP
      for (let i = 0; i < rowIdx; i++) y += rowSize(rows[i]!).height * scale + PAGE_GAP
      return y
    },
    [rows, rowSize, scale],
  )`, `  const rowTop = useMemo(() => {
    const offsets = [PAGE_GAP]
    for (const row of rows) offsets.push(offsets[offsets.length - 1]! + rowSize(row).height * scale + PAGE_GAP)
    return (index: number) => offsets[index] ?? PAGE_GAP
  }, [rows, rowSize, scale])`],
    // pdf.js runs in a worker the host starts (entry.ts sets GlobalWorkerOptions.workerPort), not from a URL.
    ['import workerUrl from \'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url\'\n', ''],
    ['GlobalWorkerOptions.workerSrc = workerUrl\n', ''],
    // The plugin has no printing and no Office conversion (both go through the main process). The entries are tagged here and
    // hidden by pdf-overrides.css; the print shortcut is dropped so the dialog cannot be reached from the keyboard.
    // eslint-disable-next-line no-template-curly-in-string
    ['data-tip={`${t(\'print\')} (${platformShortcuts(\'⌘P\')})`}', 'data-lexora-hidden="" data-tip={`${t(\'print\')} (${platformShortcuts(\'⌘P\')})`}'],
    ['<div className="rb-drop-wrap" ref={convertWrapRef}>', '<div className="rb-drop-wrap" data-lexora-hidden="" ref={convertWrapRef}>'],
    // The "Ask AI" button of the selection bar is hidden; its place holds the quote button that selection-quote.js adds to this slot.
    ['                <button\n                  type="button"\n                  className="pdf-sel-ask"', '                <span className="lexora-quote-slot" />\n                <button\n                  type="button"\n                  className="pdf-sel-ask"'],
    // Permanent redaction and certificate signing need the main process and the system certificate store.
    ['data-tip={t(\'redactHint\')}', 'data-lexora-hidden="" data-tip={t(\'redactHint\')}'],
    ['data-tip={t(\'certSignHint\')}', 'data-lexora-hidden="" data-tip={t(\'certSignHint\')}'],
    // eslint-disable-next-line no-template-curly-in-string
    ['className={`rb-big${sidebar === \'compare\' ? \' active\' : \'\'}`}', 'data-lexora-hidden="" className={`rb-big${sidebar === \'compare\' ? \' active\' : \'\'}`}'],
    // eslint-disable-next-line no-template-curly-in-string
    ['className={`rb-big${sidebar === \'attachments\' ? \' active\' : \'\'}`}', 'data-lexora-hidden="" className={`rb-big${sidebar === \'attachments\' ? \' active\' : \'\'}`}'],
    // eslint-disable-next-line no-template-curly-in-string
    ['key={tool}\n                      className={`rb-big${drawTool === tool ? \' active\' : \'\'}`}\n                      disabled={readOnly}', 'key={tool}\n                      className={`rb-big${drawTool === tool ? \' active\' : \'\'}`}\n                      data-lexora-hidden={tool === \'measure\' ? \'\' : undefined}\n                      disabled={readOnly}'],
    ['data-tip={t(\'reduceHint\')}', 'data-lexora-hidden="" data-tip={t(\'reduceHint\')}'],
    ['data-tip={t(\'batesHint\')}', 'data-lexora-hidden="" data-tip={t(\'batesHint\')}'],
    ['{ocrRun && (\n              <div className="pdf-toast pdf-toast-notice" role="status">', '{ocrRun && (\n              <div className="pdf-toast pdf-toast-notice" data-lexora-hidden="" role="status">'],
    ['} else if (k === \'p\' && !e.shiftKey) {\n          e.preventDefault()\n          print.openPrintDlg()\n', '} else if (k === \'p\' && !e.shiftKey) {\n          e.preventDefault()\n'],
  ],
  [pdfFile('renderer', 'PdfThumb.tsx')]: [
    // During fast scrolling the sidebar follows the selected page. Let transient thumbnails cancel before decoding scans.
    ['import { Fragment,', 'import { queueThumbnail } from "../../../../lexora-build-pdf/shims/thumbnail-queue"\nimport { Fragment,'],
    ['    const renderSettled = (async () => {', '    const renderSettled = queueThumbnail(() => disposed, async () => {'],
    ['    })()\n    renderSettledRef.current', '    })\n    renderSettledRef.current'],
  ],
  [pdfFile('renderer', 'PdfPage.tsx')]: [
    // Release backing stores immediately on scroll-out. Keep the old bitmap on in-place zoom/save until swap.
    ['      holder.replaceChildren()', '      for (const canvas of holder.querySelectorAll("canvas")) canvas.width = 0\n      holder.replaceChildren()'],
    ['    let renderTask: RenderTask | null = null', '    let textLayer: TextLayer | undefined\n    let renderTask: RenderTask | null = null'],
    ['const textLayer = new TextLayer(', 'textLayer = new TextLayer('],
    ['      renderTask?.cancel()', '      renderTask?.cancel()\n      textLayer?.cancel()'],
  ],
  [pdfFile('renderer', 'form-catalog.ts')]: [
    // Search for the first delimiter in native code instead of looping over every byte of each scan in JS.
    ['let index = 0; index <= bytes.length - marker.length; index++', 'let index = bytes.indexOf(0x2f); index >= 0 && index <= bytes.length - marker.length; index = bytes.indexOf(0x2f, index + 1)'],
  ],
  [pdfFile('renderer', 'view-config.ts')]: [
    // A 48 MP canvas alone consumes 192 MB before compositor copies. Bound deep zoom on high-DPI displays.
    ['MAX_PAGE_RENDER_PIXELS = 48_000_000', 'MAX_PAGE_RENDER_PIXELS = 12_000_000'],
    // cmaps, standard fonts and pdf.js wasm sit next to the bundle, not next to the page.
    ['new URL(\'pdfjs/\', document.baseURI).href', 'new URL(\'../pdfjs/\', import.meta.url).href'],
  ],
}

function sourceEdits() {
  const pending = new Map(Object.entries(edits).map(([name, list]) => [path.resolve(name), list]))
  const applied = new Set()
  return {
    name: 'lexora-source-edits',
    enforce: 'pre',
    transform(code, id) {
      const file = path.resolve(id.split('?')[0])
      const list = pending.get(file)
      if (!list)
        return null
      applied.add(file)
      let text = code.replaceAll('\r\n', '\n')
      for (const [from, to] of list) {
        if (!text.includes(from))
          throw new Error(`The upstream ${path.basename(file)} no longer contains the text shims/ and vite.config.mjs expect: ${from.slice(0, 70)}`)
        text = text.replace(from, to)
      }
      return text
    },
    buildEnd() {
      for (const file of pending.keys()) {
        if (!applied.has(file))
          throw new Error(`${path.basename(file)} was never loaded, so its source edits were not applied`)
      }
    },
  }
}

// The renderer imports the save/edit code that runs in the Electron main process upstream. It runs in the page here, with
// the few Node and Electron entry points it touches replaced by shims/runtime.ts.
const runtime = shim('runtime.ts')
const mainShims = new Set(['./font-locate', './wasm-path', './atomic-write'])
function mainRuntime() {
  return {
    name: 'lexora-main-runtime',
    enforce: 'pre',
    resolveId(source, importer) {
      if (importer && mainShims.has(source) && path.resolve(importer).includes(path.join('apps', 'pdf', 'src', 'main')))
        return runtime
      return null
    },
  }
}

export default defineConfig({
  root: here,
  base: './',
  plugins: [mainRuntime(), sourceEdits(), react()],
  define: { 'process.env.NODE_ENV': '"production"', 'process.platform': '"browser"', 'process.env': '{}' },
  resolve: {
    alias: [
      { find: /^electron$/, replacement: runtime },
      // Node's Buffer is not in a page; the checkout carries the npm package of the same API (build.mjs installs it).
      { find: /^node:buffer$/, replacement: path.resolve(here, '..', 'node_modules', 'buffer', 'index.js') },
      { find: /^node:fs(\/promises)?$/, replacement: runtime },
      { find: /^node:crypto$/, replacement: shim('crypto.ts') },
      { find: /^node:(path|url|module|os|zlib|tls|child_process|stream\/promises)$/, replacement: shim('node-unavailable.ts') },
    ],
  },
  build: {
    outDir: process.env.PDF_OUT ?? path.join(here, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    modulePreload: false,
    chunkSizeWarningLimit: 16384,
    rollupOptions: {
      input: path.join(here, 'entry.ts'),
      preserveEntrySignatures: 'strict',
      output: {
        entryFileNames: 'editor.js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: info => (info.names?.[0]?.endsWith('.css') ? 'editor.css' : 'assets/[name]-[hash][extname]'),
      },
    },
  },
})
