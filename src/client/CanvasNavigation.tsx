import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { Node, ReactFlowInstance, Viewport } from '@xyflow/react'
import { Focus, Search, X } from 'lucide-react'
import { adaptLayout } from './adaptive'
import type { Positions } from './layout'
import { useAdaptiveNodes } from './useAdaptiveNodes'

type Camera = React.RefObject<ReactFlowInstance | null>

// Explicit "fit all" can go much farther out. Automatic framing should keep
// text legible, including when a wide tree has only a few levels.
export function frameCanvas(flow: ReactFlowInstance, anchor: string, target: HTMLElement, duration = 180, nodes = flow.getNodes().filter(n => !n.hidden)) {
  if (!nodes.length || !target?.clientWidth || !target.clientHeight) return
  // Reserve space for the floating toolbar and the selected card's actions.
  // React Flow may still be measuring a node that was hidden on the last frame.
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const node of nodes) {
    const { x, y } = node.position
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + (node.width || Number(node.style?.width) || node.measured?.width || 1))
    bottom = Math.max(bottom, y + (node.height || Number(node.style?.height) || node.measured?.height || 1))
  }
  const availableW = Math.max(1, target.clientWidth - 56)
  const availableH = Math.max(1, target.clientHeight - (target.clientHeight < 420 ? 80 : 154))
  const fullZoom = Math.min(availableW / (right - left), availableH / (bottom - top), 1)
  if (fullZoom >= 0.68 || nodes.length === 1) {
    void flow.setCenter((left + right) / 2, (top + bottom) / 2 + 9 / fullZoom, { zoom: fullZoom, duration })
    return
  }
  const current = nodes.find(n => n.id === anchor) || nodes[0]
  const bounds = { ...current.position, width: Number(current.style?.width) || current.width || 1,
    height: Number(current.style?.height) || current.height || 1 }
  const zoom = Math.min(0.94, availableW / bounds.width, availableH / bounds.height)
  void flow.setCenter(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2 + 9 / zoom, { zoom, duration })
}

// The local arrangement and its camera are temporary. Editing a card or
// explicitly resizing it still applies to that same card on the full canvas.
export function useGraphFocus(camera: Camera, anchor: string, ids: Set<string>, surface: React.RefObject<HTMLElement | null>) {
  const [revision, setRevision] = useState(0)
  const [focused, setFocused] = useState(false)
  const previous = useRef<Viewport | null>(null)
  const projection = useRef<Node[]>([])
  const enabled = focused && !!anchor
  useEffect(() => {
    if (!anchor && focused) setFocused(false)
    if (!enabled && !previous.current) return
    let frame = requestAnimationFrame(() => {
      // Apply the filtered nodes before measuring the new subset.
      frame = requestAnimationFrame(() => {
        const flow = camera.current
        if (!flow) return
        if (!enabled) {
          if (previous.current) void flow.setViewport(previous.current)
          previous.current = null
          return
        }
        const el = surface.current
        const canvas = el?.matches('.react-flow') ? el : el?.querySelector<HTMLElement>('.react-flow')
        if (canvas) frameCanvas(flow, anchor, canvas, 160, projection.current)
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [camera, enabled, anchor, focused, revision, surface])
  function toggle() {
    if (!enabled) previous.current = camera.current?.getViewport() ?? null
    setFocused(!enabled)
  }
  function links<T extends { source: string; target: string }>(edges: T[]) {
    return enabled ? edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)) : edges
  }
  return { enabled, toggle, links, ids, projection, key: enabled ? anchor + '/' + revision : '', reset: () => setRevision(r => r + 1) }
}

export function useCanvasNodes(nodes, focus: ReturnType<typeof useGraphFocus>, layout, commit, interacting) {
  const [local, setLocal] = useState<Positions | null>(null)
  useEffect(() => setLocal(null), [focus.key])
  const projected = useMemo(() => {
    if (!focus.enabled) return nodes
    const subset = nodes.filter(n => focus.ids.has(n.id))
    const placed = local && subset.every(n => local[n.id]) ? local : layout(subset)
    return subset.map(n => ({ ...n, position: placed[n.id] ?? n.position }))
  }, [nodes, focus.enabled, focus.ids, local, layout])
  // Camera changes must use these exact nodes, even before React Flow has
  // finished reconciling a previous branch with this one.
  React.useLayoutEffect(() => { focus.projection.current = projected }, [projected, focus.projection])
  return useAdaptiveNodes(projected, (positions, size) => {
    if (!focus.enabled) return commit(positions, size)
    setLocal(positions)
    if (!size) return
    const base = Object.fromEntries(nodes.map(n => [n.id, { ...n.position, ...n.style }]))
    const { id, width, height } = size
    commit(adaptLayout(base, id, { ...base[id], width, height }), size)
  }, interacting)
}

export function FocusButton({ focus, label, hint }) {
  const title = focus.enabled ? '退出聚焦' : label
  return <button type="button" className="st-graph-focus st-layout-action" aria-pressed={focus.enabled}
    aria-label={title} title={focus.enabled ? '回到原视野 (Esc)，聚焦时拖动仅影响临时布局' : hint} onClick={focus.toggle}>
    {focus.enabled ? <X size={15} /> : <Focus size={16} />}
    <span>{focus.enabled ? '退出聚焦' : '聚焦'}</span>
  </button>
}

type Result = { id: string; title: string; context?: string; badge?: string }
export function CanvasSearch({ label, items, onSelect }: {
  label: string; items: () => Result[]; onSelect: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const optionsId = React.useId()
  const options = useMemo(() => {
    if (!open) return []
    const words = query.trim().toLowerCase().split(/\s+/)
    return items().filter(n => {
      const name = (n.title + ' ' + (n.context || '') + ' ' + (n.badge || '')).toLowerCase()
      return words.every(w => name.includes(w))
    })
  }, [open, items, query])
  const current = Math.min(index, options.length - 1)
  function show() {
    if (popup.current?.matches(':popover-open')) return
    setIndex(0)
    setQuery('')
    popup.current?.showPopover()
    setOpen(true)
    popup.current?.querySelector('input')?.focus()
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || e.isComposing) return
      if ((e.target as Element)?.closest?.('textarea,input,select,[contenteditable=true],dialog,[popover]:popover-open')) return
      e.preventDefault()
      show()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    popup.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [current, query])
  const pick = (id: string) => {
    popup.current?.hidePopover()
    onSelect(id)
  }
  return <>
    <button type="button" ref={trigger} aria-label={label} title={label + ' (/)'} aria-expanded={open}
      className="st-search-btn" onClick={show}><Search size={14} aria-hidden /><span>{label}</span><kbd>/</kbd></button>
    <div ref={popup} popover="auto" className="st-graph-search" onToggle={event => setOpen(event.newState === 'open')}>
      <div className="st-graph-search-bar"><Search size={16} aria-hidden /><input role="combobox" aria-label={label} placeholder={label + '…'} autoComplete="off"
        aria-controls={optionsId} aria-expanded={open} aria-activedescendant={current >= 0 ? optionsId + current : undefined}
        value={query} onChange={e => { setIndex(0); setQuery(e.target.value) }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            popup.current?.hidePopover()
            trigger.current?.focus()
          } else if (e.key === 'Enter' && options[current]) {
            e.preventDefault()
            pick(options[current].id)
          } else if (['ArrowDown', 'ArrowUp'].includes(e.key) && options.length) {
            e.preventDefault()
            setIndex((current + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
          }
        }} />
        <small className="st-graph-search-count">{options.length} 项</small>
        <button type="button" className="st-graph-search-close" aria-label="关闭查找" onClick={() => popup.current?.hidePopover()}><X size={14} /></button>
      </div>
      <section role="listbox" id={optionsId} aria-label={label}>
        {options.map((n, i) => <button type="button" key={n.id} role="option" tabIndex={-1} id={optionsId + i}
          aria-selected={i === current} onClick={() => pick(n.id)}>
          <span className="st-search-item-main">
            <span className="st-search-item-head">
              {n.badge && <em className="st-search-badge">{n.badge}</em>}
              <strong>{n.title}</strong>
            </span>
            {n.context && n.context !== n.title && <small>{n.context}</small>}
          </span>
          <kbd className="st-search-enter" aria-hidden>↵</kbd>
        </button>)}
        {!options.length && <p className="st-search-empty">没有匹配结果，试试更短的关键词</p>}
      </section>
      <footer className="st-graph-search-foot" aria-hidden>
        <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
        <span><kbd>↵</kbd> 定位</span>
        <span><kbd>Esc</kbd> 关闭</span>
      </footer>
    </div>
  </>
}
