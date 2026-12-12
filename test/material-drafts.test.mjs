import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const entry = fileURLToPath(new URL('../src/client/materialDrafts.ts', import.meta.url))
const output = await build({ entryPoints: [entry], bundle: true, format: 'esm', write: false })
const { MaterialDrafts } = await import('data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].contents).toString('base64'))
const node = { id: 'a', content: '', revision: 1 }

test('失焦保存期间继续输入，追问等待最后一次修改写入', async () => {
  const writes = []
  let resume
  const drafts = new MaterialDrafts(async value => {
    writes.push(value)
    if (writes.length === 1) await new Promise(resolve => { resume = resolve })
    return { ...value, revision: value.revision + 1 }
  })
  drafts.edit(node, { content: 'a' })
  const blur = drafts.flush(node)
  drafts.edit(node, { content: 'ab', language: 'cpp' })
  const send = drafts.flush(node)
  resume()
  assert.deepEqual(await blur, await send)
  assert.deepEqual(writes.map(v => [v.content, v.revision]), [['a', 1], ['ab', 2]])
})

test('保存失败时保留原稿，下次提交可重试', async () => {
  let offline = true
  const drafts = new MaterialDrafts(async value => {
    if (offline) throw new Error('offline')
    return { ...value, revision: 2 }
  })
  drafts.edit(node, { content: '半成品' })
  await assert.rejects(drafts.flush(node), /offline/)
  assert.equal(drafts.read(node).content, '半成品')
  offline = false
  assert.equal((await drafts.flush(node)).revision, 2)
})

test('冲突后停写，刷新保留草稿，确认后基于最新版本保存或放弃', async t => {
  const storage = new Map()
  globalThis.sessionStorage = { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) }
  t.after(() => { delete globalThis.sessionStorage })
  const remote = { ...node, revision: 2, content: '其他窗口', mark: 'blue' }
  const writes = []
  const make = () => new MaterialDrafts(async n => {
    writes.push(n)
    if (n.revision !== 2) throw new Error('版本冲突')
    return { ...n, revision: 3 }
  }, { storageKey: 'pending', notify() {} })
  const first = make()
  first.edit(node, { content: '本地' })
  await assert.rejects(first.flush(node), /版本冲突/)
  assert.equal(first.failure().id, 'a')
  first.edit(node, { content: '继续修改' })
  await assert.rejects(first.flush(remote), /版本冲突/)
  assert.equal(writes.length, 1)
  const second = make()
  second.restore([remote])
  assert.equal(second.read(remote).content, '继续修改')
  await assert.rejects(second.flush(remote), /确认/)
  await second.resolve(remote, true)
  assert.deepEqual(writes[1], { ...remote, content: '继续修改' })
  assert.equal(second.failure(), undefined)
  assert.equal(storage.size, 0)
  await first.resolve(remote, false)
  assert.deepEqual(first.read(remote), remote)
  assert.equal(writes.length, 2)
})
