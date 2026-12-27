const $ = (id) => document.getElementById(id)
const api = window.studio
const paths = {
  save: 'M4 3h12l5 5v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM7 3v6h9V3M7 21v-8h10v8',
  addFolder: 'M2 7a2 2 0 0 1 2-2h6l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM12 10v7m-3.5-3.5h7',
  login: 'M14 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5M3 12h12m-5-5 5 5-5 5',
  braces:
    'M8 3H7a2 2 0 0 0-2 2v4q0 3-3 3 3 0 3 3v4a2 2 0 0 0 2 2h1M16 3h1a2 2 0 0 1 2 2v4q0 3 3 3-3 0-3 3v4a2 2 0 0 1-2 2h-1',
  reset: 'M3 4v6h6M3 10a9 9 0 1 1 1 7',
  paper: 'M6 3h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM14 3v6h6M8 13h8m-8 4h5',
  file: 'M5 2h9l6 6v12a2 2 0 0 1-2 2H5V2ZM14 2v6h6M9 16l-2-2 2-2m6 0 2 2-2 2',
  folder: 'M2 7a2 2 0 0 1 2-2h6l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM2 10h20',
  history: 'M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l3 2',
  globe: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M2.5 12h19M12 2.5q-8 9.5 0 19 8-9.5 0-19Z',
  spark: 'M10 4Q9 12 2 13q7 1 8 9 1-8 8-9-7-1-8-9ZM19 2v6m-3-3h6M20 17v4m-2-2h4',
  copy: 'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM4 16q-1 0-1-2V5q0-2 2-2h9q2 0 2 2',
  refresh: 'M21 4v6h-6M3 20v-6h6M3.5 9a9 9 0 0 1 17.5 1M3 14a9 9 0 0 0 17.5 1',
  search: 'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.innerHTML = `<path d="${paths[name]}" stroke="currentColor" fill="inherit" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
  svg.setAttribute('fill', 'none')
  return svg
}
document.querySelectorAll('[data-icon]').forEach((el) => el.replaceWith(icon(el.dataset.icon)))

let state = {},
  tab = 'preview',
  busy = false,
  creating = false,
  current = null,
  rows = [],
  seq = 0
let planning = false
let dirty = false,
  saving = false,
  signingOut = false,
  switching = false
const providerName = () =>
  ({ deepseek: 'DeepSeek', chatgpt: 'ChatGPT', doubao: '豆包', gemini: 'Gemini', dsapi: 'DSAPI' })[
    state.provider
  ] || 'DeepSeek'
const inputs = () => ({
  title: $('title').value,
  template: $('template').value,
  stripMarkdown: $('stripMarkdown').checked,
  exactTitle: $('exactTitle').checked,
  inlineSkill: $('inlineSkill').checked,
  effort: $('effort').value,
})
function message(text = '', error = false) {
  $('message').textContent = text
  $('message').classList.toggle('error', error)
  $('message').hidden = !text
}
const fail = (err) => message(err.message, true)
const handle =
  (fn) =>
  (...args) =>
    Promise.resolve()
      .then(() => fn(...args))
      .catch(fail)

function resize() {
  if (state.provider === 'dsapi') return
  const { x, y, width, height } = $('web').getBoundingClientRect()
  const show = tab === 'web' && state.auth === 'ready' && !document.querySelector('dialog[open]')
  api
    .bounds(
      show
        ? { x: Math.round(x), y: Math.round(y), width: Math.floor(width), height: Math.floor(height) }
        : null,
    )
    .catch(fail)
}
function render() {
  const name = providerName()
  const direct = state.provider === 'dsapi'
  const ready = !switching && state.auth === 'ready'
  for (const button of document.querySelectorAll('[data-provider]')) {
    button.setAttribute('aria-pressed', String(button.dataset.provider === state.provider))
    button.disabled = switching || busy || signingOut || creating || !!state.pending
  }
  $('gptSettings').hidden = state.provider !== 'chatgpt'
  $('doubaoSettings').hidden = state.provider !== 'doubao'
  $('apiSettings').hidden = $('apiPanel').hidden = $('configureKey').hidden = !direct
  $('disconnected').hidden = direct
  $('configureKey').textContent = ready ? '管理 API Key' : '配置 API Key'
  $('configureKey').className = ready ? 'secondary' : 'primary compact'
  $('configureKey').disabled = busy || switching || creating || state.auth === 'checking'
  $('apiHint').textContent = ready ? '等待生成文稿' : '请先在右上角配置 API Key'
  $('webLabel').textContent = direct ? '生成进度' : name + ' 网页'
  $('loginLabel').textContent = '登录 ' + name
  $('signoutLabel').textContent = `退出 ${name} 登录？`
  $('auth').textContent = direct
    ? {
        ready: '已配置 API Key',
        checking: '正在检查密钥',
        login: '未配置 API Key',
      }[state.auth]
    : {
        ready: name + ' 已登录',
        checking: '正在检查登录',
        login: '未登录',
        offline: '连接失败',
      }[state.auth]
  $('auth').className = 'status ' + state.auth
  $('login').hidden = direct || ready
  $('login').disabled = busy || signingOut || switching
  $('logout').hidden = direct || !ready
  $('logout').disabled = busy || signingOut || switching
  $('webHint').textContent = state.auth === 'offline' ? '连接失败，请重新加载' : '请先登录 ' + name
  $('hint').textContent = busy
    ? `正在写稿，可以切换到「${$('webLabel').textContent}」查看进度。`
    : ready
      ? '填写视频标题，生成的口播文稿会显示在这里。'
      : direct
        ? '请先在右上角配置 DeepSeek 官方 API Key。'
        : `登录 ${name}，填写视频标题后即可生成口播文稿。`
  for (const id of [
    'title',
    'template',
    'insert',
    'reset',
    'skill',
    'root',
    'stripMarkdown',
    'exactTitle',
    'inlineSkill',
    'effort',
  ])
    $(id).disabled = busy || switching || creating || (!!state.pending && id !== 'root')
  const batch = state.total > 1
  $('titleCount').textContent = batch ? `共 ${state.total} 篇` : '每行一个标题'
  $('generateLabel').textContent = batch ? `按顺序生成 ${state.total} 篇文稿` : '生成口播文稿'
  $('cancel').textContent = batch ? '取消本批任务' : '取消任务'
  $('generate').hidden = busy || !!state.pending
  $('generate').disabled =
    busy ||
    creating ||
    signingOut ||
    saving ||
    !(ready && inputs().title.trim() && inputs().template.trim() && state.size && state.next)
  $('content').readOnly = saving || busy || !current?.file
  $('root').disabled ||= saving
  $('save').disabled = !dirty || saving
  $('generate').title = !ready
    ? direct
      ? '请先配置 API Key'
      : '请先登录 ' + name
    : !state.size
      ? '请选择 Skill 文件'
      : !inputs().title.trim()
        ? '请输入视频标题'
        : '⌘ Enter'
  $('cancel').hidden = !busy || !!state.pending
  $('retry').hidden = busy || !state.pending
  $('refresh').hidden = tab === 'preview' || busy || (direct && tab === 'web')
  $('filename').textContent = state.skill?.split('/').pop()
  $('skill').title = state.skill
  $('filesize').textContent = state.size
    ? `Markdown  ·  ${(state.size / 1024).toFixed(1)} KB`
    : '文件不可用，请重新选择'
  $('filesize').classList.toggle('error', !state.size)
  $('rootpath').textContent = state.root
  $('root').title = state.root
  const next = state.next
  $('reserve').disabled =
    busy || switching || creating || planning || !!state.pending || !inputs().title.trim() || !next
  const allReserved = state.total && state.reservedCount === state.total
  $('reserved').hidden = !state.reservedCount || busy
  $('reserved').textContent = batch ? `已创建 ${state.reservedCount}/${state.total}` : '已创建'
  $('reserveText').textContent = creating
    ? '正在创建…'
    : batch
      ? allReserved
        ? '打开工作目录'
        : '批量创建项目文件夹'
      : allReserved
        ? '打开项目文件夹'
        : '立即创建项目文件夹'
  $('reserve').title = batch ? state.root : next?.file || ''
  $('episode').textContent = next ? `${next.day} · 第 ${next.number} 条` : '目录不可用'
  const position = next?.reserved ? '已创建项目文件夹' : '预计保存位置'
  $('outputLabel').textContent = batch ? `${busy && state.stage ? '当前篇' : '首篇'} · ${position}` : position
  $('destination').textContent = next ? `${next.name} / 口播文稿.md` : '请检查工作目录权限'
  $('destination').title = next?.file || ''
  resize()
}
async function refreshPlan() {
  const n = ++seq
  try {
    const patch = await api.plan(inputs().title)
    if (n === seq) Object.assign(state, patch)
  } finally {
    if (n === seq) {
      planning = false
      render()
    }
  }
}
function display(doc) {
  current = doc
  markDirty(false)
  $('empty').hidden = !!doc
  $('document').hidden = !doc
  if (!doc) return
  $('docTitle').textContent = doc.name || doc.title
  $('docTitle').title = doc.file || doc.title
  $('reveal').hidden = !doc.file
  $('save').hidden = !doc.file
  $('content').value = doc.content
  updateCount()
  $('content').scrollTop = 0
}
function markDirty(value) {
  if (dirty === value) return
  dirty = value
  api.dirty(dirty).catch(fail)
  $('save').disabled = !dirty || saving
}
function updateCount() {
  const text = $('content').value
  const note = dirty ? '未保存' : current.file ? '口播文稿.md' : '尚未保存'
  $('count').textContent = `${text.replace(/\s/g, '').length} 字  ·  ${note}`
  $('count').classList.toggle('dirty', dirty)
}
$('content').oninput = () => {
  markDirty($('content').value !== current.content.replace(/\r\n?/g, '\n'))
  updateCount()
}
async function saveChanges() {
  if (saving || !dirty || !current?.file) return
  saving = true
  render()
  try {
    const { name, file, content } = current
    current = await api.updateScript({ name, file, original: content, text: $('content').value })
    markDirty(false)
    updateCount()
    message('已保存修改')
  } catch (err) {
    $('content').focus()
    throw err
  } finally {
    saving = false
    render()
  }
}
async function canLeave() {
  if (saving) return false
  if (!dirty) return true
  const modal = $('unsaved')
  modal.returnValue = 'cancel'
  modal.showModal()
  resize()
  await new Promise((resolve) => modal.addEventListener('close', resolve, { once: true }))
  resize()
  if (modal.returnValue === 'save') await saveChanges()
  else if (modal.returnValue === 'discard') display(current)
  return !dirty
}
function list() {
  const query = $('search').value.trim().toLowerCase()
  $('list').replaceChildren()
  for (const row of rows.filter((item) => item.name.toLowerCase().includes(query))) {
    const btn = document.createElement('button')
    const text = document.createElement('span')
    const date = document.createElement('small')
    text.textContent = row.title
    date.textContent = `${row.day} · 第 ${row.number} 条`
    btn.className = 'row'
    btn.title = row.name
    btn.append(icon('paper'), text, date)
    btn.onclick = handle(async () => {
      display(await api.read(row.name))
      await select('preview')
    })
    $('list').append(btn)
  }
  if (!$('list').childElementCount) $('list').textContent = query ? '没有匹配的文稿' : '工作目录中还没有文稿'
}
async function select(next) {
  if (tab !== next && !(await canLeave())) return
  tab = next
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    $(btn.dataset.tab).hidden = tab !== btn.dataset.tab
    btn.classList.toggle('active', btn.dataset.tab === tab)
  })
  if (tab === 'preview' && state.pending) display(state.pending)
  render()
  if (tab === 'history') {
    rows = await api.history()
    list()
  }
}
async function start(retry = false) {
  if (busy || (!retry && ($('generate').disabled || state.pending))) return
  if (!(await canLeave())) return
  busy = true
  seq++
  message('正在准备')
  render()
  try {
    if (!retry) {
      await api.edit(inputs())
      display(null)
      if (state.provider === 'dsapi') {
        $('apiEmpty').hidden = true
        $('apiLive').hidden = false
        $('apiText').textContent = ''
        $('apiTitle').textContent = '准备生成文稿'
        $('apiProgress').textContent = ''
        $('apiUsage').textContent = ''
      }
      await select('web')
    }
    const doc = await (retry ? api.retry() : api.generate())
    if (state.provider === 'dsapi') $('apiProgress').textContent = '已保存 · 以下为生成原文'
    state.pending = null
    display(doc)
    await select('preview')
    if (doc.completed > 1) message(`已保存全部 ${doc.completed} 篇，可在历史文稿中查看`)
    else if (doc.remaining) message(`已保存当前文稿，还有 ${doc.remaining} 篇可继续生成`)
    else message(`已保存至 ${doc.day}第 ${doc.number} 条目录`)
  } catch (error) {
    if (state.provider === 'dsapi') $('apiProgress').textContent = error.message
    if (state.pending) await select('preview')
    fail(error)
  } finally {
    busy = false
    state.stage = null
    render()
    await refreshPlan()
  }
}

api.listen(({ saved, remaining, apiText, apiUsage, ...patch }) => {
  if (apiText !== undefined) {
    if (apiUsage) {
      const { searches, pages } = apiUsage
      $('apiUsage').textContent =
        searches || pages ? ` · 搜索 ${searches} 次 · 读取网页 ${pages} 次` : ' · 本篇未调用联网工具'
    }
    const text = $('apiText')
    const follow = text.scrollHeight - text.scrollTop - text.clientHeight < 60
    text.textContent = apiText
    if (follow) text.scrollTop = text.scrollHeight
    return
  }
  if (patch.provider) {
    $('apiEmpty').hidden = false
    $('apiLive').hidden = true
    $('apiText').textContent = ''
  }
  if (saved) display(saved)
  if (remaining !== undefined) {
    $('title').value = remaining
    state.title = remaining
  }
  Object.assign(state, patch)
  if (patch.error) message(patch.error, true)
  if (patch.progress) {
    const stage = state.stage
    if (state.provider === 'dsapi') {
      if (patch.stage) {
        $('apiTitle').textContent = stage.title
        $('apiUsage').textContent = ''
        $('apiText').textContent = ''
      }
      $('apiProgress').textContent = patch.progress
    }
    message(stage?.total > 1 ? `第 ${stage.index}/${stage.total} 篇 · ${patch.progress}` : patch.progress)
    $('cancel').disabled = patch.progress === '正在保存文稿'
  }
  render()
})
api
  .initial()
  .then((initial) => {
    state = { ...initial, ...state }
    $('title').value = state.title
    $('template').value = state.template
    $('stripMarkdown').checked = state.stripMarkdown
    $('exactTitle').checked = state.exactTitle
    $('inlineSkill').checked = state.inlineSkill
    $('effort').value = state.effort
    render()
    if (state.pending) display(state.pending)
    new ResizeObserver(resize).observe($('web'))
    window.addEventListener('focus', () => {
      if (!busy) refreshPlan().catch(fail)
    })
    setInterval(() => {
      if (!busy) refreshPlan().catch(fail)
    }, 15000)
  })
  .catch(fail)

document
  .querySelectorAll('[data-tab]')
  .forEach((btn) => (btn.onclick = handle(() => select(btn.dataset.tab))))
for (const button of document.querySelectorAll('[data-provider]')) {
  button.onclick = handle(async () => {
    const id = button.dataset.provider
    if (id === state.provider || switching) return
    switching = true
    render()
    try {
      await api.selectProvider(id)
      message()
    } finally {
      switching = false
      render()
    }
  })
}
$('refresh').onclick = handle(() => (tab === 'web' ? api.refresh() : select('history')))
let removingKey = false
function resetKeyForm() {
  removingKey = false
  $('removeKey').textContent = '清除密钥'
  $('keyNote').hidden = true
  $('saveKey').disabled = !$('apiKey').value.trim()
}
$('configureKey').onclick = () => {
  const configured = state.auth === 'ready'
  $('apiKey').placeholder = configured ? '输入新密钥以替换已保存的密钥' : '粘贴 DeepSeek API Key'
  $('removeKey').hidden = !configured
  resetKeyForm()
  $('keyDialog').showModal()
}
$('apiKey').oninput = resetKeyForm
$('cancelKey').onclick = () => $('keyDialog').close()
$('keyDialog').onclose = () => {
  $('apiKey').value = ''
}
async function saveKey(value) {
  const dialog = $('keyDialog')
  $('keyForm').inert = $('apiKey').disabled = true
  dialog.oncancel = (event) => event.preventDefault()
  try {
    await api.setApiKey(value)
    dialog.close()
    message(value === null ? '已清除本机 API Key' : '已加密保存 API Key')
  } catch (error) {
    $('keyNote').hidden = false
    $('keyNote').textContent = error.message
  } finally {
    $('keyForm').inert = $('apiKey').disabled = false
    dialog.oncancel = null
  }
}
$('keyForm').onsubmit = (event) => {
  event.preventDefault()
  if (!$('saveKey').disabled) void saveKey($('apiKey').value.trim())
}
$('removeKey').onclick = () => {
  if (removingKey) return void saveKey(null)
  removingKey = true
  $('apiKey').value = ''
  $('saveKey').disabled = true
  $('removeKey').textContent = '确认清除'
  $('keyNote').hidden = false
  $('keyNote').textContent = '清除本机密钥后，需重新填写才能使用 DSAPI。'
}
$('login').onclick = handle(() => api.login())
$('logout').onclick = handle(async () => {
  const dialog = $('signout')
  dialog.returnValue = 'cancel'
  dialog.showModal()
  resize()
  await new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }))
  resize()
  if (dialog.returnValue !== 'confirm') return
  signingOut = true
  render()
  try {
    if (await api.logout()) {
      if (tab === 'web') await select('preview')
      message(`已退出 ${providerName()}，可重新登录其他账号`)
    }
  } finally {
    signingOut = false
    render()
  }
})
$('save').onclick = handle(saveChanges)
$('generate').onclick = handle(() => start())
$('retry').onclick = handle(() => start(true))
$('cancel').onclick = handle(() => api.cancel())
$('reveal').onclick = handle(() => api.reveal(current.name))
$('folder').onclick = handle(() => api.folder())
$('reserve').onclick = handle(async () => {
  creating = true
  render()
  try {
    const title = inputs().title
    if (state.reservedCount === state.total && state.total > 1) await api.folder()
    else if (state.total === 1 && state.next?.reserved) await api.project(title)
    else {
      const previous = state.reservedCount
      Object.assign(state, await api.reserve(title))
      message(
        state.total > 1 ? `新建 ${state.reservedCount - previous} 个文件夹，已备好 ${state.total} 篇` : '',
      )
    }
  } finally {
    creating = false
    await refreshPlan()
  }
})
$('search').oninput = list
$('copy').onclick = handle(async () => {
  await navigator.clipboard.writeText($('content').value)
  $('copy').lastChild.textContent = '已复制'
  setTimeout(() => {
    $('copy').lastChild.textContent = '复制全文'
  }, 1400)
})
for (const key of ['root', 'skill'])
  $(key).onclick = handle(async () => {
    if (key === 'root' && !(await canLeave())) return
    const patch = await api.choose(key)
    if (state.root !== patch.root && !state.pending) display(null)
    Object.assign(state, patch)
    await refreshPlan()
    if (tab === 'history') await select(tab)
  })
function changed() {
  if (inputs().title !== state.title) {
    planning = true
  }
  state.title = inputs().title
  if (!state.pending) message()
  api.edit(inputs()).catch(fail)
  render()
  refreshPlan().catch(fail)
}
$('title').oninput = $('template').oninput = changed
for (const key of ['effort', 'stripMarkdown', 'exactTitle', 'inlineSkill']) $(key).onchange = changed
$('insert').onclick = () => {
  const field = $('template')
  field.setRangeText('{{标题}}', field.selectionStart, field.selectionEnd, 'end')
  field.focus()
  changed()
}
$('reset').onclick = () => {
  $('confirm').showModal()
  resize()
}
$('confirm').onclose = () => {
  resize()
  if ($('confirm').returnValue === 'ok') {
    $('template').value = state.defaultPrompt
    changed()
    $('confirm').returnValue = ''
  }
}
document.addEventListener('keydown', (event) => {
  if (!(event.metaKey || event.ctrlKey) || document.querySelector('dialog[open]')) return
  if (event.key.toLowerCase() === 's') {
    event.preventDefault()
    saveChanges().catch(fail)
  } else if (event.key === 'Enter' && event.target !== $('content')) {
    event.preventDefault()
    start().catch(fail)
  }
})
