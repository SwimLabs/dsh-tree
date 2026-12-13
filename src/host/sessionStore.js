import { SessionStore, appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { isTreeMarker, PROMPT_RECORD, TREE_MARKER } from './ancestry.js'
import { installTreeSurface } from './branchSurface.js'

// Keep the record writer next to the SessionStore import. Both must resolve to
// the exact same installed session library (appendPluginRecord uses a #private method).
export default class StudyTreeSessionStore extends SessionStore {
  recordStudyTree(session, type, data) {
    if (this.get(session.id) !== session) throw new Error('学习树会话已关闭')
    return appendPluginRecord(session, type, data)
  }

  declareStudyTree(session) {
    if (this.get(session.id) !== session) throw new Error('学习树会话已关闭')
    if (!session.isTree) {
      installTreeSurface(session, this.messageProjections)
      this.recordStudyTree(session, TREE_MARKER, {})
    }
  }

  armStudyTree(session) {
    session.admitStudyTreeRoot ??= () => this.declareStudyTree(session)
  }

  prepare(data, options) {
    const seed = data.snapshotEvents()
    if (!seed.some(isTreeMarker)) {
      const session = super.prepare(data, options)
      if (seed.some(e => e.type === PROMPT_RECORD && e.ignorable && e.data?.parentSeq === null))
        this.armStudyTree(session)
      return session
    }
    // Defer surface replay until the branch fold has the original physical log.
    // Only the synchronous construction of this unpublished Session sees placeholders.
    const own = Object.getOwnPropertyDescriptor(data, 'snapshotEvents')
    let session
    try {
      Object.defineProperty(data, 'snapshotEvents', { configurable: true, value: () =>
        seed.map(({ seq, time }) => ({ type: 'plugin:study-tree/restore', seq, time, ignorable: true, data: {} })) })
      session = super.prepare(data, options)
    } finally {
      if (own) Object.defineProperty(data, 'snapshotEvents', own)
      else delete data.snapshotEvents
    }
    for (const event of seed) session.log[event.seq] = event
    installTreeSurface(session, this.messageProjections)
    return session
  }
}
