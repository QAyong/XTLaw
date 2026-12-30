// Each thumbnail may decode the same multi-megapixel scan as the page. Give the
// document worker a head start and never enqueue a burst of sidebar renders.
let tail = Promise.resolve()
let resumeAt = 0
export function trackDocumentScroll(signal: AbortSignal) {
  document.addEventListener('scroll', (event) => {
    if (event.target instanceof Element && event.target.classList.contains('pdf-scroll'))
      resumeAt = performance.now() + 300
  }, { capture: true, passive: true, signal })
}

export function queueThumbnail(cancelled: () => boolean, render: () => Promise<void>) {
  const earliest = performance.now() + 350
  const task = tail.then(async () => {
    while (!cancelled()) {
      const wait = Math.max(earliest, resumeAt) - performance.now()
      if (wait <= 0)
        return render()
      await new Promise(resolve => setTimeout(resolve, wait))
    }
  })
  tail = task.catch(() => {})
  return task
}
