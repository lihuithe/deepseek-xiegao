import { app, session, BrowserWindow } from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { createStudio, partition } from '../app/studio.mjs'
import { doubao } from '../app/doubao.mjs'
import { dayLabel, FILENAME } from '../app/library.mjs'

const temp = mkdtempSync(join(tmpdir(), 'xiegao-doubao-'))
app.setPath('userData', temp)
const guest =
  '<button data-testid="to_login_button" onclick="window.opened=true">登录</button><div data-testid="chat_input"><textarea></textarea></div>'
const page = String.raw`<button data-testid="chat_header_avatar_button">账号</button>
<button id="sidebar" aria-label="收起侧栏"></button>
<div data-testid="conversation-mode-switch">
  <button id="chat">对话</button><button id="work" class="v4-home-active">工作</button>
</div>
<div data-testid="chat_input">
  <button id="mode" data-testid="chat_input_action_mode">工作 · 云电脑</button>
  <button id="speed" data-testid="chat_input_action_model" data-disabled="false">专家</button>
  <input type="file" accept="image/*"><input type="file" accept=".pdf,.md">
  <div contenteditable="true" class="ProseMirror"></div>
  <div id="card"></div>
  <button id="send" aria-label="发送" data-testid="chat_input_send_button" aria-disabled="false">发送</button>
</div>
<div data-testid="message-list" id="list"></div>
<script>
const editor = document.querySelector('.ProseMirror')
const input = document.querySelector('input[accept*=".md"]')
const mode = document.querySelector('#mode')
const speed = document.querySelector('#speed')
const send = document.querySelector('#send')
let switches = []
const sidebar = document.querySelector('#sidebar')
sidebar.onclick = () => {
  sidebar.ariaLabel = sidebar.ariaLabel === '收起侧栏' ? '显示侧栏' : '收起侧栏'
}
chat.onclick = () => {
  chat.classList.add('v4-home-active')
  work.classList.remove('v4-home-active')
  switches.push('tab')
}
function menu(button,value) {
  button.onpointerdown = () => {
    const item=document.createElement('div')
    item.setAttribute('role','menuitem')
    item.textContent=value
    item.onclick=()=>{button.textContent=value; switches.push(value); item.remove()}
    document.body.append(item)
  }
}
menu(mode,'对话')
menu(speed,'快速')
const selected = () => chat.classList.contains('v4-home-active') && mode.textContent==='对话' && speed.textContent==='快速'
input.onchange=async()=>{
  window.readyBeforeUpload=selected()
  window.upload=await input.files[0].text()
  card.innerHTML='<div data-testid="attachment_file_item"><span data-testid="message_nested_content_file_name">'+input.files[0].name+'</span><span id="stage">上传中... 0%</span></div>'
  setTimeout(()=>{stage.textContent='解析中...'},400)
  setTimeout(()=>{stage.textContent='Markdown · 19KB';speed.textContent='专家'},1450)
}
send.onclick=()=>{
  const log=JSON.parse(localStorage.getItem('sent') || '[]')
  const prompt=editor.innerText
  log.push({prompt,selected:selected(),file:window.upload,ready:window.readyBeforeUpload,stage:window.stage?.textContent,switches,sidebar:sidebar.ariaLabel})
  localStorage.setItem('sent',JSON.stringify(log))
  history.pushState(null,'','/chat/local_draft')
  list.innerHTML='<div data-testid="send_message"><div data-testid="message_text_content"></div></div><div data-testid="receive_message" id="answer"><div data-testid="message_thinking"><div data-testid="message_text_content">忽略思考</div></div><div data-testid="message_text_content" data-streaming="true" id="body">半截</div><div data-testid="message_action_bar"><button data-testid="message_action_copy">复制</button></div><div data-testid="suggest_message_list"><div data-testid="message_text_content">推荐</div></div></div>'
  list.querySelector('[data-testid=message_text_content]').innerText=prompt
  const body=document.querySelector('#body')
  if(log.length===1) {
    const frame=document.createElement('iframe')
    frame.title='验证码'
    document.body.append(frame)
    setTimeout(()=>frame.remove(),1400)
  }
  setTimeout(()=>history.replaceState(null,'','/chat/'+log.length),650)
  setTimeout(()=>{
    body.dataset.streaming='false'
    body.innerHTML='<p>大家好。</p><p><strong>完整正文</strong></p><p>'+'长文测试'.repeat(2100)+'</p>'
  },2400)
}
</script>`
async function until(condition) {
  for (let i = 0; i < 250; i++) {
    if (await condition()) return
    await wait(100)
  }
  throw new Error('等待超时 ' + condition)
}

async function test() {
  const root = join(temp, '稿件')
  const skill = join(temp, '本地附件.md')
  await writeFile(skill, '仅上传这个文件')
  const config = join(temp, 'writing.json')
  await writeFile(
    config,
    JSON.stringify({
      provider: 'doubao',
      title: '第一篇\n第二篇',
      template: '《{{标题}}》\n写稿',
      root,
      customSkill: skill,
      stripMarkdown: true,
      exactTitle: true,
    }),
  )
  let signedIn = false
  let content = page
  const ds = session.fromPartition(partition)
  await ds.cookies.set({ url: 'https://chat.deepseek.com/', name: 'fixture', value: '1' })
  session.fromPartition(doubao.partition).protocol.handle(
    'https',
    () =>
      new Response('<!doctype html><meta charset="utf-8">' + (signedIn ? content : guest), {
        headers: { 'content-type': 'text/html' },
      }),
  )
  const studio = await createStudio({ downloads: temp, show: false })
  const ui = (code) => studio.window.webContents.executeJavaScript(code)
  const web = (code) => studio.chat.executeJavaScript(code)
  await until(() => ui('state.auth==="login"'))
  assert.equal(await ui('$("webLabel").textContent'), '豆包 网页')
  assert.equal(await ui('$("doubaoSettings").hidden'), false)
  assert.equal(await ui('$("generate").disabled'), true)
  await assert.rejects(ui('api.generate()'), /登录 豆包/)
  await ui('api.login()')
  const popup = BrowserWindow.getAllWindows().find((w) => w !== studio.window)
  await until(() => popup.webContents.executeJavaScript('window.opened'))
  signedIn = true
  await popup.loadURL(doubao.HOME)
  await until(() => ui('state.auth==="ready"'))
  assert.equal(await web('sidebar.ariaLabel'), '显示侧栏')
  await web('sidebar.click()')
  await doubao.status(studio.chat)
  assert.equal(await web('sidebar.ariaLabel'), '收起侧栏')
  await ui('api.refresh()')
  await until(() => ui('state.auth==="ready"'))
  assert.equal(await web('sidebar.ariaLabel'), '显示侧栏')
  // Missing selection and payment dialogs must never fall back to another mode.
  await web('chat.click();mode.textContent="对话";speed.dataset.disabled="true"')
  assert.equal((await doubao.runPage(studio.chat, 'modes')).state, 'waiting')
  await web('document.body.insertAdjacentHTML("beforeend",\'<div role="dialog">需要付费</div>\')')
  await assert.rejects(doubao.runPage(studio.chat, 'send'), /付费/)
  await web('document.querySelector("[role=dialog]").remove()')
  assert.equal(await web('localStorage.getItem("sent")'), null)
  await ui('$("generate").click()')
  await until(() => ui('$("message").textContent.includes("完成验证")'))
  await until(() => ui('!busy'))
  assert.ok(await ui('current?.file'), await ui('$("message").textContent'))
  const sent = await web('JSON.parse(localStorage.getItem("sent"))')
  assert.equal(sent.length, 2)
  for (const [i, title] of ['第一篇', '第二篇'].entries()) {
    assert.deepEqual(sent[i], {
      prompt: '《' + title + '》\n写稿',
      selected: true,
      ready: true,
      file: '仅上传这个文件',
      stage: 'Markdown · 19KB',
      sidebar: '显示侧栏',
      switches: ['tab', '对话', '快速', '快速'],
    })
    const file = join(root, dayLabel() + (i + 1) + '-' + title, FILENAME)
    assert.equal(
      await readFile(file, 'utf8'),
      title + '\n\n大家好。\n\n完整正文\n\n' + '长文测试'.repeat(2100) + '\n',
    )
  }
  assert.equal((await readdir(root)).length, 2)
  const fullText = '## **写稿要求**\n{{标题}} 保持原样 <b>文本</b> & 符号\n\n' + '这是测试内容。'.repeat(600)
  await writeFile(skill, fullText)
  // Doubao can render Markdown in the sent bubble, collapse long prompts and
  // re-render the message while the temporary conversation is being assigned.
  content = page
    .replace('</script>', 'document.querySelectorAll("input").forEach(el=>el.remove())</script>')
    .replace(
      "list.querySelector('[data-testid=message_text_content]').innerText=prompt",
      `
      const bubble = list.querySelector('[data-testid=message_text_content]')
      bubble.innerText = prompt.slice(0, 50)
      setTimeout(() => {
        bubble.innerText = prompt
        bubble.innerHTML = bubble.innerHTML.replace('**写稿要求**', '<strong>写稿要求</strong>')
        bubble.insertAdjacentHTML('beforeend', '<button>展开全部</button>')
      }, 1150)
    `,
    )
  await ui('$("title").value="第三篇\\n第四篇"; $("inlineSkill").click()')
  await ui('$("generate").click()')
  await until(() => ui('busy && $("inlineSkill").disabled'))
  await until(() => ui('!busy'))
  const inline = await web('JSON.parse(localStorage.getItem("sent")).slice(2)')
  assert.equal(inline.length, 2, await ui('$("message").textContent'))
  for (const [i, title] of ['第三篇', '第四篇'].entries()) {
    assert.equal(inline[i].prompt, '《' + title + '》\n写稿\n-\n本地附件.md\n\n' + fullText)
    assert.equal(inline[i].selected, true)
    assert.equal(inline[i].file, undefined)
    assert.equal(inline[i].stage, undefined)
  }
  assert.equal((await readdir(root)).length, 4)
  const checkReply = (prompt) => doubao.runPage(studio.chat, 'output', { prompt, keys: [] })
  const expected = inline.at(-1).prompt
  await web(
    `document.querySelector('#body').insertAdjacentHTML('beforeend','<span data-message-reference="search">来源网站</span>')`,
  )
  const { html } = await checkReply(expected)
  assert.ok(html?.includes('完整正文'))
  assert.ok(!html.includes('来源网站'))
  assert.equal(await web('list.querySelector("strong").textContent'), '写稿要求')
  const other = await checkReply(expected.replace('第四篇', '第五篇'))
  assert.ok(!other.html && other.unmatched)
  content = page.replace('</script>', 'editor.oninput = () => editor.innerText="被截断"</script>')
  await ui('start()')
  assert.match(await ui('$("message").textContent'), /完整提示词/)
  assert.equal(await web('JSON.parse(localStorage.getItem("sent")).length'), 4)
  assert.equal(await web('window.upload'), undefined)
  console.log('✓ 豆包长文本逐篇拼接，输入被截断时不发送、不回退到上传')
  await ui('api.logout()')
  assert.equal((await ds.cookies.get({ name: 'fixture' })).length, 1)
  assert.equal(await ui('state.auth'), 'login')
  studio.window.destroy()
  console.log(
    '✓ 豆包独立登录、侧栏默认收起与手动展开、工作切对话、专家切快速、附件解析后复核、网页验证、分篇保存长稿和排除推荐问题',
  )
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
