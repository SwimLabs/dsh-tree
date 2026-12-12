import type { Turn } from './tree'
import { isQuoteBranch } from './tree.ts'
import { DEFAULT_CARD_SIZE } from './cardSize.ts'
import { conflicts, Neighbours, type Rect } from './adaptive.ts'

type Node = Pick<Turn, 'id' | 'parentId'> & Partial<Pick<Turn, 'branchKind' | 'anchor'>>
export type Positions = Record<string, { x: number; y: number }>
export type Sizes = Record<string, { width: number; height: number }>
export const LAYOUT_VERSION = 2
const COLUMN_GAP = 72
const ROW_GAP = 88

export function sizeOf(id: string, sizes: Sizes) {
  return sizes[id] || DEFAULT_CARD_SIZE
}

function arrangeDown(order: Node[], children: Map<string | null, Node[]>, sizes: Sizes): Positions {
  // Store occupied intervals deepest first. A chain reuses its child's contour
  // with a lazy offset, so a long conversation does not need a quadratic table.
  type Contour = { rows: { left: number; right: number }[]; offset: number }
  const contours = new Map<string, Contour>()
  const centers = new Map<string, number>()
  for (let i = order.length - 1; i >= 0; i--) {
    const n = order[i], row = children.get(n.id) || []
    let merged: Contour = { rows: [], offset: 0 }
    let last = 0
    for (const child of row) {
      const next = contours.get(child.id)!
      const shared = Math.min(merged.rows.length, next.rows.length)
      let shift = 0
      for (let d = 1; d <= shared; d++) {
        shift = Math.max(shift, merged.rows.at(-d)!.right + merged.offset + COLUMN_GAP
          - next.rows.at(-d)!.left - next.offset)
      }
      centers.set(child.id, shift)
      last = shift
      next.offset += shift
      const longest = merged.rows.length >= next.rows.length ? merged : next
      for (let d = 1; d <= shared; d++) {
        longest.rows[longest.rows.length - d] = {
          left: merged.rows.at(-d)!.left + merged.offset - longest.offset,
          right: next.rows.at(-d)!.right + next.offset - longest.offset,
        }
      }
      merged = longest
      contours.delete(child.id)
    }
    // Centre the parent over the outermost child centres, not over empty space.
    merged.offset -= last / 2
    for (const child of row) centers.set(child.id, centers.get(child.id)! - last / 2)
    const half = sizeOf(n.id, sizes).width / 2
    merged.rows.push({ left: -half - merged.offset, right: half - merged.offset })
    contours.set(n.id, merged)
  }
  const positions: Positions = { [order[0].id]: { x: 0, y: 0 } }
  let first = 0, end = 1, y = 0
  while (first < order.length) {
    let height = 0, nextEnd = end
    for (let i = first; i < end; i++) {
      const n = order[i], size = sizeOf(n.id, sizes)
      const row = children.get(n.id) || []
      positions[n.id].y = y
      for (const child of row) {
        const x = positions[n.id].x + centers.get(child.id)! + (size.width - sizeOf(child.id, sizes).width) / 2
        positions[child.id] = { x, y: 0 }
      }
      nextEnd += row.length
      height = Math.max(height, size.height)
    }
    y += height + ROW_GAP
    first = end
    end = nextEnd
  }
  return positions
}

// Each subtree reserves its own rectangle. Quote subtrees stack on the right,
// while card follow-ups share a row below the parent and its quote subtrees.
export function arrange(nodes: Node[], sizes: Sizes = {}): Positions {
  const children = new Map<string | null, Node[]>()
  for (const node of nodes) {
    const list = children.get(node.parentId)
    if (list) list.push(node)
    else children.set(node.parentId, [node])
  }
  const order = [...(children.get(null) || [])]
  for (let i = 0; i < order.length; i++) {
    for (const child of children.get(order[i].id) || []) order.push(child)
  }
  if (!order.length) return {}
  if (children.get(null)?.length === 1 && !nodes.some(n => n.parentId && isQuoteBranch(n)))
    return arrangeDown(order, children, sizes)
  // Mixed trees keep a clear lane on the right for references. Grow the
  // follow-up row to the left when necessary instead of pushing it below
  // the deepest reference. Bounds are relative to the actual parent card.
  const bounds = new Map<string, { left: number; right: number; height: number }>()
  const offsets: Positions = {}
  for (let i = order.length - 1; i >= 0; i--) {
    const node = order[i], size = sizeOf(node.id, sizes)
    const list = children.get(node.id) || []
    const down = list.filter(child => !isQuoteBranch(child))
    const quotes = list.filter(isQuoteBranch)
    let right = size.width, rightHeight = 0, height = size.height
    for (const child of quotes) {
      const box = bounds.get(child.id)!
      const x = size.width + COLUMN_GAP - box.left
      offsets[child.id] = { x, y: rightHeight }
      rightHeight += box.height + ROW_GAP
      right = Math.max(right, x + box.right)
    }
    height = Math.max(height, rightHeight - ROW_GAP)
    let width = 0
    for (const child of down) {
      const box = bounds.get(child.id)!
      offsets[child.id] = { x: width - box.left, y: size.height + ROW_GAP }
      width += box.right - box.left + COLUMN_GAP
      height = Math.max(height, size.height + ROW_GAP + box.height)
    }
    width = Math.max(0, width - COLUMN_GAP)
    const start = Math.min((size.width - width) / 2, quotes.length ? size.width - width : Infinity)
    for (const child of down) offsets[child.id].x += start
    bounds.set(node.id, { left: Math.min(0, start), right: Math.max(right, start + width), height })
  }
  let boundary = 0
  for (const node of children.get(null) || []) {
    const box = bounds.get(node.id)!
    const x = node === order[0] ? 0 : boundary - box.left
    offsets[node.id] = { x, y: 0 }
    boundary = x + box.right + COLUMN_GAP
  }
  for (const n of order) {
    if (!n.parentId) continue
    const origin = offsets[n.parentId], offset = offsets[n.id]
    offsets[n.id] = { x: origin.x + offset.x, y: origin.y + offset.y }
  }
  return offsets
}

// Reserve cards that stayed on screen first. Restored or new branches take the
// first free position along their outlet, without displacing the working area.
export function extendDown(nodes: Node[], stored: Positions, sizes: Sizes, pinned?: ReadonlySet<string>): Positions {
  const fixed = (id: string) => stored[id] && (!pinned || pinned.has(id))
  if (nodes.every(node => fixed(node.id))) return stored
  const occupied = new Neighbours()
  const boxes: Record<string, Rect> = {}
  const children = new Map<string | null, Node[]>()
  function reserve(id: string, rect: Rect) {
    boxes[id] = rect
    occupied.add(id, rect, rect)
  }
  for (const node of nodes) {
    const list = children.get(node.parentId)
    if (list) list.push(node)
    else children.set(node.parentId, [node])
    if (fixed(node.id)) reserve(node.id, { ...stored[node.id], ...sizeOf(node.id, sizes) })
  }
  let positions = stored
  // Same-sized new siblings share a starting lane. Once a spot is occupied,
  // later siblings need not repeat the entire search from the parent.
  const laneEnds = new Map<string, number>()
  const order = [...(children.get(null) || [])]
  for (let i = 0; i < order.length; i++) {
    const node = order[i]
    for (const child of children.get(node.id) || []) order.push(child)
    if (boxes[node.id]) continue
    const right = isQuoteBranch(node)
    const parent = node.parentId && boxes[node.parentId]
    const oldParent = node.parentId && stored[node.parentId]
    const saved = stored[node.id]
    const point = saved ? {
      x: saved.x + (parent && oldParent ? parent.x - oldParent.x : 0),
      y: saved.y + (parent && oldParent ? parent.y - oldParent.y : 0),
    } : {
      x: parent ? parent.x + (right ? parent.width + COLUMN_GAP : 0) : 0,
      y: parent ? parent.y + (right ? 0 : parent.height + ROW_GAP) : 0,
    }
    const rect = { ...point, ...sizeOf(node.id, sizes) }
    const lane = !saved && parent ? [node.parentId, right, rect.width, rect.height].join(':') : null
    const axis = right ? 'y' : 'x'
    if (lane) rect[axis] = laneEnds.get(lane) ?? rect[axis]
    for (;;) {
      const hits = occupied.query(rect).map(id => boxes[id]).filter(other => conflicts(rect, other))
      if (!hits.length) break
      for (const other of hits) {
        if (right) rect.y = Math.max(rect.y, other.y + other.height + ROW_GAP)
        else rect.x = Math.max(rect.x, other.x + other.width + COLUMN_GAP)
      }
    }
    reserve(node.id, rect)
    if (lane) laneEnds.set(lane, right ? rect.y + rect.height + ROW_GAP : rect.x + rect.width + COLUMN_GAP)
    if (saved?.x === rect.x && saved.y === rect.y) continue
    if (positions === stored) positions = { ...stored }
    positions[node.id] = { x: rect.x, y: rect.y }
  }
  return positions
}

// Folded cards travel with their closest visible ancestor. Their saved offsets
// survive moving the parent, automatic arrangement and nested folds.
export function moveBranches(children: Map<string | null, Node[]>, stored: Positions, visible: ReadonlySet<string>, placed: Positions): Positions {
  const positions = { ...stored }
  const queue = (children.get(null) || []).map(node => ({ node, dx: 0, dy: 0 }))
  for (let i = 0; i < queue.length; i++) {
    let { node, dx, dy } = queue[i]
    const old = stored[node.id]
    const point = visible.has(node.id) && placed[node.id]
    if (point) {
      positions[node.id] = point
      dx = old ? point.x - old.x : 0
      dy = old ? point.y - old.y : 0
    } else if (old && (dx || dy)) positions[node.id] = { x: old.x + dx, y: old.y + dy }
    for (const child of children.get(node.id) || []) queue.push({ node: child, dx, dy })
  }
  return positions
}
