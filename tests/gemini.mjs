import { app, session, BrowserWindow } from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { createStudio, partition } from '../app/studio.mjs'
import { gemini } from '../app/gemini.mjs'
import { dayLabel, FILENAME } from '../app/library.mjs'

const temp = mkdtempSync(join(tmpdir(), 'xiegao-gemini-'))
app.setPath('userData', temp)
const editor =
  '<rich-textarea><div class="ql-editor" contenteditable="true" role="textbox"></div></rich-textarea>'
const guest = '<button onclick="window.opened=true">登录</button>' + editor
const page = String.raw`<a href="https://accounts.google.com/SignOutOptions">账号</a>
<div class="text-input-field">
  <uploader><input type="file" accept="image/*"></uploader>
  <images-files-uploader><input type="file" accept=".pdf,.md"></images-files-uploader>
  ${editor}
  <div id="chips"></div>
  <button id="send" aria-label="发送">发送</button>
</div>
<div id="turn" class="conversation-container"></div>
<script>
const editor = document.querySelector('.ql-editor')
const upload = document.querySelector('images-files-uploader input')
upload.onchange = async () => {
  window.file = await upload.files[0].text()
  chips.innerHTML='<uploader-file-preview><span class="gem-attachment-text">写稿</span><mat-spinner>正在加载附件</mat-spinner></uploader-file-preview>'
  setTimeout(()=>chips.querySelector('mat-spinner').remove(),1350)
}
send.onclick = () => {
  if (send.ariaLabel === '停止回答') {
    window.stopped = true
    return
  }
  const sent=JSON.parse(localStorage.getItem('sent') || '[]')
  // Read one line per editable block like Quill. innerText also counts the
  // placeholder break in an empty block as a line.
  const prompt=Array.from(editor.childNodes, n=>n.textContent).join('\n')
  sent.push({prompt,file:window.file,loading:!!document.querySelector('mat-spinner')})
  localStorage.setItem('sent',JSON.stringify(sent))
  editor.innerText=''
  send.ariaLabel='停止回答'
  turn.innerHTML='<user-query><div class="query-text collapsed"><h5>你说 提示词摘要</h5></div></user-query>'
  for(const line of prompt.split('\n')) {
    const p=document.createElement('p')
    p.className='query-text-line'
    p.textContent=' '+line+' '
    turn.querySelector('.query-text').append(p)
  }
  setTimeout(()=>{
    history.replaceState(null,'','/app/conversation'+sent.length)
    turn.insertAdjacentHTML('beforeend','<model-response><thinking-overlay><message-content><div class="markdown">思考</div></message-content></thinking-overlay><message-content><div class="markdown" id="body" aria-busy="true">半截</div></message-content><message-actions><copy-button><button>复制</button></copy-button></message-actions></model-response>')
    setTimeout(()=>send.ariaLabel='发送',300)
    setTimeout(()=>{
      const body=document.querySelector('#body')
      body.innerHTML='<p>大家好。</p><p><strong>完整正文</strong><source-inline-chip>来源</source-inline-chip></p>'
      body.ariaBusy='false'
    },2700)
  },700)
}
</script>`

async function until(condition) {
  for (let i = 0; i < 300; i++) {
    if (await condition()) return
    await wait(100)
  }
  throw new Error('等待超时 ' + condition)
}

async function test() {
  const root = join(temp, '稿件')
  const skill = join(temp, '写稿.md')
  const config = join(temp, 'writing.json')
  await writeFile(skill, '测试内容')
  await writeFile(
    config,
    JSON.stringify({
      provider: 'gemini',
      title: '第一篇\n第二篇',
      template: '《{{标题}}》\n写稿',
      root,
      customSkill: skill,
      stripMarkdown: true,
      exactTitle: true,
    }),
  )
  let content = guest
  const ds = session.fromPartition(partition)
  await ds.cookies.set({ url: 'https://chat.deepseek.com/', name: 'fixture', value: '1' })
  session
    .fromPartition(gemini.partition)
    .protocol.handle(
      'https',
      () =>
        new Response('<!doctype html><meta charset="utf-8">' + content, {
          headers: { 'content-type': 'text/html' },
        }),
    )
  const studio = await createStudio({ downloads: temp, show: false })
  const ui = (code) => studio.window.webContents.executeJavaScript(code)
  const web = (code) => studio.chat.executeJavaScript(code)
  await until(() => ui('state.auth==="login"'))
  assert.equal(await ui('$("webLabel").textContent'), 'Gemini 网页')
  assert.equal(await ui('$("generate").disabled'), true)
  await assert.rejects(ui('api.generate()'), /登录 Gemini/)
  await ui('api.login()')
  const popup = BrowserWindow.getAllWindows().find((w) => w !== studio.window)
  await until(() => popup.webContents.executeJavaScript('window.opened'))
  content = page
  await popup.loadURL(gemini.HOME)
  await until(() => ui('state.auth==="ready"'))
  assert.ok(popup.isDestroyed())
  const prepare = () => gemini.runPage(studio.chat, 'prepare', { prompt: '标题', inlineSkill: true })
  await web('editor.innerText="未发送草稿"')
  await assert.rejects(prepare(), /未发送的文字/)
  assert.equal(await web('editor.innerText'), '未发送草稿')
  await web('editor.innerText="";chips.innerHTML="<uploader-file-preview>旧文件</uploader-file-preview>"')
  await assert.rejects(prepare(), /其他附件/)
  await web('chips.innerHTML=""')
  await ui('$("generate").click()')
  await until(() => ui('busy'))
  await until(() => ui('!busy'))
  assert.ok(await ui('current?.file'), await ui('$("message").textContent'))
  const sent = await web('JSON.parse(localStorage.getItem("sent"))')
  assert.equal(sent.length, 2)
  for (const [i, title] of ['第一篇', '第二篇'].entries()) {
    assert.deepEqual(sent[i], { prompt: '《' + title + '》\n写稿', file: '测试内容', loading: false })
    assert.equal(
      await readFile(join(root, dayLabel() + (i + 1) + '-' + title, FILENAME), 'utf8'),
      title + '\n\n大家好。\n\n完整正文\n',
    )
  }
  const check = (prompt) => gemini.runPage(studio.chat, 'output', { prompt, keys: [] })
  const other = await check('其他标题')
  assert.ok(other.unmatched && !other.html)
  await web('send.ariaLabel="停止回答"')
  assert.equal((await check(sent[1].prompt)).html, null)
  await gemini.runPage(studio.chat, 'stop')
  assert.ok(await web('window.stopped'))
  await web('turn.insertAdjacentHTML("beforeend","<user-query>其他对话</user-query>")')
  await assert.rejects(check(sent[1].prompt), /其他消息/)
  console.log('✓ Gemini 独立登录、拒绝旧草稿、等待附件、批量写稿、排除思考和引用、核对本篇回复')
  const text = '## **写稿要求**\n保留 {{标题}} <b> & 内容\n\n' + '整段测试。'.repeat(1500)
  await writeFile(skill, text)
  await ui('$("title").value="第三篇";$("inlineSkill").click();start()')
  const inline = await web('JSON.parse(localStorage.getItem("sent")).at(-1)')
  assert.deepEqual(inline, { prompt: '《第三篇》\n写稿\n-\n写稿.md\n\n' + text, loading: false })
  content = page.replace('</script>', 'editor.oninput=()=>editor.innerText="截断"</script>')
  await ui('start()')
  assert.match(await ui('$("message").textContent'), /完整提示词/)
  assert.equal(await web('JSON.parse(localStorage.getItem("sent")).length'), 3)
  assert.equal((await readdir(root)).length, 3)
  await ui('api.logout()')
  assert.equal((await ds.cookies.get({ name: 'fixture' })).length, 1)
  assert.equal(await ui('state.auth'), 'login')
  studio.window.destroy()
  console.log('✓ Gemini 纯文本长提示、拒绝截断、停止生成和独立退出')
}
app
  .whenReady()
  .then(test)
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
app.on('quit', () => rmSync(temp, { recursive: true, force: true }))
