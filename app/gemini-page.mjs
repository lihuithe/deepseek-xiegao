// This function runs only in the isolated world of the Gemini web view.
export function onPage(origin, action, data, insertPrompt) {
  if (location.origin !== origin) return { state: 'outside' }
  const all = (selector, root = document) => Array.from(root.querySelectorAll(selector))
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const find = (selector, root) => all(selector, root).find(visible)
  const failure = (message) => ({ state: 'error', message })
  const waiting = { state: 'waiting' }
  const label = (el) => el.getAttribute('aria-label') || ''
  const disabled = (el) => el.matches(':disabled,[aria-disabled=true]')
  const buttons = all('button,[role=button]').filter(visible)
  const account = document.querySelector(
    'a[href^="https://accounts.google.com/SignOutOptions"], [aria-label^="Google Account"], [aria-label^="Google 账号"], [aria-label^="Google 帳戶"]',
  )
  // The guest page has the same editor as the authenticated one.
  if (!account) {
    const login = all('a,button').find(
      (el) => visible(el) && /^(登录|登入|Sign in|Log in)$/i.test(el.innerText.trim()),
    )
    if (login) {
      if (action === 'login' && !disabled(login)) {
        login.click()
        return { state: 'clicked' }
      }
      return { state: 'login' }
    }
  }
  const editor = find('.ql-editor[contenteditable=true],rich-textarea [contenteditable=true][role=textbox]')
  const ready = account && editor
  if (action === 'status') return { state: ready ? 'ready' : 'loading' }
  const stop = buttons.find((el) =>
    /^(停止(回答|生成|回复)?|stop( response| generating| streaming)?)$/i.test(label(el)),
  )
  if (action === 'stop') {
    stop?.click()
    return { state: 'stopped' }
  }
  if (find('iframe[src*="recaptcha"][src*="bframe"],iframe[title*="reCAPTCHA challenge"]'))
    return { state: 'verification' }
  if (!account) return waiting
  const notices = all('[role=alert],mat-snack-bar-container,.error-message')
    .filter(visible)
    .map((n) => n.innerText)
    .join(' ')
  if (/达到.{0,12}(上限|限额)|额度已用完|usage limit|reached.{0,18}limit|rate limit/i.test(notices))
    return failure('Gemini 提示已达到使用限额，请检查网页')
  if (
    /上传失败|无法上传|不支持.{0,10}文件|upload failed|unable to upload|error uploading|unsupported file/i.test(
      notices,
    )
  )
    return failure('Gemini 未能上传 Skill，请检查文件和网页提示')
  if (/出错了|生成出错|出了点问题|something went wrong|error generating|network error/i.test(notices))
    return failure('Gemini 网页报错，请检查对话。当前篇未保存')

  const normalize = (text) =>
    text
      .normalize()
      .replace(/[\u200B\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  const queries = all('user-query')
  const responses = all('model-response')
  if (action === 'output') {
    // The pending turn moves from /app to /app/<id> while streaming. Both
    // layouts have a conversation container. The h5 is a duplicate screen-reader summary.
    const path = location.pathname.replace(/^\/(?:u\/\d+\/)?app\/?/, '/')
    const query = queries[0]
    const turn = query?.closest('.conversation-container')
    const answer = turn?.querySelector('model-response')
    const lines = query ? all('.query-text-line', query) : []
    const text = lines.map((line) => line.innerText).join('\n')
    const matched = queries.length === 1 && normalize(text) === normalize(data.prompt)
    const multiple = queries.length > 1 || responses.length > 1
    if (multiple) return failure('Gemini 对话中出现了其他消息，已停止保存')
    const bodies = answer
      ? all('message-content .markdown', answer).filter(
          (el) =>
            !el.closest('model-thoughts, thinking-overlay, thoughts-container, [hidden], [aria-hidden=true]'),
        )
      : []
    const count = bodies.reduce((n, el) => n + el.innerText.replace(/\s/g, '').length, 0)
    const processing =
      !!stop || bodies.some((el) => el.matches('[aria-busy=true],.streaming,[data-streaming=true]'))
    const complete = answer?.querySelector(
      'message-actions copy-button button, message-actions thumb-up-button button, message-actions [data-test-id="thumb-up-button"], message-actions button[aria-label="复制"], message-actions button[aria-label="Copy" i]',
    )
    let html = null
    if (matched && complete && count && !processing) {
      html = bodies
        .map((body) => {
          const copy = body.cloneNode(true)
          copy
            .querySelectorAll(
              'button,svg,script,style,[hidden],[aria-hidden=true],model-thoughts,thinking-overlay,sources-list,source-inline-chip,source-footnote,citation,inline-source-card,.citation,copy-button,mat-icon',
            )
            .forEach((el) => el.remove())
          return copy.innerHTML
        })
        .join('\n\n')
    }
    return {
      state: 'output',
      path,
      accepted: !!query,
      unmatched: !!query && !matched,
      processing,
      count,
      id: bodies[0]?.id || path,
      html,
    }
  }

  if (!ready) return waiting
  if (stop || queries.length || responses.length || !/^\/(?:u\/\d+\/)?app\/?$/.test(location.pathname))
    return failure('Gemini 未打开空白新对话，未发送提示词')
  const form = editor.closest('.text-input-field, form, input-area-v2') || editor.parentElement
  const files = all('uploader-file-preview', form)
  if (files.length && (action === 'prepare' || data.inlineSkill || files.length > 1))
    return failure('Gemini 中已有其他附件，请移除后重试')
  const prompt = normalize(data.prompt)
  if (action === 'prepare') {
    if (editor.innerText.trim() && normalize(editor.innerText) !== prompt)
      return failure('Gemini 有未发送的文字，请清空后重试')
    if (!data.inlineSkill) {
      const input = all('images-files-uploader input[type=file],uploader input[type=file]', form).find(
        (el) => !disabled(el) && (!el.accept || /\.md\b|text\/markdown|\*\/\*/i.test(el.accept)),
      )
      if (!input) return waiting
      input.setAttribute('data-xiegao-upload', data.marker)
    }
    // Gemini's Quill editor requires TrustedHTML for insertHTML. Use only
    // plain text here, including for long inline Markdown and literal tags.
    if (!editor.innerText.trim() && !insertPrompt(editor, { prompt: data.prompt }))
      return failure('无法填写 Gemini 提示词')
    return { state: 'prepared' }
  }
  if (normalize(editor.innerText) !== prompt)
    return failure('Gemini 输入框中的完整提示词未通过核对，请检查字数限制。未发送。')
  if (!data.inlineSkill) {
    const chip = files[0]
    if (!chip || find('.loading, mat-spinner, [role=progressbar], [aria-busy=true]', chip)) return waiting
    // Gemini shows the basename without its Markdown suffix.
    const filename = chip.querySelector('.gem-attachment-text')?.textContent.trim().normalize()
    if (!filename) return waiting
    const name = data.name.normalize()
    if (filename !== name && filename !== name.replace(/\.md$/i, ''))
      return failure('Gemini 附件与所选 Skill 不符，未发送提示词')
  }
  const send = buttons.find(
    (el) =>
      form.contains(el) &&
      /^(发送(提示|消息|提示词)?|send( prompt| message)?|submit( prompt)?)$/i.test(label(el)),
  )
  if (!send || disabled(send)) return waiting
  if (action === 'send') {
    send.click()
    return { state: 'sent', keys: [] }
  }
  return { state: 'sendable' }
}
