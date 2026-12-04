import type { Ref } from 'vue'
import type { ConversationCanvasDirection, ConversationCanvasNode } from '../../model/canvas/conversationCanvasLayout'
import type { ConversationCanvasData } from './conversationCanvasContext'
import { Graph, Snapline } from '@antv/x6'
import { register } from '@antv/x6-vue-shape'
import { useResizeObserver } from '@vueuse/core'
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { conversationCanvasConnection } from '../../model/canvas/conversationCanvasConnections'
import { createCanvasInteraction, resolveCanvasSimplifiedMode } from '../../model/canvas/conversationCanvasInteraction'
import { conversationNodeSize, layoutConversationCanvas } from '../../model/canvas/conversationCanvasLayout'
import { createConversationMinimap } from './conversationCanvasMinimap'
import ConversationMessageNode from './ConversationMessageNode.vue'

register({ shape: 'buddy-conversation-message', component: ConversationMessageNode, width: 304, height: 180 })

export function useConversationCanvas(options: {
  container: Readonly<Ref<HTMLElement | null>>
  controls: Readonly<Ref<HTMLElement | null>>
  nodes: Readonly<Ref<readonly ConversationCanvasNode[]>>
  conversationId: Readonly<Ref<string | null>>
  direction: Readonly<Ref<ConversationCanvasDirection>>
  minimapContainer: Readonly<Ref<HTMLElement | null>>
  minimapVisible: Readonly<Ref<boolean>>
  active: Readonly<Ref<boolean>>
  canMutate: Readonly<Ref<boolean>>
  canActivate: Readonly<Ref<boolean>>
  bottomInset?: Readonly<Ref<number>>
}) {
  const graph = shallowRef<Graph | null>(null)
  const zoom = shallowRef(100)
  const simplified = shallowRef(false)
  const interacting = shallowRef(false)
  const viewportByScope = new Map<string, { tx: number, ty: number, scale: number }>()
  const manualPositions = new Map<string, { x: number, y: number }>()
  const nodeData = new Map<string, ConversationCanvasData>()
  const messageSignatures = new WeakMap<ConversationCanvasNode, string>()
  const edgeStyles = new Map<string, string>()
  const messagesById = computed(() => new Map(options.nodes.value.map(node => [node.id, node])))
  const structure = computed(() => JSON.stringify(options.nodes.value.map(node => [node.id, node.parentId, node.kind])))
  let minimap: ReturnType<typeof createConversationMinimap> | null = null
  let layoutDirty = true
  let presentationDirty = true
  let frame = 0
  let scope = ''
  let applying = false
  let needsFit = true
  let lastViewport: { width: number, height: number } | undefined
  let preferReadableScale = false
  let focusAfterUpdate: string | null = null
  let zoomFrame = 0
  let placingViewport = false
  let inputSurface: HTMLElement | null = null
  let pointerId: number | null = null
  const interaction = createCanvasInteraction({
    getNodeCount: () => graph.value?.getNodes().length ?? 0,
    disableCulling: () => graph.value?.disableVirtualRender(),
    enableCulling: () => graph.value?.enableVirtualRender(),
    onStart: () => {
      interacting.value = true
      cancelAnimationFrame(frame)
      frame = 0
      minimap?.setInteractionActive(true)
    },
    onEnd: () => {
      interacting.value = false
      updateStableRendering()
      // Queue presentation first so the minimap fits the latest geometry once.
      schedule()
      minimap?.setInteractionActive(false)
    },
  })

  function updateStableRendering(reset = false) {
    if (graph.value && !interaction.active)
      simplified.value = resolveCanvasSimplifiedMode(reset ? false : simplified.value, graph.value.zoom())
  }

  function placeViewport(update: () => void) {
    placingViewport = true
    try {
      update()
    }
    finally {
      placingViewport = false
    }
  }

  function interact(update: () => void) {
    if (!graph.value || !options.active.value)
      return
    interaction.touch()
    update()
  }

  function isCanvasInput(event: Event) {
    const target = event.target
    return target instanceof Node && (options.container.value?.contains(target) || options.minimapContainer.value?.contains(target))
  }

  function onWheel(event: WheelEvent) {
    if (options.active.value && isCanvasInput(event))
      interaction.touch()
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 || !options.active.value || !isCanvasInput(event))
      return
    pointerId = event.pointerId
    interaction.hold()
  }

  function onPointerEnd(event: PointerEvent) {
    if (event.pointerId !== pointerId)
      return
    pointerId = null
    interaction.release()
  }

  function finishInteraction() {
    pointerId = null
    interaction.finish()
  }

  function fit() {
    const value = graph.value
    if (!value || !options.container.value?.clientWidth || !value.getNodes().length)
      return
    syncSize(value)
    placeContent(value, value.getContentArea({ useCellGeometry: true }), 1)
    needsFit = false
  }

  function placeContent(value: Graph, bounds: { x: number, y: number, width: number, height: number }, maximumScale: number) {
    const container = options.container.value!.parentElement!.getBoundingClientRect()
    const controls = options.controls.value?.getBoundingClientRect()
    const right = controls ? controls.right - container.left + 24 : 32
    const below = controls ? controls.bottom - container.top + 24 : 32
    const bottom = bottomClearance(container.height)
    const areas = [
      { x: right, y: 32, width: Math.max(80, container.width - right - 32), height: Math.max(80, container.height - 32 - bottom) },
      { x: 32, y: below, width: Math.max(80, container.width - 64), height: Math.max(80, container.height - below - bottom) },
    ]
    const scaleFor = (area: typeof areas[number]) => Math.min(area.width / bounds.width, area.height / bounds.height)
    const area = areas.reduce((best, area) => scaleFor(area) > scaleFor(best) ? area : best)
    const scale = Math.max(0.2, Math.min(maximumScale, scaleFor(area)))
    const center = (start: number, extent: number, size: number, preferred: number) => size > extent
      ? start + extent / 2
      : Math.min(start + extent - size / 2, Math.max(start + size / 2, preferred))
    const preferredCenterY = (container.height - bottom + 32) / 2
    placeViewport(() => {
      value.zoomTo(scale)
      value.positionPoint(
        { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
        center(area.x, area.width, bounds.width * scale, container.width / 2),
        center(area.y, area.height, bounds.height * scale, preferredCenterY),
      )
    })
  }

  function bottomClearance(height: number) {
    const inset = options.bottomInset?.value ?? 0
    return inset > 0 ? Math.min(Math.max(32, height * 0.45), inset + 20) : 32
  }

  function syncSize(value: Graph) {
    const container = options.container.value?.parentElement
    if (container?.clientWidth && container.clientHeight
      && (value.options.width !== container.clientWidth || value.options.height !== container.clientHeight)) {
      value.resize(container.clientWidth, container.clientHeight)
    }
  }

  function focus(id: string) {
    focusAfterUpdate = id
    schedule()
  }

  function updateEdge(id: string) {
    const value = graph.value!
    const edge = value.getCellById(id)
    if (!edge?.isEdge())
      return
    const source = edge.getSourceNode()
    const target = edge.getTargetNode()
    // While presentation is deferred, connect the geometry actually on screen.
    const sourceMessage = source && (interaction.active ? nodeData.get(source.id)?.message : messagesById.value.get(source.id))
    const targetMessage = target && (interaction.active ? nodeData.get(target.id)?.message : messagesById.value.get(target.id))
    if (!source || !target || !sourceMessage || !targetMessage)
      return
    const connection = conversationCanvasConnection(
      { message: sourceMessage, position: source.position() },
      { message: targetMessage, position: target.position() },
      options.direction.value,
    )
    edge.setSource({ cell: source.id, anchor: { name: 'topLeft', args: { dx: connection.sourceAnchor.x, dy: connection.sourceAnchor.y } }, connectionPoint: 'anchor' })
    edge.setTarget({ cell: target.id, anchor: { name: 'topLeft', args: { dx: connection.targetAnchor.x, dy: connection.targetAnchor.y } }, connectionPoint: 'anchor' })
    edge.setVertices(connection.vertices)
  }

  function syncLayout(value: Graph) {
    const positions = layoutConversationCanvas(options.nodes.value, options.direction.value)
    const ids = new Set(options.nodes.value.map(node => node.id))
    const desired = new Set(ids)
    for (const message of options.nodes.value) {
      const position = positions.get(message.id)!
      let node = value.getCellById(message.id)
      if (!node) {
        const data = createNodeData(message)
        node = value.addNode({ id: message.id, shape: 'buddy-conversation-message', ...position, data, attrs: { fo: { overflow: 'visible' } }, zIndex: 1 })
        nodeData.set(message.id, data)
      }
      if (node.isNode()) {
        const location = manualPositions.get(message.id) ?? position
        if (node.position().x !== location.x || node.position().y !== location.y)
          node.position(location.x, location.y)
        if (node.size().width !== position.width || node.size().height !== position.height)
          node.resize(position.width, position.height)
      }
    }
    for (const message of options.nodes.value) {
      if (!message.parentId || !ids.has(message.parentId))
        continue
      const id = `edge:${message.parentId}:${message.id}`
      desired.add(id)
      const edge = value.getCellById(id) ?? value.addEdge({ id, source: message.parentId, target: message.id, connector: { name: 'rounded', args: { radius: 16 } }, zIndex: 0 })
      if (!edge.isEdge())
        continue
      updateEdge(id)
    }
    for (const cell of value.getCells()) {
      if (!desired.has(cell.id)) {
        value.removeCell(cell)
        nodeData.delete(cell.id)
        edgeStyles.delete(cell.id)
        manualPositions.delete(cell.id)
      }
    }
  }

  function createNodeData(message: ConversationCanvasNode): ConversationCanvasData {
    return {
      message,
      direction: options.direction.value,
      canMutate: options.canMutate.value,
      canActivate: options.canActivate.value,
    }
  }

  function messageSignature(message: ConversationCanvasNode) {
    let signature = messageSignatures.get(message)
    if (signature === undefined) {
      signature = JSON.stringify(message)
      messageSignatures.set(message, signature)
    }
    return signature
  }

  function sameData(previous: ConversationCanvasData | undefined, next: ConversationCanvasData) {
    return previous && previous.direction === next.direction && previous.canMutate === next.canMutate && previous.canActivate === next.canActivate
      && (previous.message === next.message || messageSignature(previous.message) === messageSignature(next.message))
  }

  function syncPresentation(value: Graph) {
    const byId = new Map(options.nodes.value.map(node => [node.id, node]))
    for (const message of options.nodes.value) {
      const data = createNodeData(message)
      if (!sameData(nodeData.get(message.id), data))
        value.getCellById(message.id)?.setData(data, { overwrite: true })
      nodeData.set(message.id, data)
      const parent = message.parentId ? byId.get(message.parentId) : null
      if (!parent)
        continue
      const id = `edge:${parent.id}:${message.id}`
      const edge = value.getCellById(id)
      if (!edge?.isEdge())
        continue
      const style = `${message.active}:${message.kind}`
      if (edgeStyles.get(id) !== style) {
        edge.attr('line', {
          stroke: message.active ? 'var(--buddy-accent-border)' : 'var(--buddy-border-strong)',
          strokeWidth: message.active ? 2 : 1.5,
          strokeDasharray: message.kind === 'draft' ? '5 5' : '',
          targetMarker: { name: 'block', width: 5, height: 4 },
        })
        edgeStyles.set(id, style)
      }
    }
  }

  function sync() {
    frame = 0
    const value = graph.value
    if (!value || !options.active.value || interaction.active)
      return
    const nextScope = `${options.conversationId.value}:${options.direction.value}`
    const switched = scope !== nextScope
    const changingConversation = !scope.startsWith(`${options.conversationId.value}:`)
    if (switched) {
      if (scope)
        viewportByScope.set(scope, { ...value.translate(), scale: value.zoom() })
      manualPositions.clear()
      focusAfterUpdate = null
      scope = nextScope
      layoutDirty = true
    }
    applying = true
    try {
      value.batchUpdate('conversation', () => {
        if (layoutDirty)
          syncLayout(value)
        if (presentationDirty || layoutDirty) {
          for (const message of options.nodes.value) {
            const cell = value.getCellById(message.id)
            const size = conversationNodeSize(message)
            if (cell?.isNode() && (cell.size().width !== size.width || cell.size().height !== size.height)) {
              cell.resize(size.width, size.height)
              minimap?.refresh()
              for (const edge of value.getConnectedEdges(cell)) updateEdge(edge.id)
            }
          }
          syncPresentation(value)
        }
      })
      if (layoutDirty)
        minimap?.refresh()
      layoutDirty = false
      presentationDirty = false
    }
    finally {
      applying = false
    }
    if (switched) {
      const saved = viewportByScope.get(scope)
      if (saved) {
        placeViewport(() => {
          value.zoomTo(saved.scale)
          value.translate(saved.tx, saved.ty)
        })
        needsFit = false
      }
      else {
        needsFit = true
        preferReadableScale = changingConversation
      }
    }
    const container = options.container.value?.parentElement
    if (container?.clientWidth && container.clientHeight) {
      const viewport = { width: container.clientWidth, height: container.clientHeight - bottomClearance(container.clientHeight) }
      // Fit again when the usable area shrinks, including when the floating input grows.
      if (lastViewport && (viewport.width < lastViewport.width - 1 || viewport.height < lastViewport.height - 1)) {
        needsFit = true
        preferReadableScale = false
      }
      lastViewport = viewport
    }
    if (needsFit) {
      fit()
      if (preferReadableScale && value.zoom() < 0.7) {
        placeViewport(() => value.zoomTo(0.8))
        const head = options.nodes.value.findLast(node => node.active)
        if (head)
          focus(head.id)
      }
    }
    preferReadableScale = false
    syncMinimap()
    if (focusAfterUpdate) {
      const focused = value.getCellById(focusAfterUpdate)
      if (focused) {
        syncSize(value)
        placeContent(value, focused.getBBox(), value.zoom())
        focusAfterUpdate = null
      }
    }
    updateStableRendering(switched)
  }

  function schedule() {
    if (!frame && options.active.value && !interaction.active)
      frame = requestAnimationFrame(sync)
  }

  function scheduleLayout() {
    layoutDirty = true
    schedule()
  }

  function schedulePresentation() {
    presentationDirty = true
    schedule()
  }

  onMounted(() => {
    const value = new Graph({
      container: options.container.value!,
      autoResize: true,
      virtual: true,
      background: { color: 'transparent' },
      grid: { visible: true, size: 20, args: { color: '#a2a2a226', thickness: 1 } },
      panning: { enabled: true, eventTypes: ['leftMouseDown', 'mouseWheel', 'mouseWheelDown'] },
      mousewheel: { enabled: true, modifiers: 'ctrl', minScale: 0.2, maxScale: 1.8, zoomAtMousePosition: true },
      scaling: { min: 0.2, max: 1.8 },
      preventDefaultMouseDown: false,
      interacting: {
        nodeMovable: true,
        edgeMovable: false,
        edgeLabelMovable: false,
        arrowheadMovable: false,
        vertexAddable: false,
        vertexMovable: false,
        vertexDeletable: false,
        magnetConnectable: false,
      },
      connecting: { allowBlank: false, allowLoop: false, allowNode: false, allowEdge: false, allowPort: false },
    })
    graph.value = value
    const onViewportChange = () => {
      if (!placingViewport && !applying && options.active.value)
        interaction.touch()
      if (!zoomFrame) {
        zoomFrame = requestAnimationFrame(() => {
          zoomFrame = 0
          zoom.value = Math.round(value.zoom() * 100)
        })
      }
    }
    value.on('scale', onViewportChange)
    value.on('translate', onViewportChange)
    // Capture input before X6's throttled culling listener sees the transform.
    inputSurface = options.container.value!.parentElement
    inputSurface?.addEventListener('wheel', onWheel, { capture: true, passive: true })
    inputSurface?.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerEnd, true)
    window.addEventListener('pointercancel', onPointerEnd, true)
    window.addEventListener('blur', finishInteraction)
    value.use(new Snapline({ enabled: true, tolerance: 8 }))
    syncMinimap()
    value.on('node:change:position', ({ node }) => {
      if (applying)
        return
      manualPositions.set(node.id, node.position())
      for (const edge of value.getConnectedEdges(node)) updateEdge(edge.id)
      minimap?.refresh()
    })
    sync()
  })
  watch(structure, scheduleLayout, { flush: 'post' })
  watch([options.conversationId, options.direction], () => {
    finishInteraction()
    scheduleLayout()
  }, { flush: 'sync' })
  watch(options.nodes, schedulePresentation, { flush: 'post' })
  // Permission changes must not wait behind a long held pointer interaction.
  watch([options.canMutate, options.canActivate], () => {
    finishInteraction()
    schedulePresentation()
  }, { flush: 'sync' })
  function syncMinimap() {
    const value = graph.value
    if (!value)
      return
    if (options.active.value && options.minimapVisible.value && options.minimapContainer.value?.clientWidth && options.container.value?.clientWidth && !minimap) {
      minimap = createConversationMinimap(options.minimapContainer.value)
      minimap.setInteractionActive(interaction.active)
      value.use(minimap)
    }
    else if ((!options.active.value || !options.minimapVisible.value) && minimap) {
      value.disposePlugins(['minimap'])
      minimap = null
    }
  }
  watch([options.minimapVisible, options.active], () => {
    if (!options.active.value) {
      finishInteraction()
      cancelAnimationFrame(frame)
      frame = 0
    }
    if (!options.active.value || !options.minimapVisible.value)
      syncMinimap()
    if (options.active.value)
      schedule()
  }, { flush: 'sync' })
  useResizeObserver(options.container, schedule)
  watch(() => options.bottomInset?.value, schedule, { flush: 'post' })
  onBeforeUnmount(() => {
    inputSurface?.removeEventListener('wheel', onWheel, true)
    inputSurface?.removeEventListener('pointerdown', onPointerDown, true)
    window.removeEventListener('pointerup', onPointerEnd, true)
    window.removeEventListener('pointercancel', onPointerEnd, true)
    window.removeEventListener('blur', finishInteraction)
    interaction.dispose()
    interacting.value = false
    cancelAnimationFrame(frame)
    cancelAnimationFrame(zoomFrame)
    graph.value?.dispose()
    graph.value = null
  })

  return {
    zoom,
    simplified,
    interacting,
    fit: () => interact(fit),
    focus,
    resetZoom: () => interact(() => graph.value?.zoomTo(1)),
    zoomBy: (delta: number) => interact(() => graph.value?.zoom(delta)),
    resetLayout: () => {
      finishInteraction()
      manualPositions.clear()

      needsFit = true
      preferReadableScale = false

      scheduleLayout()
    },
  }
}
