import { readFile } from 'node:fs/promises'
import path from 'node:path'

const API = 'https://api.deepseek.com'
const LOGIN_REQUIRED = '请先配置 DeepSeek 官方 API Key'

function httpError(status) {
  // Never relay raw HTTP bodies (they can contain the supplied credential).
  const hint = {
    400: '请求无效，请检查提示词和 Skill 文件',
    401: 'API Key 无效或已失效，请在「管理 API Key」中更换',
    402: '余额不足，请检查 DeepSeek 开放平台账户',
    403: '当前 API Key 没有访问权限',
    413: '请求过大，请缩短提示词或 Skill',
    422: '请求参数有误，请检查输入内容',
    429: '请求频率超限，请稍后再试',
    500: '服务出错，请稍后再试',
    503: '服务繁忙，请稍后再试',
  }[status]
  return new Error('DeepSeek API (' + status + ') ' + (hint || '请求失败，请稍后再试'))
}

// SSE lines and UTF-8 code points may span multiple network chunks.
async function* events(body) {
  const decoder = new TextDecoder()
  let buffer = ''
  let data = []
  for await (const bytes of body) {
    buffer += decoder.decode(bytes, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop()
    for (const line of lines) {
      if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
      else if (!line && data.length) {
        const event = data.join('\n')
        data = []
        if (event === '[DONE]') return
        yield JSON.parse(event)
      }
    }
  }
}

async function readManuscript(body, signal, progress, preview) {
  let content = ''
  let finish
  let lastUpdate = 0
  let thinking = false
  let usage
  try {
    for await (const chunk of events(body)) {
      signal.throwIfAborted()
      if (chunk.error) throw new Error()
      if (chunk.usage) usage = chunk.usage
      const choice = chunk.choices?.[0]
      if (!choice) continue
      const { delta, server_tool_event: event, finish_reason } = choice
      if (event?.type === 'call_started') {
        const action = event.call?.action?.type
        progress(
          action === 'search' ? '正在联网搜索' : action === 'find_in_page' ? '正在页内查找' : '正在阅读网页',
        )
        thinking = false
      } else if (event?.type === 'call_completed' || (delta?.reasoning_content && !thinking)) {
        progress('正在深度思考')
        thinking = true
      }
      // Only manuscript text crosses IPC. Discard reasoning, tool records and annotations.
      if (typeof delta?.content === 'string' && delta.content) {
        content += delta.content
        if (Date.now() - lastUpdate >= 150) {
          lastUpdate = Date.now()
          preview(content)
          progress('正在写稿 · ' + content.replace(/\s/g, '').length + ' 字')
        }
      }
      if (finish_reason) finish = finish_reason
    }
  } catch {
    signal.throwIfAborted()
    throw new Error('DeepSeek API 响应中断或格式异常，本篇未保存')
  }
  signal.throwIfAborted()
  if (finish === 'length') throw new Error('输出达到模型长度限制，本篇未保存')
  if (finish === 'content_filter') throw new Error('DeepSeek 未通过内容审核，本篇未保存')
  if (finish !== 'stop' || !content.trim()) throw new Error('未收到完整文稿，本篇未保存')
  const tools = usage?.server_tool_use
  preview(content, usage ? { searches: tools?.tool_search ?? 0, pages: tools?.tool_fetch ?? 0 } : null)
  return content
}

export function createDsApi(keys, request = globalThis.fetch) {
  const status = async () => ((await keys.has()) ? 'ready' : 'login')
  async function generate(_chat, { prompt, skill }, signal, progress, preview = () => {}) {
    signal.throwIfAborted()
    if ((await status()) !== 'ready') throw new Error(LOGIN_REQUIRED)
    const authorization = 'Bearer ' + (await keys.read())
    const timeout = AbortSignal.timeout(30 * 60 * 1000)
    const combined = AbortSignal.any([signal, timeout])
    let fileId

    async function post(endpoint, body) {
      combined.throwIfAborted()
      const multipart = body instanceof FormData
      const response = await request(API + endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: multipart ? { authorization } : { authorization, 'content-type': 'application/json' },
        body: multipart ? body : JSON.stringify(body),
        signal: combined,
      }).catch(() => {
        throw new Error('无法连接 DeepSeek API，请检查网络')
      })
      if (!response.ok) throw httpError(response.status)
      return response
    }

    try {
      let content = prompt
      if (skill) {
        progress('正在上传 Skill 文件')
        const bytes = await readFile(skill).catch(() => {
          throw new Error('无法读取 Skill 文件，请重新选择')
        })
        const form = new FormData()
        form.set('purpose', 'user_data')
        // Expire automatically even if the app quits before the DELETE request.
        form.set('expires_after[anchor]', 'created_at')
        form.set('expires_after[seconds]', '3600')
        form.set('file', new Blob([bytes], { type: 'text/markdown' }), path.basename(skill))
        const response = await post('/files', form)
        const uploaded = await response.json().catch(() => null)
        if (typeof uploaded?.id !== 'string' || !/^[\w-]+$/.test(uploaded.id))
          throw new Error('DeepSeek 未返回有效的 Skill 文件编号')
        fileId = uploaded.id
        content = [
          { type: 'file', file_id: fileId },
          { type: 'text', text: prompt },
        ]
      }
      progress('正在请求 DeepSeek API')
      // Search and page reads are server-side and entirely model-directed.
      const response = await post('/chat/completions', {
        model: 'deepseek-flash',
        thinking: { type: 'enabled' },
        reasoning_effort: 'high',
        tools: [{ type: 'deepseek_web_search' }, { type: 'deepseek_read_url' }],
        messages: [{ role: 'user', content }],
        stream: true,
      })
      return await readManuscript(response.body, combined, progress, preview)
    } catch (error) {
      signal.throwIfAborted()
      if (timeout.aborted) throw new Error('DeepSeek API 响应超时，本篇未保存')
      throw error
    } finally {
      if (fileId) {
        await request(API + '/files/' + fileId, {
          method: 'DELETE',
          redirect: 'error',
          headers: { authorization },
          signal: AbortSignal.timeout(5000),
        }).catch(() => {})
      }
    }
  }
  return { name: 'DSAPI', LOGIN_REQUIRED, status, generate }
}
