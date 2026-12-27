import { app, BrowserWindow, session } from 'electron'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { createStudio, partition } from '../app/studio.mjs'
import { chatgpt } from '../app/chatgpt.mjs'
import { dayLabel, FILENAME } from '../app/library.mjs'

const temp = mkdtempSync(join(tmpdir(), 'xiegao-chatgpt-'))
app.setPath('userData', temp)
const guest =
  '<button onclick="window.opened=true">登录</button><div contenteditable="true" class="ProseMirror"></div>'
const fixture = String.raw`<button aria-label="打开个人资料菜单"></button>
<div data-composer-surface-variant="example">
  <div contenteditable="true" class="ProseMirror"></div>
  <input type="file" accept="image/*">
  <input type="file" aria-label="附加文件" hidden>
  <button id="model" aria-label="选择 ChatGPT 模型">6.2 Sol 高</button>
  <button id="send" aria-label="发送">发送</button>
  <div id="file"></div>
</div>
<div role="menu" hidden>
  <div role="menuitem" aria-label="选择模型" id="picker">默认</div>
  <div role="menuitemradio" aria-checked="false" hidden id="option">GPT-6.3 Astra</div>
  <div role="menuitem" tabindex="-1" aria-label="强度" id="intensity"></div>
  <span role="slider" aria-valuemin="0" aria-valuenow="2">推理强度</span>
</div>
<script>
const menu = document.querySelector('[role=menu]')
const slider = document.querySelector('[role=slider]')
const model = document.querySelector('#model')
const option = document.querySelector('#option')
let effort = 2
model.onclick = () => { menu.hidden = false }
picker.onclick = () => { option.hidden = false }
option.onclick = () => { option.setAttribute('aria-checked','true') }
intensity.onkeydown = (e) => {
  if (!/^Arrow/.test(e.key)) return
  effort += e.key === 'ArrowLeft' ? -1 : 1
  slider.setAttribute('aria-valuenow',effort)
}
document.onkeydown = (e) => {
  if (e.key !== 'Escape') return
  menu.hidden = true
  if (option.getAttribute('aria-checked') === 'true') model.textContent = '6.3 Astra ' + ['轻度','中','高'][effort]
}
const files = document.querySelector('input[aria-label="附加文件"]')
const editor = document.querySelector('.ProseMirror')
files.onchange = async () => {
  const name = files.files[0].name.replace('.md','(1).md')
  file.innerHTML = '<button aria-label="移除 ' + name + '"></button><span role="progressbar">正在上传</span>'
  window.contents = await files.files[0].text()
  setTimeout(() => file.querySelector('span').remove(),1200)
}
send.onclick = () => {
  if (send.getAttribute('aria-label') === '停止') { window.stopped=true; return }
  const log = JSON.parse(localStorage.getItem('log') || '[]')
  log.push([model.textContent,editor.innerText.trim(),window.contents,!!file.querySelector('span')])
  localStorage.setItem('log', JSON.stringify(log))
  send.setAttribute('aria-label','停止')
  history.pushState(null, '', '/c/local-chatgpt%3Atest')
  setTimeout(()=>history.replaceState(null,'','/c/test' + log.length),620)
  const turn=document.createElement('section')
  turn.setAttribute('data-turn-key','turn1')
  turn.innerHTML='<div data-content-search-unit-key="example:user"><div class="markdown">提问</div></div><div data-content-search-unit-key="example:assistant"><details><div class="markdown">思考</div></details><div data-final-response><div class="markdown">半截</div></div></div>'
  turn.querySelector('[data-content-search-unit-key="example:user"]').textContent = editor.innerText
  document.body.append(turn)
  setTimeout(() => {
    send.setAttribute('aria-label','发送')
    turn.insertAdjacentHTML('beforeend','<div data-talvt-turn-state="complete"></div>')
    setTimeout(()=>turn.querySelector('[data-final-response] .markdown').innerHTML='<p>大家好。</p><p>文稿<strong>正文</strong><button>复制</button></p>',650)
  },700)
}
</script>`

async function until(condition) {
  for (let i = 0; i < 200; i++) {
    if (await condition()) return
    await wait(100)
  }
  throw new Error('等待超时 ' + condition)
}

async function test() {
  const root = join(temp, 'projects')
  const skill = join(temp, 'test_Skill.md')
  await writeFile(skill, '本地测试文件')
  const config = join(temp, 'writing.json')
  await writeFile(
    config,
    JSON.stringify({
      title: '第一篇\n第二篇',
      template: '《{{标题}}》\n正文',
      root,
      customSkill: skill,
      stripMarkdown: true,
      exactTitle: true,
    }),
  )
  let signedIn = false
  let page = fixture
  const reply = (html) =>
    new Response('<!doctype html><meta charset="utf-8">' + html, { headers: { 'content-type': 'text/html' } })
  const ds = session.fromPartition(partition)
  const gpt = session.fromPartition(chatgpt.partition)
  ds.protocol.handle('https', () => reply('<textarea></textarea>'))
  gpt.protocol.handle('https', () => reply(signedIn ? page : guest))
  const studio = await createStudio({ downloads: temp, show: false })
  const ui = (code) => studio.window.webContents.executeJavaScript(code)
  const web = (code) => studio.chat.executeJavaScript(code)
  await until(() => ui('state.auth==="ready"'))
  await web('document.cookie="ds=untouched"')
  await ui('document.querySelector("[data-provider=chatgpt]").click()')
  await until(() => ui('state.auth==="login" && state.provider==="chatgpt"'))
  assert.ok(studio.view.getBounds().width > 0)
  assert.equal(await ui('$("generate").disabled'), true)
  await assert.rejects(ui('api.generate()'), /登录 ChatGPT/)
  assert.equal(await ui('$("effort").value'), 'medium')
  await ui('$("login").click()')
  await until(() => BrowserWindow.getAllWindows().length === 2)
  const popup = BrowserWindow.getAllWindows().find((win) => win !== studio.window)
  await until(() => popup.webContents.executeJavaScript('window.opened'))
  signedIn = true
  await popup.loadURL(chatgpt.HOME)
  await until(() => ui('state.auth==="ready" && !$("generate").disabled'))
  assert.equal(await web('localStorage.getItem("log")'), null)
  await ui('$("reserve").click()')
  await until(() => ui('!creating && state.reservedCount === 2'))
  await ui('$("generate").click()')
  await until(() => ui('busy && state.stage?.index===1'))
  await assert.rejects(ui('api.selectProvider("deepseek")'), /当前任务/)
  assert.ok(await ui('$("effort").disabled'))
  await until(() => ui('!busy'))
  assert.ok(await ui('current?.file'), await ui('$("message").textContent'))
  assert.deepEqual(
    await web('JSON.parse(localStorage.getItem("log"))'),
    ['第一篇', '第二篇'].map((title) => ['6.3 Astra 中', '《' + title + '》\n正文', '本地测试文件', false]),
  )
  for (const [n, title] of ['第一篇', '第二篇'].entries()) {
    assert.equal(
      await readFile(join(root, dayLabel() + (n + 1) + '-' + title, FILENAME), 'utf8'),
      title + '\n\n大家好。\n\n文稿正文\n',
    )
  }
  console.log('✓ ChatGPT 登录校验、自动选 Astra 中、同名附件、分篇发送、完整回复和目录复用')
  await ui('$("title").value="第三篇"; $("effort").value="low"; changed()')
  await ui('start()')
  assert.equal(await web('JSON.parse(localStorage.getItem("log"))[2][0]'), '6.3 Astra 轻度')
  const saved = JSON.parse(await readFile(config, 'utf8'))
  assert.equal(saved.effort, 'low')
  assert.equal(saved.provider, 'chatgpt')
  page = fixture.replace('aria-checked="false"', 'aria-disabled="true" aria-checked="false"')
  await ui('start()')
  assert.match(await ui('$("message").textContent'), /无法选择 GPT-6.3 Astra/)
  assert.equal(await web('JSON.parse(localStorage.getItem("log")).length'), 3)
  page = fixture.replace('window.contents =', "model.textContent = '6.2 Sol 中'; window.contents =")
  await ui('start()')
  assert.match(await ui('$("message").textContent'), /模型或推理强度不符/)
  assert.equal(await web('JSON.parse(localStorage.getItem("log")).length'), 3)
  page = fixture
  await ui('$("title").value="取消本篇\\n不发送下一篇";changed()')
  await ui('$("generate").click()')
  await until(() => ui('busy && $("message").textContent.includes("等待 ChatGPT 回复")'))
  await ui('$("cancel").click()')
  await until(() => ui('!busy'))
  assert.equal(await web('window.stopped'), true)
  assert.equal(await web('JSON.parse(localStorage.getItem("log")).length'), 4)
  assert.equal(await ui('$("title").value'), '取消本篇\n不发送下一篇')
  page = fixture.replace('</script>', 'document.querySelectorAll("input").forEach(el=>el.remove())</script>')
  await ui('$("title").value="纯文本"; $("inlineSkill").click()')
  await ui('start()')
  assert.deepEqual(await web('JSON.parse(localStorage.getItem("log"))[4]'), [
    '6.3 Astra 轻度',
    '《纯文本》\n正文\n-\ntest_Skill.md\n\n本地测试文件',
    null,
    false,
  ])
  assert.equal(await ui('current.name'), dayLabel() + '4-纯文本')
  await ui('$("title").value="取消本篇\\n不发送下一篇";$("inlineSkill").click()')
  console.log('✓ ChatGPT 在无文件控件时保留模型设置并发送 Skill 全文')
  await ui('api.logout()')
  assert.equal((await ds.cookies.get({ name: 'ds' })).length, 1)
  await ui('api.selectProvider("deepseek")')
  await until(() => ui('state.auth==="ready" && state.provider==="deepseek"'))
  assert.equal(await ui('$("title").value'), '取消本篇\n不发送下一篇')
  assert.ok(await ui('$("gptSettings").hidden'))
  assert.equal(await ui('$("webLabel").textContent'), 'DeepSeek 网页')
  studio.window.destroy()
  console.log('✓ 低强度、本机设置、无权限停止发送、两个平台独立退出、保留配置')
}

app
  .whenReady()
  .then(test)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
app.on('quit', () => rmSync(temp, { recursive: true, force: true }))
