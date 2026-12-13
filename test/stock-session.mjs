import { Context } from '@deepseek-ai/cordis'
import StudyTreeSessionStore from '../src/host/sessionStore.js'
import SessionData from '../dist/runtime/session-data-persisted.js'

export async function context() {
  const ctx = new Context()
  await ctx.plugin(SessionData)
  await ctx.plugin(StudyTreeSessionStore)
  return ctx
}

export async function createSession(ctx, id, { meta, seed } = {}) {
  const data = await ctx.sessionData.create(id, meta, { seed })
  const session = ctx.sessions.prepare(data, { mode: seed ? 'restore' : 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  return session
}
