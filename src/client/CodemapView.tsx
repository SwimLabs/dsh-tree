import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ReactFlow,
  useStore,
  ConnectionLineType,
  SmoothStepEdge,
  BaseEdge,
  type SmoothStepEdgeProps,
  Handle,
  Position,
  Panel,
  MarkerType,
  NodeResizeControl,
  useUpdateNodeInternals,
  type SnapGrid,
  type Connection,
  type ReactFlowInstance,
} from '@xyflow/react'
import {
  ArrowLeft,
  ArrowDownUp,
  ArrowLeftRight,
  Plus,
  Minus,
  Network,
  Scan,
  Trash2,
  GitBranch,
  Braces,
  Undo2,
  CornerDownRight,
  SlidersHorizontal,
  X,
  FileCode2,
  Send,
  Loader2,
  Workflow,
  ChevronUp,
  Code2,
} from 'lucide-react'
import { CanvasSearch, FocusButton, frameCanvas, useGraphFocus, useCanvasNodes } from './CanvasNavigation'
import {
  CODEMAP_ROLES,
  CODEMAP_EDGE_KINDS,
  CODEMAP_MIN_WIDTH,
  codemapNodeWidth,
  CODEMAP_MIN_HEIGHT,
  estimateNodeHeight,
  nodeLines,
  syncBodyFromText,
  parseCodemap,
  serializeCodemap,
  applyCodemapPatch,
  removeCodemapNode,
  visibleCodemapGraph,
  restoreCodemapBranches,
  revealCodemapNode,
  relatedChain,
  layoutCodemap,
  newCodemapNodePosition,
  buildCodemapGeneratePrompt,
  buildCodemapExamplesPrompt,
  buildCodemapDrilldownPrompt,
  buildCodemapPatchPrompt,
} from '../codemap.js'
import { edgeDetour, roundedRoute } from './edgeRoute'
import { adaptLayout, type Rect } from './adaptive'
import { CanvasMiniMap } from './CanvasMiniMap'
import { CanvasBackground } from './CanvasBackground'
import { useAdaptiveNodes } from './useAdaptiveNodes'
import { bindRightPan } from './rightPan'
import { nearestTurn, type Material } from './tree'
import type { CodemapRequestKind, Study } from './study'

const ResizeContext = React.createContext<Pick<ReturnType<typeof useAdaptiveNodes>, 'begin' | 'finish'> | null>(null)
const lineHeight = 22
const snapGrid: SnapGrid = [8, 8]

function shortFile(file?: string, line?: number) {
  if (!file) return ''
  const parts = file.replace(/\\/g, '/').split('/')
  const tail = parts.at(-1) || file
  return line ? `${tail}:${line}` : tail
}

function oneLineIo(raw?: string) {
  return raw ? raw.replace(/\s+/g, ' ').trim() : ''
}

function splitFnName(name: string) {
  const m = /^(.*?)(\(\s*\))$/.exec(name.trim())
  return m ? { base: m[1], parens: m[2] } : { base: name, parens: '' }
}

const KW_SET = new Set([
  'if', 'else', 'for', 'while', 'do', 'of', 'in', 'switch', 'case', 'default',
  'try', 'catch', 'finally', 'return', 'await', 'async', 'continue', 'break',
  'throw', 'yield', 'const', 'let', 'var', 'new', 'function', 'def', 'fn',
  'match', 'loop', 'elif', 'with', 'as', 'from', 'defer', 'go', 'select',
])
const LIT_SET = new Set(['true', 'false', 'null', 'undefined', 'None', 'True', 'False', 'nil'])
const TOKEN_RE = /(\/\/.*$|#(?=\s).*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b(?=\s*\()|\b[A-Za-z_$][\w$]*\b)/g

function isStructuralOnly(code: string) {
  const t = code.trim()
  return !t || /^[{}()[\];,]+$/.test(t) || /^(else|try|finally|do)\s*\{?$/.test(t) || /^\}\s*(else|catch|finally)\b/.test(t)
}

function renderSkeletonTokens(text: string) {
  const out: React.ReactNode[] = []
  let last = 0
  TOKEN_RE.lastIndex = 0
  let m: RegExpExecArray | null
  let key = 0
  while ((m = TOKEN_RE.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const tok = m[0]
    let cls = ''
    if (tok.startsWith('//') || tok.startsWith('#')) cls = 'cm-tok-cmt'
    else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) cls = text.slice(m.index + tok.length).trimStart().startsWith(':') ? 'cm-tok-fn' : 'cm-tok-str'
    else if (/^\d/.test(tok) || LIT_SET.has(tok)) cls = 'cm-tok-lit'
    else if (KW_SET.has(tok)) cls = 'cm-tok-kw'
    else if (text.slice(m.index + tok.length).trimStart().startsWith('(')) cls = 'cm-tok-fn'
    out.push(cls ? <span key={key++} className={cls}>{tok}</span> : tok)
    last = m.index + tok.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function splitIndent(code: string) {
  const m = /^(\s*)(.*)$/.exec(code)
  const lead = m ? m[1].replace(/\t/g, '  ') : ''
  const rest = m ? m[2] : code
  const depth = Math.min(4, Math.floor(lead.length / 2))
  return { depth, rest: lead.slice(depth * 2) + rest }
}

const CodemapNodeCard = React.memo(function CodemapNodeCard({ data }: any) {
  const {
    node,
    direction,
    selected,
    relation,
    hiddenCount,
    hasChildren,
    linkedSteps,
    activeSteps,
    onToggleCollapse,
    onToggleBodyCollapse,
    onOpenFile,
    onDrillStep,
    onHoverStep,
  } = data
  const horizontal = direction !== 'TB'
  const loc = shortFile(node.file, node.line)
  const fnName = node.symbol || node.title
  const { base: fnBase, parens: fnParens } = splitFnName(fnName)
  const lines: { id: string; code: string }[] = nodeLines(node)
  const roleShort = node.role !== 'call' && fnBase.length <= 13 ? CODEMAP_ROLES[node.role as keyof typeof CODEMAP_ROLES]?.short : ''
  const linkedCount = linkedSteps.size
  const updateHandles = useUpdateNodeInternals()
  const handles = JSON.stringify(lines.map(line => [line.id, linkedSteps.has(line.id) || !isStructuralOnly(line.code)]))
  const scrollRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ top: 0, height: 0 })
  const expandedCode = lines.length > 0 && !node.bodyCollapsed
  React.useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = () => {
      const top = el.scrollTop
      const height = el.clientHeight
      setViewport(prev => prev.top === top && prev.height === height ? prev : { top, height })
    }
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => { observer.disconnect(); el.removeEventListener('scroll', measure) }
  }, [expandedCode])
  React.useLayoutEffect(() => { updateHandles(node.id) }, [updateHandles, node.id, direction, expandedCode, handles, viewport])
  const resize = React.useContext(ResizeContext)
  const startResize = useCallback(() => resize?.begin(node.id, 'resize'), [resize, node.id])
  const endResize = useCallback((_, rect) => resize?.finish(node.id, rect), [resize, node.id])

  return (
    <div
      style={{ '--cm-line-height': lineHeight + 'px' } as React.CSSProperties}
      className={
        'cm-node ' +
        `cm-role-${node.role} ` +
        (selected ? 'selected ' : '') +
        (relation ? `cm-rel-${relation} ` : '') +
        (node.collapsed ? 'collapsed ' : '') +
        (node.bodyCollapsed ? 'body-collapsed' : '')
      }
    >
      <Handle
        id="in"
        type="target"
        position={horizontal ? Position.Left : Position.Top}
        className="cm-handle cm-handle-in"
        data-dir={horizontal ? 'lr' : 'tb'}
      />

      <div className="cm-fn-head cm-grip">
        <div className="cm-fn-title-row">
          <span className="cm-role-dot" title={CODEMAP_ROLES[node.role]?.label} aria-hidden />
          <code className="cm-fn-name" title={fnName}>
            <span>{fnBase}</span>
            {fnParens && <span className="cm-fn-parens">{fnParens}</span>}
          </code>
          <div className="cm-fn-head-right">
            {roleShort && <span className="cm-role-pill">{roleShort}</span>}
            {lines.length > 0 && (
              <button
                type="button"
                className={'cm-head-icon-btn nodrag nopan ' + (node.bodyCollapsed ? 'active' : '')}
                title={node.bodyCollapsed ? '展开骨架代码' : '收起代码体为黑盒'}
                aria-expanded={!node.bodyCollapsed}
                onClick={(e) => {
                  e.stopPropagation()
                  onToggleBodyCollapse(node.id)
                }}
              >
                {node.bodyCollapsed ? <Code2 size={11} aria-hidden /> : <ChevronUp size={11} aria-hidden />}
              </button>
            )}
            {hasChildren && (
              <button
                type="button"
                className={'cm-fold-btn nodrag nopan ' + (node.collapsed ? 'folded' : '')}
                title={node.collapsed ? `展开已隐藏的 ${hiddenCount || 0} 个下游函数` : '收起下游函数'}
                aria-expanded={!node.collapsed}
                onClick={(e) => {
                  e.stopPropagation()
                  onToggleCollapse(node.id)
                }}
              >
                {node.collapsed ? (
                  <>
                    <Plus size={10} strokeWidth={2.3} aria-hidden />
                    <span>{hiddenCount || 0}</span>
                  </>
                ) : (
                  <Minus size={10} strokeWidth={2.3} aria-hidden />
                )}
              </button>
            )}
          </div>
        </div>
        {(node.owner || loc) && (
          <div className="cm-fn-sub">
            {node.owner && <span className="cm-fn-owner" title={node.owner}>{node.owner}</span>}
            {node.owner && loc && <span className="cm-fn-dot" aria-hidden>·</span>}
            {loc && (
              <button
                type="button"
                className="cm-file-link nodrag nopan"
                title={node.file + (node.line ? ':' + node.line : '')}
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenFile(node.file, node.line)
                }}
              >
                <FileCode2 size={10} aria-hidden />
                <span>{loc}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {!lines.length && (
        <div className="cm-no-body">
          <p className="cm-no-body-desc">{node.title && node.title !== node.symbol ? node.title : '未展开内部骨架'}</p>
          <span className="cm-no-body-hint">点击在右侧面板钻取或编写代码</span>
        </div>
      )}

      {lines.length > 0 && node.bodyCollapsed && (
        <button
          type="button"
          className="cm-code-collapsed nodrag nopan"
          onClick={(e) => {
            e.stopPropagation()
            onToggleBodyCollapse(node.id)
          }}
        >
          <Code2 size={11} aria-hidden />
          <span>{lines.length} 行骨架{linkedCount > 0 ? ` · ${linkedCount} 处调用` : ''}</span>
        </button>
      )}

      {lines.length > 0 && !node.bodyCollapsed && (
        <div className="cm-code">
          <div ref={scrollRef} className="cm-code-viewport nowheel nodrag nopan"
            onKeyDown={event => {
              if (event.key.startsWith('Arrow')) event.stopPropagation()
            }}>
            <div className="cm-code-columns">
              <div className="cm-code-gutter" aria-hidden>
                {lines.map((line, index) => (
                  <span key={line.id} className={'cm-code-ln' + (linkedSteps.has(line.id) ? ' linked' : '')}
                    onMouseEnter={() => { if (linkedSteps.has(line.id) || !isStructuralOnly(line.code)) onHoverStep(node.id, line.id) }}
                    onMouseLeave={() => onHoverStep(null, null)}>{index + 1}</span>
                ))}
              </div>
              <div className="cm-code-scroll" tabIndex={0} role="region" aria-label={fnName + ' 骨架代码'}>
                <div className="cm-code-rows">
                  {lines.map(line => {
                    const linkedTargets: string[] | undefined = linkedSteps.get(line.id)
                    const linked = Boolean(linkedTargets && linkedTargets.length > 0)
                    const isActive = activeSteps.has(line.id)
                    const structural = !linked && isStructuralOnly(line.code)
                    const { depth, rest } = splitIndent(line.code)
                    return (
                      <div
                        key={line.id}
                        className={
                          'cm-code-line ' +
                          (linked ? 'linked ' : '') +
                          (isActive ? 'active ' : '') +
                          (structural ? 'structural' : '')
                        }
                        title={
                          line.code.trim() +
                          (linkedTargets?.length ? `\n→ 调用：${linkedTargets.join(', ')}` : '')
                        }
                        onMouseEnter={() => { if (!structural) onHoverStep(node.id, line.id) }}
                        onMouseLeave={() => onHoverStep(null, null)}
                      >
                        <span className="cm-code-text">
                          {depth > 0 && (
                            <span className="cm-indents" aria-hidden>
                              {Array.from({ length: depth }).map((_, i) => (
                                <span key={i} className="cm-indent-guide" />
                              ))}
                            </span>
                          )}
                          <span className="cm-code-tokens">{renderSkeletonTokens(rest)}</span>
                        </span>
                        {linked ? (
                          <span className="cm-code-call-mark" aria-hidden>→</span>
                        ) : !structural ? (
                          <button
                            type="button"
                            className="cm-step-drill nodrag nopan"
                            title={`AI 钻取该行调用：${line.code.trim()}`}
                            aria-label={`钻取 ${line.code.trim()}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              onDrillStep(node.id, line.id, line.code.trim())
                            }}
                          >
                            <CornerDownRight size={10} aria-hidden />
                          </button>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
          {lines.map((line, index) => {
            const linked = linkedSteps.has(line.id)
            if (!linked && isStructuralOnly(line.code)) return null
            const center = (index + 0.5) * lineHeight - viewport.top
            const offscreen = center < 0 || center > viewport.height
            const anchor = Math.max(0, Math.min(center, viewport.height))
            return (
              <Handle key={line.id} id={line.id} type="source" position={Position.Right}
                style={{ top: `calc(var(--cm-code-top) + ${anchor}px)`, ...(offscreen ? { visibility: 'hidden' } : {}) }}
                className={'cm-handle cm-step-handle ' + (linked ? 'linked ' : '') + (activeSteps.has(line.id) ? 'active' : '')}
                onMouseEnter={() => onHoverStep(node.id, line.id)}
                onMouseLeave={() => onHoverStep(null, null)}
              />
            )
          })}
        </div>
      )}

      {!node.bodyCollapsed && (Boolean(node.params?.length) || Boolean(node.returns)) && (
        <div className="cm-io-foot cm-grip">
          {Boolean(node.params?.length) && (
            <div className="cm-io-foot-row" title={node.params.map((p: any) => `${p.name}=${oneLineIo(p.value)}`).join(', ')}>
              <span className="cm-io-tag cm-io-tag-in">IN</span>
              <span className="cm-io-text">
                {node.params.map((p: any, idx: number) => (
                  <React.Fragment key={idx}>
                    {idx > 0 && <i className="cm-io-comma">, </i>}
                    <b className="cm-io-k">{p.name}</b>
                    {p.value && <><i className="cm-io-eq">=</i><span className="cm-io-v">{oneLineIo(p.value)}</span></>}
                  </React.Fragment>
                ))}
              </span>
            </div>
          )}
          {Boolean(node.returns) && (
            <div className="cm-io-foot-row" title={(node.returnName ? node.returnName + ' = ' : '') + oneLineIo(node.returns)}>
              <span className="cm-io-tag cm-io-tag-out">OUT</span>
              <span className="cm-io-text">
                {node.returnName && <><b className="cm-io-k">{node.returnName}</b><i className="cm-io-eq">=</i></>}
                <span className="cm-io-v">{oneLineIo(node.returns)}</span>
              </span>
            </div>
          )}
        </div>
      )}

      {!node.bodyCollapsed && (
        <NodeResizeControl position="bottom" resizeDirection="vertical" autoScale={false}
          minHeight={CODEMAP_MIN_HEIGHT} className="cm-height-grip"
          onResizeStart={startResize} onResizeEnd={endResize}>
          <span title="拖动调整卡片高度" />
        </NodeResizeControl>
      )}
      <NodeResizeControl position="bottom-right" autoScale={false}
        resizeDirection={node.bodyCollapsed ? 'horizontal' : undefined}
        minWidth={CODEMAP_MIN_WIDTH} minHeight={node.bodyCollapsed ? estimateNodeHeight(node) : CODEMAP_MIN_HEIGHT}
        className="cm-size-grip" onResizeStart={startResize} onResizeEnd={endResize}>
        <span title={node.bodyCollapsed ? '拖动调整卡片宽度' : '拖动调整卡片宽度和高度'} />
      </NodeResizeControl>
      <Handle
        id="default-out"
        type="source"
        position={horizontal ? Position.Right : Position.Bottom}
        className={'cm-handle cm-handle-default ' + (node.bodyCollapsed && linkedCount > 0 ? 'linked' : '')}
      />
    </div>
  )
})

const RouteContext = React.createContext<Rect[]>([])

function CodemapEdge(props: SmoothStepEdgeProps) {
  const cards = React.useContext(RouteContext)
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, id, label, labelStyle,
    labelShowBg, labelBgStyle, labelBgPadding, labelBgBorderRadius, style, markerEnd, interactionWidth } = props
  const vertical = targetPosition === Position.Top
  const fromLine = vertical && sourcePosition === Position.Right
  const route = edgeDetour({ x: sourceX + (fromLine ? 18 : 0), y: sourceY }, { x: targetX, y: targetY }, cards, vertical)
  if (route) {
    const midX = (route[2].x + route[3].x) / 2, midY = (route[2].y + route[3].y) / 2
    if (fromLine) route.unshift({ x: sourceX, y: sourceY })
    return <BaseEdge id={id} path={roundedRoute(route)} labelX={midX} labelY={midY}
      {...{ label, labelStyle, labelShowBg, labelBgStyle, labelBgPadding, labelBgBorderRadius, style, markerEnd, interactionWidth }} />
  }
  const forward = !vertical && targetX > sourceX
  return <SmoothStepEdge {...props} pathOptions={{ ...props.pathOptions, offset: forward ? 0 : 20 }} />
}

const edgeTypes = { codemap: CodemapEdge }
const nodeTypes = { codemapNode: CodemapNodeCard }

// Keep the literal text while typing. The persisted graph trims and defaults fields.
function useDraftField<T extends HTMLInputElement | HTMLTextAreaElement>(
  value: string, change?: React.ChangeEventHandler<T>, blur?: React.FocusEventHandler<T>,
) {
  const [typing, setTyping] = useState<string | null>(null)
  return {
    value: typing ?? value,
    onChange(event: React.ChangeEvent<T>) {
      setTyping(event.target.value)
      change?.(event)
    },
    onBlur(event: React.FocusEvent<T>) {
      setTyping(null)
      blur?.(event)
    },
  }
}

function DraftInput({ value, onChange, onBlur, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { value: string }) {
  return <input {...props} {...useDraftField(value, onChange, onBlur)} />
}

function DraftTextarea({ value, onChange, onBlur, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  return <textarea {...props} {...useDraftField(value, onChange, onBlur)} />
}

function SampleValue({ value, onChange, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const field = useDraftField<HTMLTextAreaElement>(value, onChange)
  return <div className="cm-sample">
    <textarea {...props} {...field} className="cm-mono cm-param-val" rows={1} />
    {value && <pre aria-hidden="true">{renderSkeletonTokens(value)}</pre>}
  </div>
}

function ZoomValue({ reset }) {
  const zoom = useStore(s => Math.round(s.transform[2] * 100))
  return <button type="button" className="cm-zoom-value" title="恢复 100% 缩放" onClick={reset}>{zoom}%</button>
}

export function CodemapView({
  study,
  material,
  treeTitle,
  onBack,
  onOpenFile,
}: {
  study: Study
  material: Material
  treeTitle: string
  onBack: () => void
  onOpenFile?: (file: string, line?: number) => void
}) {
  const draft = study.materialDrafts.read(material)
  const doc = useMemo(() => parseCodemap(draft.content, draft.question), [draft.content, draft.question])
  const [, bump] = useState(0)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null)
  const [hoveredStep, setHoveredStep] = useState<{ nodeId: string; stepId: string } | null>(null)
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null)
  const [showAiBar, setShowAiBar] = useState(false)
  const [aiPrompt, setAiPrompt] = useState('')
  const [nodePatchPrompt, setNodePatchPrompt] = useState('')
  const job = study.codemapJobs.get(material.id)
  const undo = study.codemapUndo.get(material.id)
  const [detail, setDetail] = useState('调用样例')
  const pendingJob = job?.status === 'pending' ? job : null
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const flowRef = useRef<ReactFlowInstance | null>(null)
  const interacting = useRef(false)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const visible = useMemo(() => visibleCodemapGraph(doc), [doc])
  const [lastNode, setLastNode] = useState('')
  const anchor = visible.nodes.find(n => n.id === (selectedNodeId || lastNode))?.id
    || visible.nodes.find(n => n.role === 'entry')?.id || visible.nodes[0]?.id
  const scope = useMemo(() => {
    const ids = new Set<string>([anchor])
    for (const edge of visible.edges) {
      if (edge.source === anchor) ids.add(edge.target)
      if (edge.target === anchor) ids.add(edge.source)
    }
    return ids
  }, [anchor, visible.edges])
  const focus = useGraphFocus(flowRef, anchor, scope, surfaceRef)
  useEffect(() => { if (selectedNodeId) setLastNode(selectedNodeId) }, [selectedNodeId])
  const frame = useCallback((duration = 180) => {
    const canvas = surfaceRef.current?.querySelector<HTMLElement>('.cm-stage > .react-flow')
    if (canvas && flowRef.current) frameCanvas(flowRef.current, anchor, canvas, duration)
  }, [anchor])
  const parentTurn = useMemo(() => nearestTurn(study.nodes, material), [study.nodes, material])

  useEffect(() => {
    if (!aiPrompt && !doc.nodes.length) {
      setAiPrompt(doc.focus || parentTurn?.question || '')
    }
  }, [doc.focus, doc.nodes.length, parentTurn?.question])

  const commitDoc = useCallback((nextDoc: any, immediate = false) => {
    const content = serializeCodemap(nextDoc)
    study.materialDrafts.edit(material, { content })
    if (immediate) study.materialDrafts.commit(material)
    bump(v => v + 1)
  }, [study, material])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2600)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const tag = (document.activeElement as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (focus.enabled) {
        focus.toggle()
        return
      }
      if (selectedNodeId || selectedEdgeId) {
        setSelectedNodeId(null)
        setSelectedEdgeId(null)
        return
      }
      if (showAiBar) {
        setShowAiBar(false)
        return
      }
      onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedNodeId, selectedEdgeId, showAiBar, onBack, focus.enabled])

  useEffect(() => {
    const surface = surfaceRef.current
    if (!surface) return
    return bindRightPan(surface, {
      getViewport: () => flowRef.current?.getViewport(),
      move: (view) => { void flowRef.current?.setViewport(view) },
    })
  }, [])

  const runAiRequest = useCallback(async (prompt: string, kind: CodemapRequestKind, label: string, targetId?: string) => {
    if (!prompt.trim() || pendingJob) return
    if (!parentTurn || parentTurn.endSeq == null) {
      setError('请等待来源问答结束后再使用 AI 生成调用图')
      return
    }
    setError('')
    await study.requestCodemap(material, parentTurn, prompt, kind, label, targetId)
  }, [pendingJob, parentTurn, material, study])

  const handleDrillStep = useCallback((nodeId: string, stepId: string, stepLabel: string) => {
    const prompt = buildCodemapDrilldownPrompt(doc, nodeId, stepId)
    if (prompt) void runAiRequest(prompt, 'drilldown', `正在钻取 ${stepLabel}…`, nodeId)
  }, [doc, runAiRequest])

  const handleOpenFile = useCallback(async (file: string, line?: number) => {
    if (onOpenFile) {
      onOpenFile(file, line)
      return
    }
    const path = line ? `${file}:${line}` : file
    try {
      await navigator.clipboard.writeText(path)
      setNotice(`已复制路径：${shortFile(file, line)}`)
    } catch {
      setError(`无法复制文件路径：${path}`)
    }
  }, [onOpenFile])

  const handleToggleCollapse = useCallback((id: string) => {
    const target = doc.nodes.find(n => n.id === id)
    if (!target) return
    const next = applyCodemapPatch(doc, { upsertNodes: [{ id, collapsed: !target.collapsed }] })
    commitDoc(target.collapsed ? restoreCodemapBranches(doc, next) : next, true)
    if (!target.collapsed) {
      const shown = visibleCodemapGraph(next)
      if (selectedNodeId && !shown.nodes.some(n => n.id === selectedNodeId)) setSelectedNodeId(id)
      if (selectedEdgeId && !shown.edges.some(e => e.id === selectedEdgeId)) setSelectedEdgeId(null)
    }
  }, [doc, commitDoc, selectedNodeId, selectedEdgeId])

  const handleToggleBodyCollapse = useCallback((id: string) => {
    const target = doc.nodes.find(n => n.id === id)
    if (!target) return
    const next = applyCodemapPatch(doc, { upsertNodes: [{ id, bodyCollapsed: !target.bodyCollapsed }] })
    if (target.bodyCollapsed && target.position) {
      const base = Object.fromEntries(visible.nodes.filter(n => n.position).map(n => [n.id, {
        ...n.position, width: codemapNodeWidth(n), height: estimateNodeHeight(n),
      }]))
      if (base[id]) {
        const placed = adaptLayout(base, id, { ...base[id], height: estimateNodeHeight({ ...target, bodyCollapsed: false }) })
        next.nodes = next.nodes.map(n => placed[n.id] ? { ...n, position: placed[n.id] } : n)
      }
    }
    commitDoc(next, true)
  }, [doc, commitDoc, visible.nodes])

  const handleAutoLayout = useCallback((nextDirection?: 'TB' | 'LR') => {
    const dir = nextDirection ?? doc.direction
    const measured = new Map(flowRef.current?.getNodes().map(n => [n.id, n.measured?.height]))
    const placed = layoutCodemap(visibleCodemapGraph(doc), dir, measured)
    const next = {
      ...doc,
      direction: dir,
      nodes: doc.nodes.map(n => placed[n.id] ? { ...n, position: placed[n.id] } : n),
    }
    if (doc.direction !== dir || doc.nodes.some(node => {
      const point = placed[node.id]
      return point && (point.x !== node.position?.x || point.y !== node.position?.y)
    })) commitDoc(next, true)
    requestAnimationFrame(() => requestAnimationFrame(() => {
      frame()
    }))
  }, [doc, commitDoc, frame])

  useEffect(() => {
    if (!job || job.status === 'pending') return
    study.codemapJobs.delete(material.id)
    if (job.status === 'error') {
      setError(job.label)
      return
    }
    setNotice(job.label)
    if (job.kind === 'examples') return
    setShowAiBar(false)
    setAiPrompt('')
    setNodePatchPrompt('')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!surfaceRef.current || interacting.current) return
      if (job.kind === 'generate' && study.materialDrafts.read(material).content === draft.content) {
        handleAutoLayout()
        return
      }
      frame()
    }))
  }, [study, material, draft.content, job, job?.status, handleAutoLayout])

  const handleHoverStep = useCallback((nodeId: string | null, stepId: string | null) => {
    setHoveredStep(nodeId && stepId ? { nodeId, stepId } : null)
  }, [])

  const handleAddNode = useCallback(() => {
    setDetail('函数定义')
    const id = 'fn_' + crypto.getRandomValues(new Uint32Array(2)).join('_')
    const parent = selectedNodeId ? doc.nodes.find(n => n.id === selectedNodeId) : null
    const isFirst = doc.nodes.length === 0
    const newSymbol = isFirst ? 'entryFunction()' : 'helperFn()'
    const newNode = {
      id,
      role: isFirst ? 'entry' : 'call',
      symbol: newSymbol,
      title: isFirst ? '入口函数' : '子函数',
      body: isFirst
        ? [
            { id: 'l1', code: 'const cfg = loadConfig()' },
            { id: 'l2', code: 'for (const item of cfg.items) {' },
            { id: 'l3', code: '  processItem(item)' },
            { id: 'l4', code: '}' },
            { id: 'l5', code: 'return cfg' },
          ]
        : [{ id: 'l1', code: 'return result' }],
    }
    const upsertNodes: any[] = [{ ...newNode, position: newCodemapNodePosition(doc, newNode, parent?.id) }]

    let sourceStep: string | undefined
    if (parent) {
      const parentLines = nodeLines(parent)
      const usedLines = new Set(doc.edges.filter(e => e.source === parent.id && e.sourceStep).map(e => e.sourceStep))
      const freeLine = parentLines.find(l => !usedLines.has(l.id) && !isStructuralOnly(l.code))
      if (freeLine) {
        sourceStep = freeLine.id
        if (parent.collapsed) upsertNodes.push({ id: parent.id, collapsed: false })
      } else {
        sourceStep = 'l' + (parentLines.length + 1) + '_' + Math.random().toString(36).slice(2, 4)
        upsertNodes.unshift({
          id: parent.id,
          collapsed: false,
          body: [...parentLines, { id: sourceStep, code: newSymbol }],
        })
      }
    }

    const next = applyCodemapPatch(doc, {
      upsertNodes,
      upsertEdges: parent
        ? [{ id: `${parent.id}${sourceStep ? ':' + sourceStep : ''}->${id}`, source: parent.id, sourceStep, target: id, kind: 'call' }]
        : [],
    })
    commitDoc(next, true)
    setSelectedEdgeId(null)
    setSelectedNodeId(id)
  }, [doc, selectedNodeId, commitDoc])

  const chain = useMemo(() => relatedChain(visible, selectedNodeId), [visible, selectedNodeId])
  const fallbackLayout = useMemo(() => visible.nodes.some(n => !n.position)
    ? layoutCodemap(visible, doc.direction) : {}, [visible, doc.direction])
  const hasChildrenSet = useMemo(() => {
    const set = new Set<string>()
    for (const edge of doc.edges) set.add(edge.source)
    return set
  }, [doc.edges])
  const visibleNodeMap = useMemo(() => new Map(visible.nodes.map(n => [n.id, n])), [visible.nodes])
  const linkedStepsByNode = useMemo(() => {
    const map = new Map<string, Map<string, string[]>>()
    for (const edge of visible.edges) {
      if (!edge.sourceStep) continue
      if (!map.has(edge.source)) map.set(edge.source, new Map())
      const stepMap = map.get(edge.source)!
      if (!stepMap.has(edge.sourceStep)) stepMap.set(edge.sourceStep, [])
      const targetNode = visibleNodeMap.get(edge.target)
      stepMap.get(edge.sourceStep)!.push(targetNode?.symbol || targetNode?.title || edge.target)
    }
    return map
  }, [visible.edges, visibleNodeMap])

  const hoverFocus = useMemo(() => {
    const edgeIds = new Set<string>()
    const targetNodeIds = new Set<string>()
    const sourceSteps: { nodeId: string; stepId: string }[] = []
    if (hoveredStep) {
      sourceSteps.push(hoveredStep)
      for (const edge of visible.edges) {
        if (edge.source === hoveredStep.nodeId && edge.sourceStep === hoveredStep.stepId) {
          edgeIds.add(edge.id)
          targetNodeIds.add(edge.target)
        }
      }
    }
    if (hoveredEdgeId) {
      const edge = visible.edges.find(e => e.id === hoveredEdgeId)
      if (edge) {
        edgeIds.add(edge.id)
        targetNodeIds.add(edge.target)
        if (edge.sourceStep) sourceSteps.push({ nodeId: edge.source, stepId: edge.sourceStep })
      }
    }
    return { edgeIds, targetNodeIds, sourceSteps }
  }, [hoveredStep, hoveredEdgeId, visible.edges])

  const activeStepsByNode = useMemo(() => {
    const map = new Map<string, Set<string>>()
    const add = (nodeId: string, stepId?: string) => {
      if (!stepId) return
      if (!map.has(nodeId)) map.set(nodeId, new Set())
      map.get(nodeId)!.add(stepId)
    }
    for (const step of hoverFocus.sourceSteps) add(step.nodeId, step.stepId)
    if (selectedEdgeId) {
      const edge = visible.edges.find(e => e.id === selectedEdgeId)
      if (edge?.sourceStep) add(edge.source, edge.sourceStep)
    }
    if (selectedNodeId) {
      for (const edge of visible.edges) {
        if (edge.target === selectedNodeId && edge.sourceStep) add(edge.source, edge.sourceStep)
      }
    }
    return map
  }, [hoverFocus.sourceSteps, selectedEdgeId, selectedNodeId, visible.edges])

  const rfNodes = useMemo(() => visible.nodes.map(node => {
    let relation = ''
    if (hoverFocus.targetNodeIds.has(node.id)) {
      relation = 'hover-target'
    } else if (selectedNodeId) {
      if (node.id === selectedNodeId) relation = 'active'
      else if (chain.upstream.has(node.id)) relation = 'upstream'
      else if (chain.downstream.has(node.id)) relation = 'downstream'
      else relation = 'dim'
    }
    return {
      id: node.id,
      type: 'codemapNode',
      position: node.position ?? fallbackLayout[node.id] ?? { x: 0, y: 0 },
      dragHandle: '.cm-grip',
      selected: node.id === selectedNodeId,
      style: { width: codemapNodeWidth(node), height: estimateNodeHeight(node) },
      data: {
        node,
        direction: doc.direction,
        selected: node.id === selectedNodeId,
        relation,
        hiddenCount: visible.hiddenCounts.get(node.id) || 0,
        hasChildren: hasChildrenSet.has(node.id),
        linkedSteps: linkedStepsByNode.get(node.id) || new Map(),
        activeSteps: activeStepsByNode.get(node.id) || new Set(),
        onToggleCollapse: handleToggleCollapse,
        onToggleBodyCollapse: handleToggleBodyCollapse,
        onOpenFile: handleOpenFile,
        onDrillStep: handleDrillStep,
        onHoverStep: handleHoverStep,
      },
    }
  }), [
    visible,
    fallbackLayout,
    doc.direction,
    selectedNodeId,
    chain,
    hoverFocus.targetNodeIds,
    hasChildrenSet,
    linkedStepsByNode,
    activeStepsByNode,
    handleToggleCollapse,
    handleToggleBodyCollapse,
    handleOpenFile,
    handleDrillStep,
    handleHoverStep,
  ])

  const rfEdges = useMemo(() => {
    const hasHover = hoverFocus.edgeIds.size > 0
    return visible.edges.map(edge => {
      const onChain = selectedNodeId ? chain.edges.has(edge.id) : false
      const isSelected = edge.id === selectedEdgeId
      const isHovered = hoverFocus.edgeIds.has(edge.id)
      const dashed = CODEMAP_EDGE_KINDS[edge.kind]?.dashed
      const active = isHovered || isSelected || onChain
      const sourceNode = visibleNodeMap.get(edge.source)
      const sourceLines = sourceNode ? nodeLines(sourceNode) : []
      const lineIdx = edge.sourceStep && sourceLines.length
        ? sourceLines.findIndex(l => l.id === edge.sourceStep)
        : -1
      const validLine = !sourceNode?.bodyCollapsed && lineIdx >= 0
      const dimmed = (hasHover && !isHovered) || (!hasHover && selectedNodeId && !active)
      const edgeLabel = edge.label || ((isHovered || isSelected) && validLine && sourceLines.length > 1 ? `L${lineIdx + 1}` : undefined)
      return {
        id: edge.id,
        source: edge.source,
        sourceHandle: validLine ? edge.sourceStep : 'default-out',
        target: edge.target,
        targetHandle: 'in',
        type: 'codemap',
        label: edgeLabel,
        pathOptions: { borderRadius: 12, stepPosition: validLine ? 0.25 + 0.5 * (lineIdx + 1) / (sourceLines.length + 1) : 0.5 },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 11,
          height: 11,
          color: active ? 'var(--st-edge-active)' : 'var(--st-edge)',
        },
        style: {
          stroke: active ? 'var(--st-edge-active)' : 'var(--st-edge)',
          strokeWidth: isHovered ? 2.15 : active ? 1.8 : 1.2,
          strokeDasharray: dashed ? '5 4' : undefined,
          opacity: dimmed ? 0.22 : active ? 1 : 0.78,
          transition: 'opacity 150ms ease, stroke-width 150ms ease',
        },
        labelStyle: {
          fill: active ? 'var(--st-path)' : 'var(--st-muted)',
          fontSize: 9.5,
          fontWeight: active ? 640 : 500,
          fontFamily: "var(--cm-mono, 'Cascadia Code', Consolas, monospace)",
        },
        labelBgStyle: {
          fill: active ? 'color-mix(in srgb, var(--st-path) 14%, var(--st-bg))' : 'var(--st-bg)',
          fillOpacity: 0.94,
          stroke: active ? 'color-mix(in srgb, var(--st-path) 55%, transparent)' : 'color-mix(in srgb, var(--st-ink) 12%, transparent)',
          strokeWidth: 0.75,
        },
        labelBgPadding: [5, 2] as [number, number],
        labelBgBorderRadius: 6,
      }
    })
  }, [visible, visibleNodeMap, selectedNodeId, selectedEdgeId, chain, hoverFocus.edgeIds])

  const selectedNode = useMemo(() => doc.nodes.find(n => n.id === selectedNodeId) || null, [doc.nodes, selectedNodeId])
  const selectedEdge = useMemo(() => doc.edges.find(e => e.id === selectedEdgeId) || null, [doc.edges, selectedEdgeId])
  // The inspector takes space beside (or below) the graph. Keep the current
  // function visible without resetting zoom on every edit, drag or scroll.
  useEffect(() => {
    const canvas = surfaceRef.current?.querySelector<HTMLElement>('.cm-stage > .react-flow')
    if (!canvas || focus.enabled || (!selectedNodeId && !selectedEdgeId)) return
    let frame = 0
    let previousWidth = canvas.clientWidth
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const flow = flowRef.current
        if (!flow || interacting.current || !canvas.clientWidth || !canvas.clientHeight) return
        const widened = canvas.clientWidth > 520 && previousWidth <= 520
        previousWidth = canvas.clientWidth
        if (widened && flow.getNodes().length <= 3) {
          void flow.fitView({ padding: 0.14, maxZoom: 1, duration: 120 })
          return
        }
        const ids = selectedEdge ? [selectedEdge.source, selectedEdge.target] : [selectedNodeId]
        const nodes = flow.getNodes().filter(n => ids.includes(n.id) && !n.hidden)
        if (!nodes.length) return
        const bounds = flow.getNodesBounds(nodes)
        const { x, y, zoom } = flow.getViewport()
        const left = bounds.x * zoom + x, top = bounds.y * zoom + y
        if (left >= 12 && top >= 12 && left + bounds.width * zoom <= canvas.clientWidth - 12
          && top + bounds.height * zoom <= canvas.clientHeight - 60) return
        const nextZoom = Math.min(zoom, canvas.clientWidth / (bounds.width + 44),
          Math.max(1, canvas.clientHeight - 64) / (bounds.height + 28))
        void flow.setCenter(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2 + 22 / nextZoom,
          { zoom: nextZoom, duration: 160 })
      })
    })
    observer.observe(canvas)
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [selectedNodeId, selectedEdgeId, selectedEdge?.source, selectedEdge?.target, focus.enabled])
  const savedBody = nodeLines(selectedNode).map(line => line.code).join('\n')
  const [editedBody, setEditedBody] = useState<{ id: string; saved: string; text: string } | null>(null)
  const bodyDraft = editedBody && editedBody.id === selectedNodeId && editedBody.saved === savedBody
    ? editedBody.text : savedBody

  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target || connection.source === connection.target) return
    const sourceStep = connection.sourceHandle && connection.sourceHandle !== 'default-out' ? connection.sourceHandle : undefined
    const id = `${connection.source}${sourceStep ? ':' + sourceStep : ''}->${connection.target}`
    commitDoc(applyCodemapPatch(doc, {
      upsertEdges: [{ id, source: connection.source, sourceStep, target: connection.target, kind: 'call' }],
    }), true)
    setSelectedNodeId(null)
    setSelectedEdgeId(id)
  }, [doc, commitDoc])

  const arrangeNeighbours = useCallback(nodes => layoutCodemap({
    nodes: nodes.map(n => n.data.node),
    edges: visible.edges.filter(e => scope.has(e.source) && scope.has(e.target)),
  }, doc.direction), [scope, visible.edges, doc.direction])
  const { display, onNodesChange, begin, finish } = useCanvasNodes(rfNodes, focus, arrangeNeighbours, (positions, size) => {
    const next = doc.nodes.map(n => positions[n.id] ? {
      ...n, position: positions[n.id],
      ...(size?.id === n.id ? { width: size.width, height: n.bodyCollapsed ? n.height : size.height } : {}),
    } : n)
    commitDoc({ ...doc, nodes: next }, true)
  }, interacting)

  const obstacles = useMemo(() => display.map(node => ({
    ...node.position,
    width: node.width ?? node.style.width,
    height: node.height ?? node.style.height,
  })), [display])
  const resizeActions = useMemo(() => ({ begin, finish }), [begin, finish])

  const updateSelectedNode = (patch: Record<string, any>) => {
    if (!selectedNode) return
    commitDoc(applyCodemapPatch(doc, { upsertNodes: [{ id: selectedNode.id, ...patch }] }))
  }

  const updateSelectedEdge = (patch: Record<string, any>) => {
    if (!selectedEdge) return
    commitDoc(applyCodemapPatch(doc, { upsertEdges: [{ ...selectedEdge, ...patch }] }))
  }

  const nodeIncomingCount = selectedNode ? doc.edges.filter(e => e.target === selectedNode.id).length : 0
  const nodeOutgoingCount = selectedNode ? doc.edges.filter(e => e.source === selectedNode.id).length : 0

  return (
    <div className={'cm-view' + (!doc.nodes.length ? ' is-empty' : '')} ref={surfaceRef}>
      <header className="cm-bar">
        <button type="button" className="cm-back" onClick={onBack} title="返回学习树 (Esc)">
          <ArrowLeft size={15} aria-hidden />
          <span>{treeTitle || '学习树'}</span>
        </button>
        <span className="cm-crumb-sep" aria-hidden>/</span>
        <DraftInput
          className="cm-title-input"
          value={doc.title}
          maxLength={120}
          aria-label="调用图标题"
          onChange={(e) => commitDoc({ ...doc, title: e.target.value })}
          onBlur={() => study.materialDrafts.commit(material)}
        />
        {!!doc.nodes.length && <span className="cm-stats">
          {focus.enabled ? '聚焦中 · ' + scope.size + ' 个函数' : doc.nodes.length + ' 函数 · ' + doc.edges.length + ' 调用'}
        </span>}
        {!!doc.nodes.length && <div className="cm-bar-actions">
          <CanvasSearch label="查找函数" items={() => doc.nodes.map(node => ({
            id: node.id, title: node.symbol || node.title,
            badge: CODEMAP_ROLES[node.role as keyof typeof CODEMAP_ROLES]?.short || 'FN',
            context: [!visibleNodeMap.has(node.id) && '已折叠', node.title !== node.symbol && node.title, node.owner, node.file].filter(Boolean).join(' · '),
          }))} onSelect={id => {
            const next = revealCodemapNode(doc, id)
            if (next !== doc) commitDoc(next, true)
            setSelectedEdgeId(null)
            setSelectedNodeId(id)
            setDetail('调用样例')
            if (focus.enabled) return
            requestAnimationFrame(() => requestAnimationFrame(() => {
              const flow = flowRef.current
              if (!flow) return
              const rect = flow.getNodesBounds([{ id }])
              void flow.setCenter(rect.x + rect.width / 2, rect.y + rect.height / 2, { zoom: 1, duration: 160 })
            }))
          }} />
          {undo && undo.after === draft.content && !pendingJob && (
            <button className="cm-bar-btn" title="撤销上次 AI 修改" aria-label="撤销上次 AI 修改" onClick={() => {
              if (study.materialDrafts.read(material).content !== undo.after) return
              study.codemapUndo.delete(material.id)
              commitDoc(parseCodemap(undo.before, material.question), true)
              setSelectedNodeId(null)
              setSelectedEdgeId(null)
              setNotice('已撤销上次 AI 修改')
            }}><Undo2 size={15} /><span>撤销</span></button>
          )}
          <button
            type="button"
            className="cm-bar-btn"
            onClick={() => handleAutoLayout(doc.direction === 'TB' ? 'LR' : 'TB')}
            title={doc.direction === 'TB' ? '切换为横向调用链 (LR)' : '切换为纵向调用链 (TB)'}
          >
            {doc.direction === 'TB' ? <ArrowDownUp size={14} aria-hidden /> : <ArrowLeftRight size={14} aria-hidden />}
            <span>{doc.direction === 'TB' ? '纵向' : '横向'}</span>
          </button>
          <button type="button" className="cm-bar-btn" aria-label="自动布局" onClick={focus.enabled ? focus.reset : () => handleAutoLayout()} title="重新自动排版">
            <Network size={14} aria-hidden />
            <span>自动布局</span>
          </button>
          <button type="button" className="cm-bar-btn" onClick={handleAddNode} title="手动添加函数节点">
            <Plus size={14} aria-hidden />
            <span>函数</span>
          </button>
          <button
            type="button"
            className={'cm-bar-btn cm-bar-primary ' + (showAiBar ? 'active' : '')}
            aria-label={pendingJob ? '生成中' : 'AI 调整'}
            title={pendingJob ? '生成中' : 'AI 调整'}
            onClick={() => setShowAiBar(v => !v)}
            disabled={!!pendingJob}
          >
            {pendingJob ? <Loader2 size={14} className="cm-spin" aria-hidden /> : <GitBranch size={14} aria-hidden />}
            <span>{pendingJob ? '生成中' : 'AI 调整'}</span>
          </button>
        </div>}
      </header>

      {(!doc.nodes.length || showAiBar) && !pendingJob && (
        <form
          className="cm-ai-bar"
          onSubmit={(e) => {
            e.preventDefault()
            if (!aiPrompt.trim()) return
            if (doc.nodes.length === 0) {
              void runAiRequest(buildCodemapGeneratePrompt(aiPrompt.trim()), 'generate', '正在生成调用图…')
            } else {
              void runAiRequest(buildCodemapPatchPrompt(doc, null, aiPrompt.trim()), 'patch', '正在定点更新…')
            }
          }}
        >
          {!doc.nodes.length ? (
            <div className="cm-welcome-shell">
              <div className="cm-welcome">
                <div className="cm-welcome-art" aria-hidden="true">
                  <svg width="112" height="58" viewBox="0 0 112 58" fill="none">
                    <rect x="1" y="7" width="42" height="44" rx="8" fill="var(--st-surface)" stroke="var(--st-stroke)" strokeWidth="1.2" />
                    <circle cx="9.5" cy="15.5" r="2.5" fill="var(--st-path)" />
                    <rect x="15" y="14" width="20" height="3" rx="1.5" fill="currentColor" fillOpacity="0.78" />
                    <rect x="8" y="25" width="27" height="2.5" rx="1.25" fill="var(--st-path)" fillOpacity="0.85" />
                    <rect x="8" y="32" width="22" height="2.5" rx="1.25" fill="currentColor" fillOpacity="0.24" />
                    <rect x="8" y="39" width="18" height="2.5" rx="1.25" fill="var(--st-path)" fillOpacity="0.55" />
                    <path d="M43 26.25 H54 Q58 26.25 58 21 V15 Q58 11 62 11 H69" stroke="var(--st-path)" strokeWidth="1.5" strokeLinecap="round" />
                    <path d="M43 40.25 H54 Q58 40.25 58 43.5 V44 Q58 47 62 47 H69" stroke="currentColor" strokeOpacity="0.32" strokeWidth="1.35" strokeLinecap="round" />
                    <circle cx="43" cy="26.25" r="2.2" fill="var(--st-path)" />
                    <rect x="69" y="2" width="42" height="22" rx="6.5" fill="var(--st-surface)" stroke="var(--st-path)" strokeOpacity="0.65" strokeWidth="1.2" />
                    <rect x="76" y="9" width="24" height="3" rx="1.5" fill="currentColor" fillOpacity="0.82" />
                    <rect x="76" y="15.5" width="16" height="2.2" rx="1.1" fill="currentColor" fillOpacity="0.26" />
                    <rect x="69" y="34" width="42" height="22" rx="6.5" fill="var(--st-surface)" stroke="var(--st-stroke)" strokeWidth="1.2" />
                    <rect x="76" y="41" width="22" height="3" rx="1.5" fill="currentColor" fillOpacity="0.58" />
                    <rect x="76" y="47.5" width="18" height="2.2" rx="1.1" fill="currentColor" fillOpacity="0.22" />
                  </svg>
                </div>
                <h3>从入口函数或问题开始</h3>
                <p>核对工作区真实源码，提炼关键函数的控制流骨架、行级调用链与运行时参数样例。</p>
              </div>
              <div className="cm-welcome-composer">
                <textarea
                  rows={3}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      e.currentTarget.form?.requestSubmit()
                    }
                  }}
                  aria-label="入口函数或问题"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="输入入口函数或你想搞懂的代码链路，例如：DSH Host 是怎么通过 Cordis 装配并启动的？"
                />
                <div className="cm-welcome-actions">
                  <button type="button" className="cm-empty-manual" onClick={handleAddNode}>
                    <Plus size={14} aria-hidden />手动添加函数
                  </button>
                  <span className="cm-welcome-kbd" aria-hidden>Enter 生成 · Shift + Enter 换行</span>
                  <button type="submit" className="cm-welcome-submit" disabled={!aiPrompt.trim() || !!pendingJob}>
                    <Send size={13} aria-hidden />
                    <span>生成调用图</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <textarea
                rows={1}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    e.currentTarget.form?.requestSubmit()
                  }
                }}
                aria-label="调整要求"
                autoFocus={showAiBar}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="输入对调用图的调整要求，例如：补充 session-projection 的挂载函数"
              />
              <button type="submit" disabled={!aiPrompt.trim() || !!pendingJob}>
                <Send size={13} aria-hidden />
                <span>应用修改</span>
              </button>
              <button type="button" className="cm-ai-close" aria-label="关闭" onClick={() => setShowAiBar(false)}>
                <X size={14} />
              </button>
            </>
          )}
        </form>
      )}

      {pendingJob && (
        <div className="cm-banner cm-banner-busy" role="status">
          <Loader2 size={14} className="cm-spin" aria-hidden />
          <span>{pendingJob.label}（Agent 正在核对工作区源码，完成后自动更新此图）</span>
        </div>
      )}
      {notice && !pendingJob && (
        <div className="cm-banner" role="status">{notice}</div>
      )}
      {error && (
        <div className="cm-banner cm-banner-error" role="alert">
          <span>{error}</span>
          <button type="button" aria-label="关闭提示" onClick={() => setError('')}><X size={13} /></button>
        </div>
      )}

      <div className="cm-stage">
        {doc.nodes.length === 0 ? pendingJob && (
          <div className="cm-empty">
            <Loader2 className="cm-spin" size={26} aria-hidden />
            <h3>正在梳理调用关系</h3>
            <p>可以先返回学习树，生成完成后结果会写回这张图。</p>
          </div>
        ) : (
          <RouteContext.Provider value={obstacles}>
          <ResizeContext.Provider value={resizeActions}>
            <ReactFlow
              proOptions={{ hideAttribution: true }}
              nodes={display}
              snapToGrid
              snapGrid={snapGrid}
              elevateEdgesOnSelect={false}
              edges={focus.links(rfEdges)}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              connectionLineType={ConnectionLineType.SmoothStep}
              onInit={(instance) => {
                flowRef.current = instance
                requestAnimationFrame(() => frame(0))
              }}
              onNodeClick={(_, node) => {
                if (selectedNodeId !== node.id) setDetail('调用样例')
                setSelectedEdgeId(null)
                setSelectedNodeId(node.id)
              }}
              onEdgeClick={(_, edge) => {
                setSelectedNodeId(null)
                setSelectedEdgeId(edge.id)
              }}
              onEdgeMouseEnter={(_, edge) => setHoveredEdgeId(edge.id)}
              onEdgeMouseLeave={() => setHoveredEdgeId(null)}
              onPaneClick={() => {
                setSelectedNodeId(null)
                setSelectedEdgeId(null)
              }}
              onConnect={onConnect}
              onNodesChange={onNodesChange}
              onNodeDragStart={(_, node) => begin(node.id, 'drag')}
              onNodeDragStop={(_, node) => finish(node.id)}
              panOnDrag={[]}
              panActivationKeyCode={null}
              minZoom={0.025}
              maxZoom={1.6}
              deleteKeyCode={null}
            >
              <CanvasBackground />
              {visible.nodes.length >= 12 && !focus.enabled && <CanvasMiniMap label="调用图小地图" />}
              <Panel position="bottom-center" className="cm-hint-panel">
                <FocusButton focus={focus} label="聚焦函数" hint="只看当前函数和直接上下游，点击函数继续追踪" />
                <i className="st-tool-divider" />
                <button aria-label="缩小调用图" title="缩小" onClick={() => flowRef.current?.zoomOut()}><Minus size={15} /></button>
                <ZoomValue reset={() => flowRef.current?.zoomTo(1, { duration: 120 })} />
                <button aria-label="放大调用图" title="放大" onClick={() => flowRef.current?.zoomIn()}><Plus size={15} /></button>
                <i className="st-tool-divider" />
                <button
                  type="button"
                  aria-label="适配全图"
                  title="适配全图"
                  onClick={() => flowRef.current?.fitView({ padding: 0.16, maxZoom: 1, duration: 180 })}
                >
                  <Scan size={14} />
                </button>
              </Panel>
            </ReactFlow>
          </ResizeContext.Provider>
          </RouteContext.Provider>
        )}

        {(selectedNode || selectedEdge) && (
          <aside key={selectedNode ? `node:${selectedNode.id}` : `edge:${selectedEdge.id}`} className="cm-inspector" aria-label="函数与调用关系编辑器">
            {selectedNode ? (
              <>
                <header className="cm-inspector-head">
                  <span className={'cm-role-dot cm-role-dot-' + selectedNode.role} aria-hidden />
                  <strong title={selectedNode.symbol || selectedNode.title}>{selectedNode.symbol || selectedNode.title}</strong>
                  {selectedNode.role !== 'call' && (
                    <span className={'cm-role-pill cm-role-pill-' + selectedNode.role}>
                      {CODEMAP_ROLES[selectedNode.role as keyof typeof CODEMAP_ROLES]?.short}
                    </span>
                  )}
                  <button type="button" aria-label="关闭面板" onClick={() => setSelectedNodeId(null)}>
                    <X size={14} />
                  </button>
                </header>

                <div className="cm-detail-tabs" role="group" aria-label="函数详情">
                  {['调用样例', '函数定义', '骨架代码'].map(tab => (
                    <button key={tab} type="button" aria-pressed={tab === detail} onClick={() => setDetail(tab)}>{tab}</button>
                  ))}
                </div>
                <div className="cm-inspector-fields" key={detail}>
                  <section className="cm-detail-section" hidden={detail !== '调用样例'}>
                    <div className="cm-section-head">
                      <span className="cm-section-caption">运行时具体参数与返回值</span>
                      <button type="button" className="cm-fill-examples-btn" disabled={!!pendingJob || !parentTurn || parentTurn.endSeq == null}
                        onClick={() => void runAiRequest(buildCodemapExamplesPrompt(doc, selectedNode.id),
                          'examples', '正在补全输入输出样例…', selectedNode.id)}><Braces size={12} aria-hidden />AI 补全样例</button>
                    </div>
                    <div className="cm-list-section">
                      <div className="cm-list-head">
                        <span>输入参数</span>
                        <button
                          type="button"
                          onClick={() => updateSelectedNode({
                            params: [...(selectedNode.params || []), { name: 'arg', value: '' }],
                          })}
                        >
                          <Plus size={11} />添加
                        </button>
                      </div>
                      {!selectedNode.params?.length && <p className="cm-empty-values">尚无输入样例</p>}
                      {(selectedNode.params || []).map((param, idx) => (
                        <div key={idx} className="cm-param-edit">
                          <DraftTextarea rows={1} aria-label="参数名"
                            className="cm-mono cm-param-name"
                            value={param.name}
                            placeholder="参数名"
                            onChange={(e) => {
                              const next = [...(selectedNode.params || [])]
                              next[idx] = { ...next[idx], name: e.target.value }
                              updateSelectedNode({ params: next })
                            }}
                          />
                          <SampleValue aria-label={param.name + ' 的样例值'}
                            value={param.value}
                            placeholder="尚无具体样例值"
                            onChange={(e) => {
                              const next = [...(selectedNode.params || [])]
                              next[idx] = { ...next[idx], value: e.target.value }
                              updateSelectedNode({ params: next })
                            }}
                          />
                          <button
                            type="button"
                            aria-label="删除参数"
                            onClick={() => updateSelectedNode({
                              params: (selectedNode.params || []).filter((_, i) => i !== idx),
                            })}
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="cm-list-section">
                      <div className="cm-list-head"><span>返回值</span></div>
                      <div className="cm-param-edit">
                        <DraftTextarea aria-label="返回变量" rows={1} className="cm-mono cm-param-name" value={selectedNode.returnName || ''}
                          placeholder="返回变量（可选）" onChange={e => updateSelectedNode({ returnName: e.target.value })} />
                        <SampleValue aria-label="返回值样例" value={selectedNode.returns || ''}
                          placeholder="尚无返回值样例" onChange={e => updateSelectedNode({ returns: e.target.value })} />
                      </div>
                    </div>
                  </section>
                  <section className="cm-detail-section" hidden={detail !== '函数定义'}>
                    <label><span>函数名</span>
                      <DraftTextarea aria-label="函数名" className="cm-mono" rows={1} value={selectedNode.symbol || ''}
                        onChange={e => updateSelectedNode({ symbol: e.target.value })} />
                    </label>
                    <label><span>所属类 / 模块</span>
                      <DraftTextarea className="cm-mono" rows={1} value={selectedNode.owner || ''}
                        onChange={e => updateSelectedNode({ owner: e.target.value })} />
                    </label>
                    <label>
                      <span>一句话职责</span>
                      <DraftTextarea rows={1}
                        maxLength={100}
                        value={selectedNode.title}
                        onChange={(e) => updateSelectedNode({ title: e.target.value })}
                      />
                    </label>

                    <div className="cm-field-row">
                      <label style={{ flex: 1 }}>
                        <span>文件路径</span>
                        <DraftTextarea rows={1}
                          className="cm-mono"
                          value={selectedNode.file || ''}
                          placeholder="packages/..."
                          onChange={(e) => updateSelectedNode({ file: e.target.value })}
                        />
                      </label>
                      <label style={{ width: 64 }}>
                        <span>行号</span>
                        <input
                          className="cm-mono"
                          type="number"
                          min={1}
                          value={selectedNode.line ?? ''}
                          onChange={(e) => {
                            const val = parseInt(e.target.value, 10)
                            updateSelectedNode({ line: Number.isFinite(val) && val > 0 ? val : undefined })
                          }}
                        />
                      </label>
                    </div>
                  </section>

                  <section className="cm-detail-section" hidden={detail !== '骨架代码'}>
                    <textarea
                      aria-label="骨架代码"
                      className="cm-mono cm-body-editor"
                      rows={Math.max(4, Math.min(12, bodyDraft.split('\n').length + 1))}
                      spellCheck={false}
                      value={bodyDraft}
                      placeholder={'const cfg = loadProfile(profile)\nfor (const layer of cfg.layers) {\n  mountPlugin(ctx, layer)\n}\nreturn ctx.start()'}
                      onChange={(e) => {
                        const text = e.target.value
                        const body = syncBodyFromText(nodeLines(selectedNode), text)
                        setEditedBody({ id: selectedNode.id, saved: body.map(line => line.code).join('\n'), text })
                        updateSelectedNode({ body, steps: [] })
                      }}
                      onBlur={() => study.materialDrafts.commit(material)}
                    />

                    <div className="cm-role-field">
                      <span>角色</span>
                      <div className="cm-role-pills" role="group" aria-label="函数角色">
                        {(Object.keys(CODEMAP_ROLES) as Array<keyof typeof CODEMAP_ROLES>).map(role => (
                          <button
                            key={role}
                            type="button"
                            aria-pressed={selectedNode.role === role}
                            onClick={() => updateSelectedNode({ role })}
                          >
                            {CODEMAP_ROLES[role].label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label>
                      <span>备注</span>
                      <DraftTextarea
                        rows={2}
                        maxLength={600}
                        value={selectedNode.note || ''}
                        placeholder="记录关键设计意图…"
                        onChange={(e) => updateSelectedNode({ note: e.target.value })}
                      />
                    </label>
                  </section>
                </div>

                <div className="cm-inspector-ai">
                  <button
                    type="button"
                    className="cm-drill-btn"
                    disabled={!!pendingJob}
                    onClick={() =>
                      void runAiRequest(
                        buildCodemapDrilldownPrompt(doc, selectedNode.id),
                        'drilldown',
                        `正在钻取 ${selectedNode.symbol || selectedNode.title}…`,
                        selectedNode.id,
                      )
                    }
                  >
                    <CornerDownRight size={13} aria-hidden />
                    <span>AI 钻取内部调用</span>
                  </button>
                  <form
                    className="cm-node-patch-form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (!nodePatchPrompt.trim()) return
                      void runAiRequest(
                        buildCodemapPatchPrompt(doc, selectedNode.id, nodePatchPrompt.trim()),
                        'patch',
                        `正在定点修正 ${selectedNode.symbol || selectedNode.title}…`,
                        selectedNode.id,
                      )
                    }}
                  >
                    <input
                      value={nodePatchPrompt}
                      onChange={(e) => setNodePatchPrompt(e.target.value)}
                      placeholder="修改这个函数…"
                    />
                    <button type="submit" disabled={!nodePatchPrompt.trim() || !!pendingJob} aria-label="发送定点修改">
                      <Send size={12} />
                    </button>
                  </form>
                </div>

                <footer className="cm-inspector-foot">
                  {nodeIncomingCount > 0 && nodeOutgoingCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        commitDoc(removeCodemapNode(doc, selectedNode.id, true), true)
                        setSelectedNodeId(null)
                      }}
                    >
                      省略并重连
                    </button>
                  )}
                  <button
                    type="button"
                    className="cm-danger"
                    onClick={() => {
                      commitDoc(removeCodemapNode(doc, selectedNode.id, false), true)
                      setSelectedNodeId(null)
                    }}
                  >
                    <Trash2 size={13} aria-hidden />
                    删除
                  </button>
                </footer>
              </>
            ) : selectedEdge ? (
              <>
                <header className="cm-inspector-head">
                  <SlidersHorizontal size={14} aria-hidden />
                  <strong>调用关系编辑</strong>
                  <button type="button" aria-label="关闭面板" onClick={() => setSelectedEdgeId(null)}>
                    <X size={14} />
                  </button>
                </header>
                <div className="cm-inspector-fields">
                  {(() => {
                    const srcNode = doc.nodes.find(n => n.id === selectedEdge.source)
                    const srcLines = srcNode ? nodeLines(srcNode) : []
                    if (!srcLines.length) return null
                    return (
                      <label>
                        <span>触发代码行（{srcNode?.symbol || srcNode?.title}）</span>
                        <select
                          className="cm-mono cm-select"
                          value={selectedEdge.sourceStep || ''}
                          onChange={(e) => updateSelectedEdge({ sourceStep: e.target.value || undefined })}
                        >
                          <option value="">（绑定到函数整体）</option>
                          {srcLines.map((line, idx) => (
                            <option key={line.id} value={line.id}>
                              L{idx + 1}: {line.code.trim()}
                            </option>
                          ))}
                        </select>
                      </label>
                    )
                  })()}
                  <label>
                    <span>关系标签</span>
                    <DraftInput
                      value={selectedEdge.label || ''}
                      placeholder="例如 传入 config / 异步回调"
                      onChange={(e) => updateSelectedEdge({ label: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>关系类型</span>
                    <div className="cm-role-pills">
                      {(Object.keys(CODEMAP_EDGE_KINDS) as Array<keyof typeof CODEMAP_EDGE_KINDS>).map(kind => (
                        <button
                          key={kind}
                          type="button"
                          aria-pressed={selectedEdge.kind === kind}
                          onClick={() => updateSelectedEdge({ kind })}
                        >
                          {CODEMAP_EDGE_KINDS[kind].label}
                        </button>
                      ))}
                    </div>
                  </label>
                </div>
                <footer className="cm-inspector-foot">
                  <button
                    type="button"
                    className="cm-danger"
                    onClick={() => {
                      commitDoc(applyCodemapPatch(doc, { removeEdgeIds: [selectedEdge.id] }), true)
                      setSelectedEdgeId(null)
                    }}
                  >
                    <Trash2 size={13} aria-hidden />
                    删除连线
                  </button>
                </footer>
              </>
            ) : null}
          </aside>
        )}
      </div>
    </div>
  )
}
