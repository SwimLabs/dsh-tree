// These scenarios exercise the editors and native turn views of expanded cards.
// Keep the overview default in other scenarios, including Code Map.
module.exports = page => page.addInitScript(() => {
  const key = 'dsh-study-tree:view:v1'
  if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ viewMode: 'cards' }))
})
