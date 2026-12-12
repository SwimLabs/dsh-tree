import type { Material } from './tree'

type Fields = Pick<Material, 'content' | 'language' | 'mark'>
type Draft<T> = {
  base: T
  changes: Partial<Fields>
  timer?: ReturnType<typeof setTimeout>
  saving?: Promise<T>
  error?: string
}

// A canvas card can leave the viewport while a write is in flight. Keep its
// pending edits with the study, and serialize revisions against the last ACK.
export class MaterialDrafts<T extends { id: string; content: string } = Material> {
  private entries = new Map<string, Draft<T>>()
  constructor(private persist: (node: T) => Promise<T>,
    private recovery?: { storageKey: string; notify: () => void }) {}

  // Tab-local only. Restored content is always reviewed before writing against
  // a potentially newer revision. Storage may be disabled or out of quota.
  private checkpoint() {
    if (!this.recovery) return
    const { storageKey } = this.recovery
    try {
      if (!this.entries.size) sessionStorage.removeItem(storageKey)
      else sessionStorage.setItem(storageKey, JSON.stringify(Array.from(this.entries.values(),
        ({ base, changes }) => ({ id: base.id, changes }))))
    } catch { /* In-memory drafts still work. */ }
  }
  restore(nodes: T[]) {
    if (!this.recovery || this.entries.size) return
    try {
      const byId = new Map(nodes.map(node => [node.id, node]))
      for (const { id, changes } of JSON.parse(sessionStorage.getItem(this.recovery.storageKey) || '[]')) {
        const node = byId.get(id)
        if (!node || !changes || Object.keys(changes).some(key => !['content', 'language', 'mark'].includes(key))) continue
        if (Object.keys(changes).every(key => changes[key] === node[key])) continue
        this.entries.set(id, { base: node, changes, error: '上次编辑尚未保存，请确认要保留的版本' })
      }
      this.checkpoint()
    } catch { /* No usable checkpoint. */ }
  }
  blocked(id: string) { return this.entries.get(id)?.error }
  failure() {
    for (const entry of this.entries.values()) {
      if (entry.error) return { id: entry.base.id, error: entry.error }
    }
  }
  async resolve(current: T, keepLocal: boolean) {
    const entry = this.entries.get(current.id)
    if (!entry?.error || entry.saving) return
    clearTimeout(entry.timer)
    if (!keepLocal) {
      this.entries.delete(current.id)
      this.checkpoint()
      this.recovery?.notify()
      return
    }
    entry.base = current
    entry.error = undefined
    await this.flush(current)
  }
  read(node: T): T {
    const entry = this.entries.get(node.id)
    return entry ? { ...entry.base, ...entry.changes } : node
  }
  edit(node: T, changes: Partial<Fields>) {
    const entry = this.entries.get(node.id) ?? { base: node, changes: {} } as Draft<T>
    Object.assign(entry.changes, changes)
    this.entries.set(node.id, entry)
    this.checkpoint()
    clearTimeout(entry.timer)
    if (entry.error && this.recovery) this.recovery.notify()
    else entry.timer = setTimeout(() => this.commit(node), 650)
  }
  commit(node: T) { void this.flush(node).catch(() => { /* failure() exposes the retained draft */ }) }
  async flush(node: T): Promise<T> {
    const entry = this.entries.get(node.id)
    if (!entry) return node
    clearTimeout(entry.timer)
    if (entry.saving) return entry.saving
    if (entry.error && this.recovery) throw new Error(entry.error)
    entry.saving = (async () => {
      while (Object.keys(entry.changes).length) {
        const batch = { ...entry.changes }
        entry.base = await this.persist({ ...entry.base, ...batch })
        for (const key of Object.keys(batch) as (keyof Fields)[]) {
          if (entry.changes[key] === batch[key]) delete entry.changes[key]
        }
      }
      this.entries.delete(node.id)
      return entry.base
    })()
    try { return await entry.saving }
    catch (err) {
      entry.error = err instanceof Error ? err.message : '保存失败'
      throw err
    } finally {
      entry.saving = undefined
      this.checkpoint()
      this.recovery?.notify()
    }
  }
}
