import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import Turndown from 'turndown'
import gfm from 'turndown-plugin-gfm'
import { onPage } from './page.mjs'

export const HOME = 'https://chat.deepseek.com/'
export const LOGIN_REQUIRED = '请先登录 DeepSeek，再点击生成'
const markdown = new Turndown({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' })
markdown.use(gfm.gfm)
markdown.remove(['script', 'style', 'button', 'svg', 'noscript'])
// Web search creates numeric links such as [-4](https://...). Keep ordinary prose links.
markdown.addRule('searchReferences', {
  filter: (node) =>
    node.classList.contains('ds-markdown-cite') ||
    (node.nodeName === 'A' &&
      (node.querySelector('.ds-markdown-cite') ||
        (/^https?:/i.test(node.getAttribute('href') || '') &&
          /^(?:-\d+|\[\d+\])$/.test(node.textContent.trim())))),
  replacement: () => '',
})

export function toMarkdown(html) {
  return markdown.turndown(html).trim()
}

export async function runPage(wc, action, data = {}) {
  if (wc.isDestroyed() || !wc.getURL().startsWith(HOME)) return { state: 'outside' }
  const args = JSON.stringify([new URL(HOME).origin, action, data])
  const result = await wc.executeJavaScriptInIsolatedWorld(101, [
    { code: `(${onPage.toString()})(...${args})` },
  ])
  if (result?.state === 'error') throw new Error(result.message)
  return result || { state: 'loading' }
}

export async function status(wc) {
  if (wc.isDestroyed() || wc.isLoadingMainFrame()) return 'loading'
  return (await runPage(wc, 'status').catch(() => null))?.state ?? 'loading'
}

async function attach(wc, marker, skill, signal) {
  const debug = wc.debugger
  const own = !debug.isAttached()
  if (own) debug.attach('1.3')
  try {
    await debug.sendCommand('DOM.enable')
    const { root } = await debug.sendCommand('DOM.getDocument')
    const { nodeId } = await debug.sendCommand('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: `[data-xiegao-upload="${marker}"]`,
    })
    if (!nodeId || !wc.getURL().startsWith(HOME)) throw new Error('未找到 DeepSeek 文件上传框')
    signal.throwIfAborted()
    await debug.sendCommand('DOM.setFileInputFiles', { nodeId, files: [skill] })
  } finally {
    if (own && debug.isAttached()) debug.detach()
  }
}

export async function generate(wc, { prompt, skill }, signal, progress) {
  const check = async (action, data) => {
    signal.throwIfAborted()
    const result = await runPage(wc, action, data)
    signal.throwIfAborted()
    if (['login', 'outside'].includes(result.state)) throw new Error(LOGIN_REQUIRED)
    return result
  }
  const pause = (ms) => sleep(ms, undefined, { signal })
  if ((await status(wc)) !== 'ready') throw new Error(LOGIN_REQUIRED)
  signal.throwIfAborted()
  progress('正在打开新对话')
  await wc.loadURL(HOME)
  progress('正在确认深度思考')
  const thinkDeadline = Date.now() + 25_000
  let clicked = false
  while (true) {
    const toggle = await check('thinking', { clicked })
    if (toggle.state === 'selected') break
    if (toggle.state === 'clicked') clicked = true
    if (Date.now() > thinkDeadline) throw new Error('无法确认深度思考已开启，未发送提示词')
    await pause(300)
  }
  const marker = randomUUID()
  const deadline = Date.now() + 30_000
  while ((await check('prepare', { marker, prompt })).state !== 'prepared') {
    if (Date.now() > deadline) throw new Error('未找到输入框或附件按钮，请检查 DeepSeek 网页')
    await pause(300)
  }

  progress('正在上传并解析 Skill')
  await attach(wc, marker, skill, signal)
  const payload = { prompt, name: path.basename(skill) }
  const uploadEnd = Date.now() + 300_000
  let readyAt = 0
  let sent
  while (Date.now() < uploadEnd) {
    await pause(300)
    if ((await check('attachment', payload)).state !== 'attached') {
      readyAt = 0
      continue
    }
    readyAt ||= Date.now()
    if (Date.now() - readyAt < 600) continue
    progress('正在发送提示词')
    sent = await check('send', payload)
    if (sent.state !== 'sent') throw new Error('发送前附件状态改变，请检查对话')
    break
  }
  if (!sent) throw new Error('未能确认 Skill 上传完成，请检查网页。提示词未发送。')

  progress('等待 DeepSeek 回复')
  const start = Date.now()
  let lastProgress = start
  let previous
  let stableAt
  let conversation
  while (Date.now() - lastProgress < 30 * 60_000) {
    await pause(500)
    const response = await check('output', { keys: sent.keys })
    if (response.state !== 'output') continue
    if (!response.accepted && Date.now() - start > 20_000)
      throw new Error('未能确认发送成功，请先检查网页，避免重复发送')
    if (response.path !== '/') conversation ||= response.path
    if (conversation && response.path !== conversation) throw new Error('网页已切换对话，已停止保存')
    if (response.count !== previous?.count) {
      lastProgress = Date.now()
      progress(response.count ? `正在写稿 · ${response.count} 字` : 'DeepSeek 正在处理')
    }
    if (!response.html || response.html !== previous?.html || response.id !== previous?.id) {
      stableAt = Date.now()
    } else if (Date.now() - stableAt >= 2000) {
      const content = toMarkdown(response.html)
      if (!content) throw new Error('回复中没有可保存的正文')
      return content
    }
    previous = response
  }
  throw new Error('长时间未检测到完整回复，请检查 DeepSeek 网页')
}
