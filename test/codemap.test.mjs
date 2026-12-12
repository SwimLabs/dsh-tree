import test from 'node:test'
import assert from 'node:assert/strict'
import {
  emptyCodemap,
  CODEMAP_NODE_WIDTH,
  estimateNodeHeight,
  newCodemapNodePosition,
  parseCodemap,
  serializeCodemap,
  applyCodemapPatch,
  applyCodemapReply,
  buildCodemapGeneratePrompt,
  removeCodemapNode,
  extractCodemapFromMarkdown,
  visibleCodemapGraph,
  relatedChain,
  layoutCodemap,
  codemapToMarkdown,
  syncBodyFromText,
} from '../src/codemap.js'

const sample = {
  version: 2,
  title: 'DSH Host 装配链路',
  focus: 'dsh web 启动',
  direction: 'LR',
  nodes: [
    {
      id: 'fnA',
      role: 'entry',
      title: '启动 Web Host',
      symbol: 'startWeb()',
      owner: 'cli/web',
      file: 'apps/cli/src/web.ts',
      line: 12,
      params: [{ name: 'profile', value: '"web"' }, { name: 'port', value: '3099' }],
      returns: 'Context { sessions, webserver }',
      steps: [
        { id: 's1', label: 'composePatches()' },
        { id: 's2', label: 'loader.start()' },
      ],
    },
    {
      id: 'fnB',
      role: 'call',
      title: '合并 Bundle 补丁',
      symbol: 'composePatches()',
      owner: 'PatchComposer',
      file: 'packages/boot/src/patch.ts',
      line: 45,
      params: [{ name: 'bundles', value: '["dsh-base", "dsh-web-app"]' }],
      returns: 'PatchTree { entries: 42 }',
      steps: [{ id: 's1', label: 'resolveBundleManifest()' }],
    },
    {
      id: 'fnC',
      role: 'call',
      title: '挂载 Cordis 插件',
      symbol: 'loader.start()',
      owner: 'CordisLoader',
      file: 'packages/boot/src/loader.ts',
      line: 88,
      params: [{ name: 'tree', value: 'PatchTree { entries: 42 }' }],
      returns: 'Promise<void>',
      steps: [{ id: 's1', label: 'mountPlugin()' }],
    },
  ],
  edges: [
    { id: 'e1', source: 'fnA', sourceStep: 's1', target: 'fnB', kind: 'call' },
    { id: 'e2', source: 'fnA', sourceStep: 's2', target: 'fnC', kind: 'call' },
  ],
}

test('serializeCodemap 与 parseCodemap 保留函数步骤、所属类、具体参数值与 sourceStep', () => {
  const roundtrip = parseCodemap(serializeCodemap(sample))
  assert.deepEqual(roundtrip, sample)
  assert.equal(parseCodemap('not json', '默认图').title, '默认图')
  assert.equal(emptyCodemap().direction, 'LR')
})

test('applyCodemapPatch 定点更新函数与步骤，并保留手动位置和折叠态', () => {
  const positioned = applyCodemapPatch(sample, {
    upsertNodes: [{ id: 'fnB', position: { x: 360, y: 40 }, collapsed: true }],
  })
  const updated = applyCodemapPatch(positioned, {
    upsertNodes: [{ id: 'fnB', returns: 'PatchTree { entries: 48 }' }],
  })
  const node = updated.nodes.find(n => n.id === 'fnB')
  assert.equal(node.returns, 'PatchTree { entries: 48 }')
  assert.deepEqual(node.position, { x: 360, y: 40 })
  assert.equal(node.collapsed, true)
})

test('removeCodemapNode 支持删除中间节点时保留上游 sourceStep 并重连', () => {
  const withChild = applyCodemapPatch(sample, {
    upsertNodes: [{ id: 'fnD', role: 'state', title: '注册会话', symbol: 'SessionStore' }],
    upsertEdges: [{ id: 'e3', source: 'fnC', sourceStep: 's1', target: 'fnD', kind: 'event' }],
  })
  const reconnected = removeCodemapNode(withChild, 'fnC', true)
  const bridged = reconnected.edges.find(e => e.source === 'fnA' && e.target === 'fnD')
  assert.ok(bridged)
  assert.equal(bridged.sourceStep, 's2')
})

test('visibleCodemapGraph 折叠函数为黑盒并统计隐藏下游数', () => {
  const folded = applyCodemapPatch(sample, { upsertNodes: [{ id: 'fnA', collapsed: true }] })
  const view = visibleCodemapGraph(folded)
  assert.deepEqual(view.nodes.map(n => n.id), ['fnA'])
  assert.equal(view.hiddenCounts.get('fnA'), 2)
})

test('relatedChain 计算上下游调用链路', () => {
  const chain = relatedChain(sample, 'fnB')
  assert.deepEqual([...chain.upstream], ['fnA'])
  assert.deepEqual([...chain.edges], ['e1'])
})

test('layoutCodemap 按步骤顺序在右侧垂直排列被调用函数（fnB 在 fnC 上方）', () => {
  const lr = layoutCodemap(sample, 'LR')
  assert.ok(lr.fnB.x > lr.fnA.x)
  assert.equal(lr.fnB.x, lr.fnC.x)
  assert.ok(lr.fnB.y < lr.fnC.y)
})

test('extractCodemapFromMarkdown 提取 codemap 与 codemap-patch 块', () => {
  const found = extractCodemapFromMarkdown('说明\n```codemap-patch\n{"upsertNodes":[{"id":"x","symbol":"foo()"}]}\n```')
  assert.equal(found?.kind, 'patch')
  assert.equal(found?.data.upsertNodes[0].symbol, 'foo()')
})

test('codemapToMarkdown 导出 Mermaid 与含具体参数值的表格', () => {
  const md = codemapToMarkdown(sample)
  assert.match(md, /flowchart LR/)
  assert.match(md, /profile="web"/)
  assert.match(md, /PatchTree \{ entries: 42 \}/)
})

test('skeleton body 保留缩进控制流、sourceLine 绑定与编辑时行 ID 稳定', () => {
  const parsed = parseCodemap(JSON.stringify({
    title: '骨架测试',
    nodes: [
      {
        id: 'fnA',
        symbol: 'assemble()',
        body: [
          { id: 'l1', code: 'const cfg = loadProfile(profile)' },
          { id: 'l2', code: 'for (const layer of cfg.layers) {' },
          { id: 'l3', code: '  mountPlugin(ctx, layer)' },
          { id: 'l4', code: '}' },
        ],
      },
      { id: 'fnB', symbol: 'mountPlugin()' },
    ],
    edges: [{ id: 'e1', source: 'fnA', sourceLine: 'l3', target: 'fnB' }],
  }))
  assert.equal(parsed.nodes[0].body[2].code, '  mountPlugin(ctx, layer)')
  assert.equal(parsed.edges[0].sourceStep, 'l3')

  const synced = syncBodyFromText(
    parsed.nodes[0].body,
    'const cfg = loadProfile(profile)\nfor (const layer of cfg.layers) {\n  if (layer.disabled) continue\n  mountPlugin(ctx, layer)\n}'
  )
  assert.equal(synced.find(l => l.code.includes('mountPlugin'))?.id, 'l3')
  assert.equal(synced.length, 5)
})

test('循环分量和普通入口可以并存，折叠只隐藏该入口的下游', () => {
  const doc = applyCodemapPatch(sample, {
    upsertNodes: [{ id: 'leaf' }, { id: 'a', role: 'entry' }, { id: 'b' }],
    upsertEdges: [{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }, { source: 'b', target: 'leaf' }],
  })
  assert.equal(visibleCodemapGraph(doc).nodes.length, doc.nodes.length)
  const folded = applyCodemapPatch(doc, { upsertNodes: [{ id: 'a', collapsed: true }] })
  assert.deepEqual(visibleCodemapGraph(folded).nodes.map(n => n.id), ['fnA', 'fnB', 'fnC', 'a'])
  const positions = layoutCodemap(doc)
  assert.ok(positions.leaf.x > positions.b.x)
})

test('共享下游在另一分支可见时，折叠调用方的边仍需隐藏', () => {
  const doc = applyCodemapPatch(sample, {
    upsertNodes: [{ id: 'fnB', collapsed: true }],
    upsertEdges: [{ id: 'shared', source: 'fnB', target: 'fnC' }],
  })
  assert.equal(visibleCodemapGraph(doc).edges.some(e => e.id === 'shared'), false)
})

test('省略节点后保留同一函数不同代码行上的调用', () => {
  const doc = applyCodemapPatch(sample, { upsertEdges: [
    { source: 'fnA', sourceStep: 's2', target: 'fnB' }, { source: 'fnB', target: 'fnC' },
  ] })
  const edges = removeCodemapNode(doc, 'fnB', true).edges
  assert.deepEqual(edges.map(e => e.sourceStep).sort(), ['s1', 's2'])
  assert.ok(edges.some(e => e.id === 'e2'))
})

test('AI 局部补丁可以只改边标签，删除调用行后解除绑定', () => {
  const doc = applyCodemapPatch(sample, {
    upsertNodes: [{ id: 'fnA', steps: [{ id: 's2', label: 'loader.start()' }] }],
    upsertEdges: [{ id: 'e1', label: 'changed' }],
  })
  assert.equal(doc.edges[0].label, 'changed')
  assert.equal(doc.edges[0].sourceStep, undefined)
  assert.equal(doc.edges[0].target, 'fnB')
})


test('局部 AI 请求拒绝整图回复，生成请求拒绝空图和错误格式', () => {
  const block = (kind, obj) => '```' + kind + '\n' + JSON.stringify(obj) + '\n```'
  assert.throws(() => applyCodemapReply(sample, block('codemap', sample), 'patch'), /补丁/)
  assert.throws(() => applyCodemapReply(emptyCodemap(), block('codemap', {}), 'generate'), /节点/)
  assert.throws(() => applyCodemapReply(sample, block('codemap', sample), 'generate'), /已有/)
  const changed = applyCodemapReply(sample, block('codemap-patch', { upsertNodes: [{ id: 'fnA', note: 'done' }] }), 'patch')
  assert.equal(changed.nodes[0].note, 'done')
  assert.ok(changed.nodes.every(n => n.position))
})

test('手动添加多个函数会避开已有节点，并保留原节点的位置', () => {
  for (const direction of ['LR', 'TB']) {
    const doc = { ...emptyCodemap(), direction }
    const first = { id: 'a', body: Array.from({ length: 20 }, (_, i) => ({ id: 'l' + i, code: 'work()' })) }
    first.position = newCodemapNodePosition(doc, first)
    doc.nodes.push(first)
    for (const id of ['b', 'c']) {
      const node = { id }
      node.position = newCodemapNodePosition(doc, node, first.id)
      for (const other of doc.nodes) assert.ok(
        Math.abs(node.position.x - other.position.x) >= CODEMAP_NODE_WIDTH ||
        node.position.y >= other.position.y + estimateNodeHeight(other) ||
        other.position.y >= node.position.y + estimateNodeHeight(node))
      doc.nodes.push(node)
    }
    assert.deepEqual(first.position, { x: 40, y: 40 })
  }
})

test('骨架长行在编辑、保存和重新打开后保留末尾文本', () => {
  const code = '  return ' + 'argument + '.repeat(40) + 'lastArgument'
  const body = syncBodyFromText([{ id: 'stable', code: 'old' }], code)
  assert.deepEqual(body, [{ id: 'stable', code }])
  const doc = applyCodemapPatch(emptyCodemap(), { upsertNodes: [{ id: 'a', body }] })
  assert.deepEqual(parseCodemap(serializeCodemap(doc)).nodes[0].body, body)
})

test('横向与纵向排版按实际卡片高度留出间隔', () => {
  const heights = new Map([['fnA', 640], ['fnB', 520], ['fnC', 320]])
  const lr = layoutCodemap(sample, 'LR', heights)
  assert.equal(lr.fnC.y - lr.fnB.y, 520 + 48)
  const tb = layoutCodemap(sample, 'TB', heights)
  assert.equal(tb.fnB.y - tb.fnA.y, 640 + 72)
})

test('AI 钻取在已拖动的调用方旁放置新函数，避开已有卡片', () => {
  const base = { ...emptyCodemap(), nodes: [
    { id: 'caller', position: { x: 1000, y: 800 } },
    { id: 'sibling', position: { x: 1000 + CODEMAP_NODE_WIDTH + 96, y: 800 } },
  ] }
  const data = { upsertNodes: [{ id: 'new' }], upsertEdges: [{ source: 'caller', target: 'new' }] }
  const next = applyCodemapReply(base, JSON.stringify(data), 'drilldown', 'caller')
  const [caller, sibling, child] = next.nodes
  assert.deepEqual(caller.position, base.nodes[0].position)
  assert.deepEqual(sibling.position, base.nodes[1].position)
  assert.equal(child.position.x, sibling.position.x)
  assert.ok(child.position.y >= sibling.position.y + estimateNodeHeight(sibling) + 48)
})

test('调高后保存高度，样例补全只写入目标函数的输入输出', () => {
  const value = { flags: [false, null, 0], path: 'long-path/'.repeat(40) }
  const base = applyCodemapPatch(sample, { upsertNodes: [{ id: 'fnA', height: 320 }] })
  const reply = JSON.stringify({
    removeNodeIds: ['fnB'],
    upsertNodes: [{ id: 'fnA', height: 112, body: [], params: [{ name: 'options', value }], returnName: 'result', returns: [value] }],
  })
  const result = parseCodemap(serializeCodemap(applyCodemapReply(base, reply, 'examples', 'fnA')))
  const node = result.nodes.find(n => n.id === 'fnA')
  assert.equal(estimateNodeHeight(node), 320)
  assert.deepEqual(node.body, base.nodes.find(n => n.id === 'fnA').body)
  assert.deepEqual(JSON.parse(node.params[0].value), value)
  assert.equal(node.returnName, 'result')
  assert.deepEqual(JSON.parse(node.returns), [value])
  assert.deepEqual(result.nodes.find(n => n.id === 'fnB'), base.nodes.find(n => n.id === 'fnB'))
  assert.throws(() => applyCodemapReply(base, reply, 'examples', 'missing'), /目标函数/)
})

test('未调高的卡片大小一致；JSON 假值仍是可读的样例', () => {
  const nodes = parseCodemap(JSON.stringify({ nodes: [
    { id: 'long', body: Array(30).fill('continue'), params: [{ name: 'active', value: false }], returns: null },
    { id: 'short', body: ['return 0'], returns: 0 },
  ] })).nodes
  assert.equal(estimateNodeHeight(nodes[0]), estimateNodeHeight(nodes[1]))
  assert.equal(nodes[0].params[0].value, 'false')
  assert.equal(nodes[0].returns, 'null')
  assert.equal(nodes[1].returns, '0')
})

test('手调宽度保存后，横排、纵排和新增函数都保留卡间距', () => {
  const doc = parseCodemap(serializeCodemap(applyCodemapPatch(sample, {
    upsertNodes: [{ id: 'fnA', width: 470 }, { id: 'fnB', width: 560 }],
  })))
  const lr = layoutCodemap(doc, 'LR')
  assert.equal(lr.fnB.x - lr.fnA.x, 470 + 96)
  const tb = layoutCodemap(doc, 'TB')
  assert.equal(tb.fnC.x - tb.fnB.x, 560 + 48)
  const placed = { ...doc, direction: 'LR', nodes: doc.nodes.map(n => ({ ...n, position: lr[n.id] })) }
  const child = newCodemapNodePosition(placed, { id: 'child' }, 'fnB')
  assert.equal(child.x, lr.fnB.x + 560 + 96)
})

test('生成提示本身是一张完整的图，断边、错行、重复 ID 都会拒绝', () => {
  const prompt = buildCodemapGeneratePrompt('web')
  const generated = applyCodemapReply(emptyCodemap(), prompt, 'generate')
  assert.equal(generated.nodes.length, 3)
  assert.equal(generated.edges.length, 2)
  for (const edge of [{ source: 'fnA', target: 'missing' }, { source: 'fnA', target: 'fnB', sourceLine: 's99' }]) {
    assert.throws(() => applyCodemapReply(emptyCodemap(), JSON.stringify({ ...sample, edges: [edge] }), 'generate'), /连线/)
  }
  const duplicate = { ...sample, nodes: [...sample.nodes, sample.nodes[0]] }
  assert.throws(() => applyCodemapReply(emptyCodemap(), JSON.stringify(duplicate), 'generate'), /重复/)
})

test('函数钻取仅接受从指定函数可达的新增节点，拒绝覆盖、改图及孤立分支', () => {
  const append = { upsertNodes: [{ id: 'child' }], upsertEdges: [{ source: 'fnA', target: 'child' }] }
  const apply = patch => applyCodemapReply(sample, JSON.stringify({ ...append, ...patch }), 'drilldown', 'fnA')
  assert.throws(() => apply({ upsertNodes: [...append.upsertNodes, { id: 'fnB', note: 'changed' }] }), /钻取/)
  assert.throws(() => apply({ removeNodeIds: ['fnC'] }), /钻取/)
  assert.throws(() => apply({ upsertEdges: [{ source: 'fnC', target: 'child' }] }), /钻取/)
  assert.throws(() => apply({ upsertNodes: [...append.upsertNodes, { id: 'orphan' }] }), /未连接/)
  assert.throws(() => apply({ upsertEdges: [{ id: 'e1', source: 'fnA', target: 'child' }] }), /钻取/)
  assert.equal(apply({}).nodes.length, 4)
})

test('AI 样例不能覆盖等待期间手改的样例，调整位置和尺寸不影响写回', () => {
  const base = parseCodemap(serializeCodemap(sample))
  const reply = JSON.stringify({ upsertNodes: [{ id: 'fnA', returns: 'AI' }] })
  const update = changes => applyCodemapReply(applyCodemapPatch(base, { upsertNodes: [
    { id: 'fnA', ...changes },
  ] }), reply, 'examples', 'fnA', base)
  assert.throws(() => update({ returns: '手动' }), /已更改/)
  const moved = update({ position: { x: 810, y: 11 }, width: 630 }).nodes[0]
  assert.equal(moved.width, 630)
  assert.equal(moved.position.x, 810)
  assert.equal(moved.returns, 'AI')
})

test('导出包含骨架代码、调用行、备注与安全的代码围栏', () => {
  const graph = applyCodemapPatch(sample, { upsertNodes: [
    { id: 'fnA', note: '确认配置顺序', body: [{ id: 's1', code: 'composePatches("```")' }] },
  ] })
  const md = codemapToMarkdown(graph)
  assert.ok(md.includes('````\ncomposePatches("```")\n````'))
  assert.match(md, /L1 → composePatches/)
  assert.match(md, /确认配置顺序/)
})

test('粘贴多行时，调用行同时移动且改了参数仍保留连线，重复函数名不猜测', () => {
  const prev = [{ id: 'call', code: 'return startHost(profile)' }]
  const body = syncBodyFromText(prev, 'const cfg = loadConfig()\nconst ctx = init(cfg)\nreturn startHost(ctx)')
  assert.equal(body[2].id, 'call')
  assert.notEqual(body[0].id, 'call')
  const repeated = syncBodyFromText(prev, 'startHost(ctx)\nstartHost(cfg)')
  assert.equal(repeated[0].id, 'call')
  assert.notEqual(repeated[1].id, 'call')
})

test('全图调整拒绝清空原图及错误类型，单函数调整不能更改其他函数', () => {
  const remove = JSON.stringify({ removeNodeIds: sample.nodes.map(n => n.id) })
  assert.throws(() => applyCodemapReply(sample, remove, 'patch'), /清空/)
  const patch = JSON.stringify({ upsertNodes: [{ id: 'fnB', title: 'changed' }] })
  assert.throws(() => applyCodemapReply(sample, patch, 'patch', 'fnA'), /其他节点/)
  assert.throws(() => applyCodemapReply(sample, '{"upsertNodes":[],"removeEdgeIds":3}', 'patch'), /字段格式/)
})

test('自动布局把独立调用链对齐到自己的上游，宽高不同也保留间距', () => {
  const graph = {
    nodes: ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, width: 270 + i * 32, height: 180 + i * 46 })),
    edges: [{ source: 'a', target: 'c' }, { source: 'b', target: 'd' }, { source: 'd', target: 'e' }],
  }
  for (const dir of ['LR', 'TB']) {
    const p = layoutCodemap(graph, dir)
    assert.deepEqual(layoutCodemap(graph, dir), p)
    const cross = dir === 'LR' ? 'y' : 'x'
    const extent = dir === 'LR' ? 'height' : 'width'
    assert.equal(p.d[cross] + graph.nodes[3][extent] / 2, p.e[cross] + graph.nodes[4][extent] / 2)
    for (const [i, a] of graph.nodes.entries()) for (const b of graph.nodes.slice(i + 1)) {
      assert.ok(p[a.id].x + a.width + 48 <= p[b.id].x || p[b.id].x + b.width + 48 <= p[a.id].x ||
        p[a.id].y + a.height + 48 <= p[b.id].y || p[b.id].y + b.height + 48 <= p[a.id].y)
    }
  }
})

test('跨层连线绕开中间卡片，相邻卡片保留短圆角折线，回边从外侧返回', async () => {
  const { edgeDetour, roundedRoute } = await import('../src/client/edgeRoute.ts')
  const cards = [0, 370, 740].map(x => ({ x, y: 0, width: 276, height: 224 }))
  const start = { x: 276, y: 112 }
  assert.equal(edgeDetour(start, { x: 370, y: 28 }, cards), null)
  const path = edgeDetour(start, { x: 740, y: 28 }, cards)
  assert.ok(path[2].y < 0)
  assert.equal(path[2].y, path[3].y)
  assert.match(roundedRoute(path), / Q/)
  const back = edgeDetour({ x: 1016, y: 208 }, { x: 0, y: 112 }, cards)
  assert.ok(back[2].y > 224)
  const vertical = edgeDetour({ x: 120, y: 224 }, { x: 130, y: 700 },
    [{ x: 0, y: 310, width: 276, height: 224 }], true)
  assert.ok(vertical[2].x < 0)
})

test('搜索折叠函数只打开需要的路径，恢复的卡片避开原位上的其他函数', async () => {
  const { revealCodemapNode } = await import('../src/codemap.js')
  const doc = {
    direction: 'LR',
    nodes: [
      { id: 'a', collapsed: true, position: { x: 0, y: 0 } },
      { id: 'b', collapsed: true, position: { x: 372, y: 0 } },
      { id: 'c', position: { x: 744, y: 0 } },
      { id: 'other', collapsed: true, position: { x: 372, y: 0 } },
    ],
    edges: [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'c', target: 'b' }],
  }
  const next = revealCodemapNode(doc, 'c')
  assert.equal(next.nodes[0].collapsed, false)
  assert.equal(next.nodes[1].collapsed, false)
  assert.ok(next.nodes[1].position.y >= 224 + 48)
  assert.deepEqual(next.nodes[3], doc.nodes[3])
  assert.equal(doc.nodes[1].position.y, 0)
  assert.equal(revealCodemapNode(next, 'c'), next)
})
