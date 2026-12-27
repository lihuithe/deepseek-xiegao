import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDsApi } from '../app/dsapi.mjs'
import { createKeyStore } from '../app/dsapi-key.mjs'

const key = 'unit-test-only'
const keys = { has: async () => true, read: async () => key }
const host = 'https://api.deepseek.com'
const chat = host + '/chat/completions'
const prompt = '《标题》\n写稿\n-\n要求.md\n\n保留开场白'
const reply = { delta: { content: '你好，世界。' } }
const stop = {
  delta: { annotations: [], server_tool_calls: [{ reasoning_content: '工具记录' }] },
  finish_reason: 'stop',
}

function stream(...choices) {
  const raw =
    ': keep-alive\r\n\r\n' +
    choices.map((choice) => 'data: ' + JSON.stringify({ choices: [choice] }) + '\r\n\r\n').join('') +
    'data: [DONE]\r\n\r\n'
  const bytes = Buffer.from(raw)
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 5) controller.enqueue(bytes.subarray(i, i + 5))
        controller.close()
      },
    }),
  )
}
async function directory(t) {
  const folder = await mkdtemp(join(tmpdir(), 'dsapi-test-'))
  t.after(() => rm(folder, { force: true, recursive: true }))
  return folder
}
function run(
  request,
  { skill = null, signal = new AbortController().signal, progress = () => {}, preview, store = keys } = {},
) {
  return createDsApi(store, request).generate(null, { prompt, skill }, signal, progress, preview)
}

test('DSAPI 仅声明服务端工具，不在客户端搜索或强制调用，保留完整提示词', async () => {
  const requests = []
  const progress = []
  const text = await run(
    async (url, options) => {
      requests.push({ url, options })
      return stream({ delta: { reasoning_content: '思考' } }, reply, stop)
    },
    { progress: (value) => progress.push(value) },
  )
  assert.equal(requests.length, 1)
  const [{ url, options }] = requests
  assert.equal(url, chat)
  assert.equal(options.method, 'POST')
  assert.equal(options.redirect, 'error')
  assert.equal(options.headers.authorization, 'Bearer ' + key)
  assert.deepEqual(JSON.parse(options.body), {
    model: 'deepseek-flash',
    stream: true,
    reasoning_effort: 'high',
    thinking: { type: 'enabled' },
    tools: [{ type: 'deepseek_web_search' }, { type: 'deepseek_read_url' }],
    messages: [{ role: 'user', content: prompt }],
  })
  assert.ok(progress.includes('正在深度思考'))
  assert.ok(!progress.some((value) => value.includes('搜索')))
  assert.equal(text, reply.delta.content)
})

test('DSAPI 处理服务端工具事件、跨块中文和多段正文，仅展示和保存回答', async () => {
  const log = []
  const previews = []
  const tool = (type) => ({
    server_tool_event: { type: 'call_started', call: { action: { type } } },
    delta: {},
  })
  const text = await run(
    async () =>
      stream(
        { delta: { reasoning_content: '思考内容' } },
        tool('search'),
        { server_tool_event: { type: 'call_completed', call: { sources: [{ title: '搜索结果' }] } } },
        tool('open_page'),
        tool('find_in_page'),
        reply,
        { delta: { content: '\n第二段' } },
        stop,
      ),
    { progress: (p) => log.push(p), preview: (p) => previews.push(p) },
  )
  assert.equal(text, '你好，世界。\n第二段')
  assert.equal(previews.at(-1), text)
  assert.ok(previews.every((p) => text.startsWith(p)))
  for (const stage of ['正在联网搜索', '正在阅读网页', '正在页内查找']) assert.ok(log.includes(stage))
})

test('附件上传后通过 file_id 引用，失败仍清理，设置一小时兜底过期', async (t) => {
  const skill = join(await directory(t), '写稿版.md')
  await writeFile(skill, '# 选题')
  for (const failed of [false, true]) {
    const requests = []
    const call = run(
      async (url, options) => {
        const { body, method } = options
        requests.push([url, method, body])
        if (url === chat) return failed ? new Response('', { status: 402 }) : stream(reply, stop)
        return Response.json({ id: 'file-api-123' })
      },
      { skill },
    )
    if (failed) await assert.rejects(call, /余额不足/)
    else assert.equal(await call, reply.delta.content)
    assert.deepEqual(
      requests.map(([url, method]) => [url, method]),
      [
        [host + '/files', 'POST'],
        [chat, 'POST'],
        [host + '/files/file-api-123', 'DELETE'],
      ],
    )
    const form = requests[0][2]
    assert.equal(form.get('purpose'), 'user_data')
    assert.equal(form.get('expires_after[seconds]'), '3600')
    assert.equal(form.get('file').name, '写稿版.md')
    assert.equal(await form.get('file').text(), '# 选题')
    assert.deepEqual(JSON.parse(requests[1][2]).messages[0].content, [
      { type: 'file', file_id: 'file-api-123' },
      { type: 'text', text: prompt },
    ])
  }
})

test('密钥缺失时禁止请求，密钥无效时不显示服务端回显', async () => {
  let called = false
  await assert.rejects(
    run(
      async () => {
        called = true
      },
      { store: { has: async () => false } },
    ),
    /请先配置/,
  )
  assert.equal(called, false)
  await assert.rejects(
    run(async () => new Response(key, { status: 401 })),
    (error) => error.message.includes('401') && !error.message.includes(key),
  )
})

test('截断、空白、审核失败、流中断和取消均不返回半篇', async () => {
  for (const response of [
    stream(reply),
    stream(stop),
    stream(reply, { finish_reason: 'length' }),
    stream(reply, { finish_reason: 'content_filter' }),
    new Response('data: {broken\n\n'),
    new Response('data: {"error":{"message":"private"}}\n\n'),
  ])
    await assert.rejects(
      run(async () => response),
      /未保存/,
    )
  const controller = new AbortController()
  await assert.rejects(
    run(
      async (_url, { signal }) => {
        controller.abort()
        assert.ok(signal.aborted)
        return stream(reply, stop)
      },
      { signal: controller.signal },
    ),
    { name: 'AbortError' },
  )
})

test('密钥独立加密，可更换和清除，加密不可用时保留旧密钥', async (t) => {
  const folder = await directory(t)
  const storage = {
    isAsyncEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: async (text) => Buffer.from(text).reverse(),
    decryptStringAsync: async (data) => ({ result: data.reverse().toString() }),
  }
  const store = createKeyStore(folder, storage)
  assert.equal(await store.has(), false)
  await assert.rejects(store.set('    '), /请填写/)
  await store.set(' ' + key + ' ')
  assert.equal(await store.has(), true)
  const file = join(folder, 'dsapi.key')
  assert.ok(!(await readFile(file)).includes(key))
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.equal(await createKeyStore(folder, storage).read(), key)
  await store.set('changed')
  storage.isAsyncEncryptionAvailable = () => false
  await assert.rejects(store.set('another'), /无法加密/)
  assert.equal(await store.read(), 'changed')
  await store.set(null)
  assert.equal(await store.has(), false)
  assert.deepEqual(await readdir(folder), [])
})
