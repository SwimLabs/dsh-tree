import type { Rect } from './adaptive'

type Point = { x: number; y: number }
const swap = ({ x, y }: Point): Point => ({ x: y, y: x })

// An unobstructed forward edge stays a single rounded Z. When a link skips
// layers or doubles back, find a nearby clear lane between the two ports.
export function edgeDetour(start: Point, end: Point, cards: Rect[], vertical = false): Point[] | null {
  if (vertical) {
    const rects = cards.map(r => ({ x: r.y, y: r.x, width: r.height, height: r.width }))
    return edgeDetour(swap(start), swap(end), rects)?.map(swap) ?? null
  }
  const pad = 18
  const exit = start.x + pad, entry = end.x - pad
  const left = Math.min(exit, entry), right = Math.max(exit, entry)
  const top = Math.min(start.y, end.y), bottom = Math.max(start.y, end.y)
  const spans: [number, number][] = []
  let blocked = exit > entry
  for (const r of cards) {
    if (r.x + r.width < left - 5 || r.x > right + 5) continue
    if (r.y < bottom + 5 && r.y + r.height > top - 5) blocked = true
    spans.push([r.y - pad, r.y + r.height + pad])
  }
  if (!blocked || !spans.length) return null
  spans.sort((a, b) => a[0] - b[0])
  // Merge overlapping bands. The nearest available boundary minimises the
  // vertical excursion and avoids weaving through every intervening layer.
  const mid = (start.y + end.y) / 2
  let lane = mid
  for (let i = 0; i < spans.length; i++) {
    const low = spans[i][0]
    let high = spans[i][1]
    while (i + 1 < spans.length && spans[i + 1][0] <= high) high = Math.max(high, spans[++i][1])
    if (low < mid && mid < high) {
      lane = mid - low < high - mid ? low : high
      break
    }
  }
  // Don't trade a central obstruction for a blocked vertical leg when
  // irregular, manually placed cards leave no clear channel by the port.
  const hits = (x: number, y: number) => cards.some(r =>
    r.x < x + 4 && r.x + r.width > x - 4 && r.y < Math.max(y, lane) && r.y + r.height > Math.min(y, lane))
  if (hits(exit, start.y) || hits(entry, end.y)) return null
  return [start, { x: exit, y: start.y }, { x: exit, y: lane },
    { x: entry, y: lane }, { x: entry, y: end.y }, end]
}

export function roundedRoute(points: Point[]) {
  const first = points[0], last = points.at(-1)!
  let path = 'M' + first.x + ' ' + first.y
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i], a = points[i - 1], b = points[i + 1]
    const radius = Math.min(12, Math.hypot(a.x - p.x, a.y - p.y) / 2, Math.hypot(b.x - p.x, b.y - p.y) / 2)
    const towards = (other: Point) => (p.x + Math.sign(other.x - p.x) * radius) + ' ' + (p.y + Math.sign(other.y - p.y) * radius)
    path += ' L' + towards(a) + ' Q' + p.x + ' ' + p.y + ' ' + towards(b)
  }
  return path + ' L' + last.x + ' ' + last.y
}
