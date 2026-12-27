import { app, session } from 'electron'
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createStudio, partition } from '../app/studio.mjs'
import { FILENAME, dayLabel } from '../app/library.mjs'

const temp = mkdtempSync(join(tmpdir(), 'xiegao-dsapi-'))
app.setPath('userData', temp)
async function test() {
  const config = join(temp, 'writing.json')
  const root = join(temp, '文稿')
  const customSkill = join(temp, '写稿要求.md')
  await writeFile(customSkill, '讲明白，别凑字。')
  await writeFile(
    config,
    JSON.stringify({
      customSkill,
      root,
      title: '测试一\n测试二',
      provider: 'dsapi',
      inlineSkill: true,
      template: '《{{标题}}》',
      stripMarkdown: true,
      exactTitle: true,
    }),
  )
  let key = null
  const store = {
    set: async (value) => {
      key = value
    },
    has: async () => !!key,
    read: async () => key,
  }
  let mode = 'normal'
  const sent = []
  const apiFetch = async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions')
    assert.equal(options.headers.authorization, 'Bearer integration-test')
    sent.push(JSON.parse(options.body).messages[0].content)
    if (mode === 'wait')
      return new Promise((_, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
      })
    if (mode === 'invalid') return new Response(key, { status: 401 })
    const events = [
      { delta: { reasoning_content: '不应出现在文稿中' } },
      { delta: {}, server_tool_event: { type: 'call_started', call: { action: { type: 'search' } } } },
      { delta: { content: '**大家好**，第' + sent.length + '篇' } },
      { delta: {}, finish_reason: 'stop' },
    ]
    return new Response(
      events
        .map((choice) => {
          const usage = choice.finish_reason ? { server_tool_use: { tool_search: 3, tool_fetch: 2 } } : null
          return 'data: ' + JSON.stringify({ choices: [choice], usage }) + '\n\n'
        })
        .join('') + 'data: [DONE]\n\n',
    )
  }
  session.fromPartition(partition).protocol.handle('https', () => new Response('<p>请登录</p>'))
  const studio = await createStudio({ downloads: temp, show: false, apiFetch, keyStore: store })
  const window = studio.window
  const ui = (code) => window.webContents.executeJavaScript(code)
  const until = async (code) => {
    for (let i = 0; i < 150; i++) {
      if (await ui(code)) return
      await wait(40)
    }
    throw new Error('超时 ' + code + ' ' + (await ui('$("message").textContent')))
  }
  await until('state.provider==="dsapi" && state.auth==="login"')
  assert.equal(studio.chat, null)
  assert.equal(await ui('$("login").hidden && $("logout").hidden && $("generate").disabled'), true)
  await assert.rejects(ui('api.generate()'), /API Key/)
  assert.equal(sent.length, 0)
  await ui('$("configureKey").click()')
  await until('$("keyDialog").open')
  assert.equal(await ui('$("apiKey").type'), 'password')
  assert.equal(await ui('$("saveKey").disabled'), true)
  await ui(
    '$("apiKey").value=" integration-test "; $("apiKey").dispatchEvent(new Event("input")); $("saveKey").click()',
  )
  await until('state.auth==="ready" && !$("keyDialog").open && !$("apiKey").value && !$("generate").disabled')
  assert.equal(key, 'integration-test')
  assert.ok(!(await ui('api.initial().then(JSON.stringify)')).includes(key))
  assert.equal(sent.length, 0)
  await ui('document.querySelector("[data-provider=deepseek]").click()')
  await until('state.provider==="deepseek" && !switching')
  assert.ok(studio.chat)
  await assert.rejects(ui('api.setApiKey(null)'), /DSAPI/)
  await ui('document.querySelector("[data-provider=dsapi]").click()')
  await until('state.provider==="dsapi" && state.auth==="ready" && !switching')
  assert.equal(studio.view, null)
  assert.ok(!(await readFile(config, 'utf8')).includes(key))
  await ui('$("reserve").click()')
  await until('state.reservedCount===2 && !creating')
  await ui('$("generate").click()')
  await until('!busy && !!current && tab==="preview"')
  assert.deepEqual(
    sent,
    ['测试一', '测试二'].map((title) => '《' + title + '》\n-\n写稿要求.md\n\n讲明白，别凑字。'),
  )
  const names = (await readdir(root)).sort()
  assert.equal(names.length, 2)
  for (const [index, title] of ['测试一', '测试二'].entries()) {
    assert.equal(names[index], dayLabel() + (index + 1) + '-' + title)
    assert.equal(
      (await readFile(join(root, names[index], FILENAME), 'utf8')).trim(),
      title + '\n\n大家好，第' + (index + 1) + '篇',
    )
  }
  assert.equal(await ui('$("content").readOnly'), false)
  assert.equal(await ui('$("apiText").textContent'), '**大家好**，第2篇')
  assert.match(await ui('$("apiUsage").textContent'), /搜索 3 次 · 读取网页 2 次/)
  mode = 'invalid'
  await ui('start()')
  assert.match(await ui('$("message").textContent'), /401/)
  assert.equal(sent.length, 3)
  mode = 'wait'
  await ui('$("generate").click()')
  await until('busy && tab==="web" && $("apiProgress").textContent.includes("正在请求")')
  await assert.rejects(ui('api.setApiKey(null)'), /任务/)
  await ui('$("cancel").click()')
  await until('!busy && $("message").textContent.includes("已取消")')
  assert.equal(sent.length, 4)
  assert.equal((await readdir(root)).length, 2)
  await ui('$("configureKey").click(); $("removeKey").click()')
  assert.equal(key, 'integration-test')
  await ui('$("removeKey").click()')
  await until('state.auth==="login" && $("generate").disabled && !$("keyDialog").open')
  assert.equal(key, null)
  window.destroy()
}
app
  .whenReady()
  .then(test)
  .then(() => {
    console.log('✓ DSAPI 独立配置、平台切换、按需联网、批量预建写稿、拼接、正文清洗、失败和取消、清除密钥')
    app.exit(0)
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
app.on('quit', () => rmSync(temp, { recursive: true, force: true }))
