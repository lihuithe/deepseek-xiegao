// This function is serialized into the isolated world of the ChatGPT web view.
export function onPage(origin, action, data, insertPrompt) {
  if (location.origin !== origin) return { state: 'outside' }
  const all = (selector, root = document) => Array.from(root.querySelectorAll(selector))
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const find = (selector, root) => all(selector, root).find(visible)
  const failure = (message) => ({ state: 'error', message })
  const waiting = { state: 'waiting' }
  const disabled = (el) => el.matches(':disabled,[aria-disabled=true],[data-disabled]')
  const label = (el) => el.getAttribute('aria-label') || ''
  const buttons = all('button, [role=button]').filter(visible)
  const login = buttons.find(
    (el) =>
      el.dataset.testid === 'login-button' || /^(登录|登入|log in|sign in)$/i.test(el.textContent.trim()),
  )
  if (login || /^\/auth\//.test(location.pathname)) {
    if (action === 'login' && login && !disabled(login) && !find('[role=dialog]')) {
      login.click()
      return { state: 'clicked' }
    }
    return { state: 'login' }
  }
  const editor = find(
    '#prompt-textarea[contenteditable=true], [data-composer-markdown][contenteditable=true], .ProseMirror[contenteditable=true], textarea#prompt-textarea',
  )
  const model = buttons.find((el) =>
    /选择\s*ChatGPT\s*模型|(?:choose|select|switch)\s+(?:the\s+)?ChatGPT model/i.test(label(el)),
  )
  // The guest page also has a functioning composer.
  const account = document.querySelector(
    '[data-testid="accounts-profile-button"], [data-testid="profile-button"], button[aria-label*="个人资料菜单"], button[aria-label*="profile menu" i]',
  )
  // In the compact layout the profile button is unmounted with the closed sidebar.
  // Require both the account's model picker and the document uploader in that case.
  const compactComposer =
    window.innerWidth < 768 &&
    model &&
    document.querySelector(
      'input[type=file][aria-label="附加文件"], input[type=file][aria-label="Attach files" i], input#upload-files',
    )
  const ready = editor && (account || compactComposer)
  if (action === 'status') return { state: ready ? 'ready' : 'loading' }
  const stop = buttons.find(
    (el) =>
      el.dataset.testid === 'stop-button' ||
      /^(停止(回答|生成)?|stop( generating| streaming)?)$/i.test(label(el)),
  )
  if (action === 'stop') {
    stop?.click()
    return { state: 'stopped' }
  }

  const notices = all(
    '[role=alert], [data-testid=toast], [data-testid=error-message], [data-testid=conversation-turn-error]',
  )
    .filter(visible)
    .map((el) => el.innerText)
    .join(' ')
  if (/达到.{0,12}(上限|限额)|额度已用完|usage limit|reached.{0,18}limit|rate limit/i.test(notices))
    return failure('ChatGPT 提示已达到使用限额，请检查网页。当前批次已暂停')
  if (
    /上传失败|无法上传|不支持该文件|upload failed|unable to upload|error uploading|unsupported file/i.test(
      notices,
    )
  )
    return failure('ChatGPT 未能上传 Skill，请检查文件和网页提示')
  if (/出错了|生成出错|出了点问题|something went wrong|error generating|network error/i.test(notices))
    return failure('ChatGPT 网页报错，请检查对话。当前篇未保存')

  const normalize = (text) => text.replace(/\s+/g, ' ').trim()
  const turns = all('[data-turn-key], [data-turn-id], [data-testid^="conversation-turn-"]').filter(
    (el) => !el.parentElement.closest('[data-turn-key], [data-turn-id], [data-testid^="conversation-turn-"]'),
  )
  const key = (el) => el.dataset.turnKey || el.dataset.turnId || el.dataset.testid
  if (action === 'output') {
    const item = turns.filter((el) => !data.keys.includes(key(el))).at(-1)
    const user = all(
      '[data-user-message-bubble], [data-content-search-unit-key$=":user"], [data-message-author-role="user"]',
    ).at(-1)
    if (user && normalize(user.textContent) !== normalize(data.prompt))
      return failure('ChatGPT 当前对话与本篇提示词不符，已停止保存')
    const assistant =
      '[data-final-response], [data-message-author-role="assistant"], [data-content-search-unit-key$=":assistant"], [data-chatgpt-search-unit-key$=":assistant"], [data-conversation-role="assistant"]'
    const final = item?.querySelector('[data-final-response]')
    const body =
      item &&
      all('[data-markdown-text-style="assistant-message"], .markdown', final || item)
        .filter(
          (el) =>
            (el.closest(assistant) || item.dataset.turn === 'assistant') &&
            !el.closest(
              'details, [data-message-author-role="user"], [data-user-message-bubble], [data-testid*="reasoning"]',
            ),
        )
        .at(-1)
    const text = body?.textContent.trim() || ''
    const local = /^\/c\/local-chatgpt(?:%3A|:)/i.test(location.pathname)
    const done =
      !local &&
      user &&
      body &&
      text &&
      !stop &&
      !item.querySelector('.result-streaming, [data-is-streaming=true]') &&
      (item.querySelector(
        '[data-talvt-turn-state="complete"], [data-testid="copy-turn-action-button"], [data-testid="good-response-turn-action-button"], [aria-label="回复操作"], [aria-label="Response actions" i]',
      ) ||
        all('.turn-action-controls button', item).some((el) =>
          /朗读|重新生成|read aloud|regenerate/i.test(label(el)),
        ))
    let html = null
    if (done) {
      const copy = body.cloneNode(true)
      copy
        .querySelectorAll(
          'button, svg, .turn-action-controls, [data-testid="bazaar-action-bar-observer"], [data-testid*="citation"], [data-state][data-citation-id]',
        )
        .forEach((el) => el.remove())
      html = copy.innerHTML
    }
    return {
      state: 'output',
      accepted: !!item || !!stop,
      id: item && key(item),
      count: text.replace(/\s/g, '').length,
      html,
      // While accepting a prompt, ChatGPT briefly uses a local conversation URL.
      path: local ? '/' : location.pathname,
    }
  }

  if (!ready) return waiting
  if (turns.length || stop || location.pathname !== '/')
    return failure('当前不是空白对话，请检查 ChatGPT 网页后重试')
  const low = data.effort === 'low'
  const matches = (text) => {
    const normalized = text.replace(/\s+/g, ' ').trim()
    return low
      ? /^(?:GPT[-‑ ]?)?6\.3\s*Astra\s*(?:低|轻度|low|light)$/i.test(normalized)
      : /^(?:GPT[-‑ ]?)?6\.3\s*Astra\s*(?:中|中等|medium)$/i.test(normalized)
  }
  const mismatch = 'ChatGPT 模型或推理强度不符，已停止发送'
  if (action === 'model') {
    if (!model || disabled(model) || model.getAttribute('aria-busy') === 'true') return waiting
    const menu = all('[role=menu]').find(
      (el) => visible(el) && el.querySelector('[role=slider], [role=menuitemradio]'),
    )
    if (data.step === 'verify') {
      return !menu && matches(model.textContent) ? { state: 'selected' } : waiting
    }
    if (!menu) {
      if (data.step !== 'open') return waiting
      const down = new PointerEvent('pointerdown', {
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
        cancelable: true,
      })
      if (model.dispatchEvent(down)) model.click()
      return { step: 'model' }
    }
    const option = all('[role=menuitemradio]', menu).find((el) =>
      /^GPT[-‑ ]6\.3\s*Astra$/i.test(el.textContent.trim()),
    )
    if (!option || option.getAttribute('aria-checked') !== 'true') {
      if (data.step === 'confirm') return waiting
      if (data.step !== 'choose') {
        const picker = all('[role=menuitem]', menu).find((el) =>
          /选择模型|select model|choose model/i.test(label(el)),
        )
        if (picker) {
          picker.click()
          return { step: 'choose' }
        }
      }
      if (!option || disabled(option) || !visible(option))
        return failure('当前账号无法选择 GPT-6.3 Astra，未发送提示词')
      option.click()
      return { step: 'confirm' }
    }
    const slider = find('[role=slider]', menu)
    if (!slider || !slider.hasAttribute('aria-valuenow')) return waiting
    const position =
      Number(slider.getAttribute('aria-valuenow')) - Number(slider.getAttribute('aria-valuemin'))
    const target = low ? 0 : 1
    if (position !== target) {
      const control =
        all('[role=menuitem]', menu).find((el) => /强度|effort|intensity/i.test(label(el))) || slider
      const code = position > target ? 'ArrowLeft' : 'ArrowRight'
      control.focus()
      control.dispatchEvent(
        new KeyboardEvent('keydown', { key: code, code, bubbles: true, cancelable: true }),
      )
      return { step: 'confirm' }
    }
    menu.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
    )
    return { step: 'verify' }
  }
  if (!model || !matches(model.textContent)) return failure(mismatch)
  const form =
    editor.closest('form, [data-composer-surface-variant], [data-type="unified-composer"]') ||
    editor.parentElement.parentElement
  const editorText = () => editor.value ?? editor.innerText
  const attachments = buttons.filter(
    (el) =>
      form.contains(el) && /^(移除|删除文件|remove (?:file )?)/i.test(label(el)) && !editor.contains(el),
  )
  if ((data.inlineSkill || action === 'prepare') && attachments.length)
    return failure('ChatGPT 中已有附件，请移除后再生成')
  if (action === 'prepare') {
    if (!data.inlineSkill) {
      const files = all('input[type=file]:not(:disabled)').filter(
        (el) => !el.accept || /text\/|markdown|\.md\b|\.txt\b|\*\/\*/i.test(el.accept),
      )
      const file =
        files.find(
          (el) =>
            el.id === 'upload-files' ||
            /附加文件|添加文件|上传文件|attach files?|upload files?/i.test(label(el)),
        ) ||
        files.find((el) => form.contains(el)) ||
        (files.length === 1 && files[0])
      if (!file) return waiting
      file.setAttribute('data-xiegao-upload', data.marker)
    }
    if (editorText().trim()) {
      if (normalize(editorText()) !== normalize(data.prompt))
        return failure('ChatGPT 有未发送的文字，请清空后重试')
    } else if (!insertPrompt(editor, data)) return failure('无法填写 ChatGPT 提示词')
    return { state: 'prepared' }
  }
  const send = buttons.find(
    (el) =>
      form.contains(el) &&
      (el.dataset.testid === 'send-button' ||
        /^(发送(提示|消息|提示词)?|send( prompt| message)?)$/i.test(label(el))),
  )
  if (!data.inlineSkill) {
    const name = data.name.normalize()
    // ChatGPT may append a numeric suffix to an uploaded filename it has seen before.
    const fileMatches = (value) => {
      const filename = value
        .trim()
        .normalize()
        .replace(/^(?:移除|删除文件|remove (?:file )?)\s*/i, '')
      return filename === name || filename.replace(/\s*[（(]\d+[)）](?=\.md$)/i, '') === name
    }
    if (attachments.length > 1) return failure('ChatGPT 中有多份附件，已停止发送')
    const attached = attachments.length
      ? fileMatches(label(attachments[0]))
      : all('[title], [aria-label], span', form).some(
          (el) =>
            visible(el) &&
            !el.contains(editor) &&
            !editor.contains(el) &&
            [el.title, label(el), el.textContent].some((value) => value && fileMatches(value)),
        )
    const busy = find('[role=progressbar], [aria-busy=true], [data-loading=true]', form)
    if (!attached || busy) return waiting
  }
  if (normalize(editorText()) !== normalize(data.prompt))
    return failure('ChatGPT 输入框内容已更改，未发送提示词')
  if (!send || disabled(send)) return waiting
  if (action === 'send') {
    const keys = turns.map(key)
    send.click()
    return { state: 'sent', keys }
  }
  return { state: 'sendable' }
}
