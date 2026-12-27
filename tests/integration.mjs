import { app, BrowserWindow, session } from 'electron'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { mkdtempSync, rmSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { partition, createStudio } from '../app/studio.mjs'
import { defaults, dayLabel, FILENAME } from '../app/library.mjs'

const temp = mkdtempSync(join(tmpdir(), 'xiegao-integration-'))
app.setPath('userData', temp)
const home = 'https://chat.deepseek.com/'
const fixture = `<!doctype html><meta charset="utf-8"><textarea></textarea>
<div id="think" aria-pressed="false">深度思考</div>
<div id="search" aria-pressed="true">智能搜索</div>
<input type="file" accept=".md"><div><span id="attachment"></span></div>
<button id="submit" aria-label="发送" disabled>发送</button>
<div id="reply" data-virtual-list-item-key="answer"><p>这里是思考内容</p></div>
<script>
const toggle = document.querySelector('#think')
toggle.onclick = () => toggle.setAttribute('aria-pressed',toggle.getAttribute('aria-pressed')==='false'?'true':'false')
const send = document.querySelector('#submit')
const file = document.querySelector('input')
file.onchange = async () => {
  document.querySelector('#attachment').textContent = file.files[0].name
  window.uploadedSkill = await file.files[0].text()
  if (window.uploadedSkill) setTimeout(()=>send.disabled=false,400)
}
send.onclick = () => {
  window.sent = [toggle.getAttribute('aria-pressed'),document.querySelector('#search').getAttribute('aria-pressed'),document.querySelector('textarea').value]
  const log = JSON.parse(sessionStorage.getItem('sent') || '[]')
  log.push(window.sent[2])
  sessionStorage.setItem('sent', JSON.stringify(log))
  document.querySelector('textarea').value = ''
  history.pushState(null,'','/a/chat/s/example')
  send.setAttribute('aria-label','停止生成')
  const reply = document.querySelector('#reply')
  reply.innerHTML += '<div class="ds-assistant-message-main-content"><p>半截</p></div>'
  setTimeout(() => {
    send.setAttribute('aria-label','发送')
    reply.innerHTML += '<button aria-label="copy">复制</button>'.repeat(3)
    setTimeout(() => {
      const title = window.sent[2].split('\\n')[0]
      const opening = title === '《模拟视频》' ? '<h1>测试</h1>' :
        title === '《第二期》' ? '<p>大家好，我是老朋友。</p>' : '<h1>' + title + '</h1>'
      reply.querySelector('.ds-assistant-message-main-content').innerHTML = opening + '<p>全文<strong>结束</strong><a href="https://example.org"><span class="ds-markdown-cite">-4</span></a></p>'
    },900)
  },650)
}
</script>`
async function until(condition) {
  for (let i = 0; i < 150; i++) {
    if (await condition()) return
    await wait(100)
  }
  throw new Error('等待超时 ' + condition)
}

async function test() {
  const shown = []
  app.on('browser-window-created', (_, win) => {
    win.on('show', () => shown.push(win.getTitle()))
  })
  const downloads = await mkdtemp(join(temp, 'downloads-'))
  const { root, skill } = defaults(downloads)
  await mkdir(root)
  const source = await readFile(skill, 'utf8')
  const oldPath = join(root, '硬核李奥深度内容生产skill.md')
  await writeFile(oldPath, 'legacy copy must not be uploaded')
  await writeFile(join(temp, 'writing.json'), JSON.stringify({ skill: oldPath }))
  let signedIn = false
  let page = fixture
  session.fromPartition(partition).protocol.handle('https', (request) => {
    const url = new URL(request.url)
    if (url.pathname === '/sign_in')
      return new Response('<p>登录</p>', { headers: { 'content-type': 'text/html' } })
    if (!signedIn) return Response.redirect(home + 'sign_in')
    return new Response(page, { headers: { 'content-type': 'text/html' } })
  })
  const { window, chat } = await createStudio({ downloads, show: false })
  const ui = (code) => window.webContents.executeJavaScript(code)
  const web = (code) => chat.executeJavaScript(code)
  await until(() => ui('state.auth === "login"'))
  assert.equal(await ui('state.skill'), skill)
  assert.equal(await ui('$("inlineSkill").checked'), false)
  await ui('$("title").value="模拟视频"; changed()')
  await until(() => ui('!$("reserve").disabled'))
  assert.equal(await ui('$("generate").disabled'), true)
  await assert.rejects(ui('api.generate()'), /登录/)
  await ui('$("reserve").click()')
  await until(() => ui('!!state.next?.reserved && !creating'))
  const name = dayLabel() + '1-模拟视频'
  assert.equal(await ui('state.next.name'), name)
  await ui('api.reserve("模拟视频")')
  await mkdir(join(root, dayLabel() + '2-外部项目'))
  await ui('refreshPlan()')
  assert.equal(await ui('state.next.name'), name)
  await ui('$("login").click()')
  await until(() => BrowserWindow.getAllWindows().length === 2)
  const popup = BrowserWindow.getAllWindows().find((win) => win !== window)
  await until(() => popup.webContents.getURL().includes('sign_in'))
  signedIn = true
  await popup.loadURL(home)
  await until(() => ui('state.auth === "ready" && !$("generate").disabled'))
  assert.equal(await web('window.sent'), undefined)
  assert.equal(popup.isDestroyed(), true)
  await ui('start()')
  const sent = await web('window.sent')
  assert.equal(await web('window.uploadedSkill'), source)
  assert.equal(sent[0], 'true')
  assert.equal(sent[1], 'true')
  assert.ok(sent[2].startsWith('《模拟视频》'))
  assert.equal(await readFile(join(root, name, FILENAME), 'utf8'), '# 测试\n\n全文**结束**\n')
  assert.equal(await ui('state.next.number'), 3)
  assert.equal(await ui('current.name'), name)
  assert.equal(await ui('$("content").readOnly'), false)
  await ui(
    '$("content").value += "修改第一处"; $("content").dispatchEvent(new Event("input")); $("save").click()',
  )
  await until(() => ui('!dirty && !saving'))
  assert.ok((await readFile(join(root, name, FILENAME), 'utf8')).endsWith('修改第一处'))
  assert.equal(await ui('(async()=>{await select("history");return rows.length})()'), 1)
  await ui('document.querySelector(".row").click()')
  await until(() => ui('tab==="preview"'))
  await ui(
    '$("content").value += "修改第二处"; $("content").dispatchEvent(new Event("input"));document.dispatchEvent(new KeyboardEvent("keydown",{key:"s",metaKey:true}))',
  )
  await until(() => ui('!dirty && !saving'))
  assert.ok((await readFile(join(root, name, FILENAME), 'utf8')).endsWith('修改第一处修改第二处'))
  await ui(
    '$("content").value = "不保存"; $("content").dispatchEvent(new Event("input"));document.querySelector("[data-tab=history]").click()',
  )
  await until(() => ui('$("unsaved").open'))
  await ui('$("unsaved").close("cancel")')
  assert.equal(await ui('dirty && tab==="preview"'), true)
  await ui('display(current)')
  await ui('$("generate").click()')
  await until(() => ui('busy && $("message").textContent.includes("上传")'))
  await ui('$("cancel").click()')
  await until(() => ui('!busy'))
  assert.equal((await readdir(root)).length, 3)
  assert.equal(await web('window.sent'), undefined)
  await web('localStorage.setItem("test", "1"); sessionStorage.setItem("test","2"); document.cookie="test=3"')
  assert.equal((await chat.session.cookies.get({ name: 'test' })).length, 1)
  signedIn = false
  await ui('$("logout").click()')
  await until(() => ui('$("signout").open'))
  await ui('$("signout").close("confirm")')
  await until(() => ui('state.auth==="login" && !signingOut'))
  assert.equal((await chat.session.cookies.get({ name: 'test' })).length, 0)
  assert.equal(await ui('$("generate").disabled'), true)
  await ui('$("login").click()')
  await until(() => BrowserWindow.getAllWindows().length === 2)
  const second = BrowserWindow.getAllWindows().find((win) => win !== window)
  await until(() => second.webContents.getURL().includes('sign_in'))
  signedIn = true
  await second.loadURL(home)
  await until(() => ui('state.auth==="ready"'))
  assert.equal(await web('localStorage.getItem("test") || sessionStorage.getItem("test")'), null)
  assert.equal(await web('window.sent'), undefined)
  assert.equal(await ui('$("title").value'), '模拟视频')
  assert.ok((await readFile(join(root, name, FILENAME), 'utf8')).endsWith('修改第二处'))

  // Ten lines, one repeated title, blank lines, and a folder added externally.
  const titles = [
    '怎么算拥有政治头脑？',
    '第二期',
    '第二期',
    '第4期',
    '第5期',
    '第6期',
    '第7期',
    '第8期',
    '第9期',
    '第10期',
  ]
  const input = titles.join('\r\n \r\n')
  await ui(
    '$("title").value=' +
      JSON.stringify(input) +
      '; changed(); $("stripMarkdown").click(); $("exactTitle").click()',
  )
  await until(() => ui('state.total === 10 && !$("reserve").disabled'))
  await ui('$("reserve").click()')
  await until(() => ui('state.reservedCount===10 && !creating'))
  await ui('api.reserve($("title").value)')
  const dirs = await readdir(root)
  assert.equal(dirs.length, 13)
  const names = titles.map((t, i) => dayLabel() + (i + 3) + '-' + t)
  for (const dir of names) assert.ok(dirs.includes(dir))
  await mkdir(join(root, dayLabel() + '13-手动创建'))
  const config = JSON.parse(await readFile(join(temp, 'writing.json'), 'utf8'))
  assert.equal(config.stripMarkdown, true)
  assert.equal(config.exactTitle, true)
  assert.equal(config.projects.length, 10)
  await ui('start()')
  const prompts = await web('JSON.parse(sessionStorage.getItem("sent"))')
  assert.deepEqual(
    prompts.map((p) => p.split('\n')[0]),
    titles.map((t) => '《' + t + '》'),
  )
  for (const [i, dir] of names.entries()) {
    const intro = titles[i] === '第二期' ? '大家好，我是老朋友。\n\n' : ''
    assert.equal(await readFile(join(root, dir, FILENAME), 'utf8'), titles[i] + '\n\n' + intro + '全文结束\n')
  }
  assert.equal(await ui('current.name'), names.at(-1))
  assert.equal(await ui('$("content").value'), titles.at(-1) + '\n\n全文结束\n')
  assert.equal(await ui('state.next.number'), 14)
  assert.equal((await readdir(root)).length, 14)
  console.log('✓ 10 篇顺序生成、同名分期、批量预建及复用、纯文本和首行校正')

  // Without pre-creating, save the first title and cancel while uploading the second.
  await ui('$("title").value="先完成\\n中途取消\\n未发送"; changed()')
  await until(() => ui('state.total===3 && !$("generate").disabled'))
  await ui('$("generate").click()')
  await until(() => ui('state.stage?.index===2 && $("message").textContent.includes("上传")'))
  await ui('$("cancel").click()')
  await until(() => ui('!busy && state.total===2'))
  assert.equal(await ui('$("title").value'), '中途取消\n未发送')
  assert.equal(await ui('current.name'), dayLabel() + '14-先完成')
  assert.equal(await readFile(join(root, dayLabel() + '14-先完成', FILENAME), 'utf8'), '先完成\n\n全文结束\n')
  assert.equal((await readdir(root)).length, 15)
  assert.equal(await web('JSON.parse(sessionStorage.getItem("sent")).length'), 11)
  assert.equal(JSON.parse(await readFile(join(temp, 'writing.json'), 'utf8')).title, '中途取消\n未发送')
  console.log('✓ 未预建时自动建目录、中途取消保留已保存稿及剩余标题')
  page = fixture.replace('</script>', 'file.remove(); send.disabled=false;</script>')
  await ui('$("title").value="纯文本"; $("template").value="写{{标题}}"; $("inlineSkill").click()')
  await ui('start()')
  assert.equal(await web('window.uploadedSkill'), undefined)
  assert.deepEqual(await web('window.sent'), [
    'true',
    'true',
    '写纯文本\n-\n硬核李奥深度内容生产skill.md\n\n' + source.replace(/\r\n?/g, '\n'),
  ])
  const settings = JSON.parse(await readFile(join(temp, 'writing.json'), 'utf8'))
  assert.equal(settings.inlineSkill, true)
  assert.equal(settings.template, '写{{标题}}')
  assert.equal(await ui('current.name'), dayLabel() + '15-纯文本')
  console.log('✓ DeepSeek 无上传控件时拼接内置 Skill 全文，保留模板并记住开关')
  assert.deepEqual(shown, [], 'The isolated test must not display a window')
  window.destroy()
}

app
  .whenReady()
  .then(test)
  .then(() => {
    console.log(
      '✓ 独立登录、预建与复用目录、附件上传、深度思考、流式回复、预览编辑、历史编辑、取消、清除会话及重新登录',
    )
    app.exit(0)
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
app.on('quit', () => {
  rmSync(temp, { recursive: true, force: true })
})
