import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import Turndown from 'turndown'
import gfm from 'turndown-plugin-gfm'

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

// Serialized alongside the page adapter. Chromium inserts extra blank paragraphs
// for consecutive newlines in contenteditable. Use escaped text with explicit breaks.
function insertPrompt(editor, { prompt, inlineSkill }) {
  editor.focus()
  if (inlineSkill && editor.isContentEditable) {
    const text = document.createElement('span')
    text.textContent = prompt
    return document.execCommand('insertHTML', false, text.innerHTML.replace(/\n/g, '<br>'))
  }
  return document.execCommand('insertText', false, prompt)
}

export function createChat({
  name,
  HOME,
  partition,
  onPage,
  configure,
  matchesPage = (url) => url.startsWith(HOME),
}) {
  const LOGIN_REQUIRED = `请先登录 ${name}，再点击生成`
  return { name, HOME, partition, LOGIN_REQUIRED, runPage, status, generate }

  async function runPage(wc, action, data = {}) {
    if (wc.isDestroyed() || !matchesPage(wc.getURL())) return { state: 'outside' }
    const args = JSON.stringify([new URL(HOME).origin, action, data])
    const result = await wc.executeJavaScriptInIsolatedWorld(101, [
      { code: `(${onPage.toString()})(...${args}, ${insertPrompt.toString()})` },
    ])
    if (result?.state === 'error') throw new Error(result.message)
    return result || { state: 'loading' }
  }

  async function status(wc) {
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
      if (!nodeId || !matchesPage(wc.getURL())) throw new Error(`未找到 ${name} 文件上传框`)
      signal.throwIfAborted()
      await debug.sendCommand('DOM.setFileInputFiles', { nodeId, files: [skill] })
    } finally {
      if (own && debug.isAttached()) debug.detach()
    }
  }

  async function generate(wc, { prompt, skill, effort }, signal, progress) {
    const pause = (ms) => sleep(ms, undefined, { signal })
    // A person may need time to finish the site's own verification.
    let waitingTime = 0
    const now = () => Date.now() - waitingTime
    const check = async (action, data) => {
      signal.throwIfAborted()
      let result = await runPage(wc, action, data)
      signal.throwIfAborted()
      if (result.state === 'verification') {
        progress('请在' + name + '网页完成验证，完成后自动继续')
        const started = Date.now()
        const deadline = started + 15 * 60_000
        while (result.state === 'verification') {
          if (Date.now() > deadline) throw new Error('等待网页验证超时，请检查对话后重试')
          await pause(800)
          result = await runPage(wc, action, data)
          signal.throwIfAborted()
        }
        waitingTime += Date.now() - started
        progress('正在确认' + name + '网页状态')
      }
      if (['login', 'outside'].includes(result.state)) throw new Error(LOGIN_REQUIRED)
      return result
    }
    if ((await status(wc)) !== 'ready') throw new Error(LOGIN_REQUIRED)
    signal.throwIfAborted()
    progress('正在打开新对话')
    await wc.loadURL(HOME)
    await configure({ check, pause, progress, effort, now })
    const inlineSkill = skill === null
    const marker = inlineSkill ? null : randomUUID()
    const payload = { prompt, effort, inlineSkill, name: inlineSkill ? null : path.basename(skill) }
    if (inlineSkill) progress('正在填写提示词和 Skill 全文')
    const deadline = now() + 30_000
    while ((await check('prepare', { ...payload, marker })).state !== 'prepared') {
      if (now() > deadline)
        throw new Error(`未找到${inlineSkill ? '输入框' : '输入框或附件按钮'}，请检查 ${name} 网页`)
      await pause(300)
    }

    if (!inlineSkill) {
      progress('正在上传并解析 Skill')
      await attach(wc, marker, skill, signal)
    }
    const sendDeadline = now() + (inlineSkill ? 30_000 : 300_000)
    let readyAt = 0
    let sent
    while (now() < sendDeadline) {
      await pause(300)
      if ((await check('readyToSend', payload)).state !== 'sendable') {
        readyAt = 0
        continue
      }
      readyAt ||= now()
      if (now() - readyAt < 600) continue
      progress('正在发送提示词')
      sent = await check('send', payload)
      if (sent.state === 'adjusting') {
        readyAt = 0
        sent = null
        continue
      }
      if (sent.state !== 'sent') throw new Error('发送前网页状态改变，请检查对话')
      break
    }
    if (!sent)
      throw new Error(
        inlineSkill
          ? '未能确认完整提示词可以发送，请检查网页和字数限制。未发送。'
          : '未能确认 Skill 上传完成，请检查网页。提示词未发送。',
      )

    progress(`等待 ${name} 回复`)
    const start = now()
    let lastProgress = start
    let previous
    let stableAt
    let conversation
    let failedAt
    let unmatchedAt
    while (now() - lastProgress < 30 * 60_000) {
      await pause(500)
      const response = await check('output', { keys: sent.keys, prompt })
      if (response.state !== 'output') continue
      // A failure icon can precede the interactive verification iframe.
      if (response.failed) {
        failedAt ||= now()
        if (now() - failedAt > 10_000) throw new Error(name + ' 提示发送失败，请检查当前对话')
        previous = undefined
        continue
      }
      failedAt = undefined
      if (response.path !== '/') conversation ||= response.path
      if (conversation && response.path !== conversation) throw new Error('网页已切换对话，已停止保存')
      if (response.unmatched) {
        if (!unmatchedAt) {
          unmatchedAt = now()
          progress('正在核对' + name + '本篇消息')
        }
        previous = undefined
        if (response.processing) unmatchedAt = now()
        if (now() - unmatchedAt > 15_000)
          throw new Error(name + '网页中的消息与本篇不符，已停止保存，请核对当前对话')
        continue
      }
      unmatchedAt = undefined
      if (!response.accepted && now() - start > 20_000)
        throw new Error('未能确认发送成功，请先检查网页，避免重复发送')
      if (response.count !== previous?.count) {
        lastProgress = now()
        progress(response.count ? `正在写稿 · ${response.count} 字` : `${name} 正在处理`)
      }
      if (!response.html || response.html !== previous?.html || response.id !== previous?.id) {
        stableAt = now()
      } else if (now() - stableAt >= 2000) {
        const content = toMarkdown(response.html)
        if (!content) throw new Error('回复中没有可保存的正文')
        return content
      }
      previous = response
    }
    throw new Error(`长时间未检测到完整回复，请检查 ${name} 网页`)
  }
}
