// Runs in an isolated Chromium world. Keep all DOM selectors here.
export function onPage(origin, action, data) {
  if (location.origin !== origin) return { state: 'outside' }
  if (/\/sign_in|\/login/.test(location.pathname)) return { state: 'login' }
  const all = (selector, container = document) => Array.from(container.querySelectorAll(selector))
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const editor = all('textarea').filter(visible).at(-1)
  if (!editor) return { state: 'loading' }
  if (action === 'status') return { state: 'ready', home: location.pathname === '/' }

  const label = (el) => [el.getAttribute('aria-label'), el.title, el.dataset.testid].join(' ')
  const circle = '.ds-button--primary.ds-button--circle'
  const controls = all('button,[role="button"]').filter(visible)
  const send =
    controls.find(
      (el) => el.matches(circle) && el.querySelector('path')?.getAttribute('d')?.startsWith('M8.3125'),
    ) || controls.find((el) => /(^|\s)(发送(消息)?|send( message)?|send-button)(\s|$)/i.test(label(el)))
  const stop = controls.find(
    (el) =>
      /停止生成|停止回答|stop generating|stop-button/i.test(label(el)) ||
      (!send && el.matches(circle) && el.querySelector('svg')),
  )
  const enabled =
    send && !stop && !send.matches('.ds-button--disabled,:disabled,[aria-disabled="true"],[tabindex="-1"]')
  const main = '.ds-assistant-message-main-content'
  const items = all('[data-virtual-list-item-key]').filter((el) => el.querySelector(main))
  const key = (el) => el.dataset.virtualListItemKey

  if (action === 'stop') {
    if (stop) stop.click()
    return { state: 'stopped' }
  }
  if (action === 'output') {
    const item = items.filter((el) => !data.keys.includes(key(el))).at(-1)
    const body = item?.querySelector(main)
    const text = body?.innerText.trim() || ''
    const accepted = !!item || !!stop || !editor.value.trim()
    const actions = item
      ? all('[role="button"].ds-button--iconLabelTertiary,button[aria-label]', item).filter(visible)
      : []
    const done =
      !!send &&
      !stop &&
      actions.length >= 3 &&
      !!text &&
      !/^(正在阅读|正在解析|正在思考|思考中|深度思考中|reading|processing|thinking)[.…\s]*$/i.test(text)
    const warning = item?.innerText || ''
    if (
      done &&
      /超出字数限制|只阅读了前\s*\d+%|已停止生成|回答已中断|服务器繁忙，请稍后再试|only read the first\s*\d+%|generation stopped/i.test(
        warning,
      )
    ) {
      return { state: 'error', message: '网页提示内容不完整，请检查对话。未保存文稿。' }
    }
    return {
      state: 'output',
      accepted,
      id: item && key(item),
      count: text.replace(/\s/g, '').length,
      html: done ? body.innerHTML : null,
      path: location.pathname,
    }
  }

  if (items.length || stop || location.pathname !== '/') {
    return { state: 'error', message: '当前不是空白对话，请重新开始生成' }
  }
  const thinking = all('[aria-pressed],.ds-toggle-button').find(
    (el) => visible(el) && /^(深度思考|DeepThink)(\s*[（(].*)?$/i.test(el.innerText.trim()),
  )
  const selected = thinking?.getAttribute('aria-pressed') === 'true'
  if (action === 'thinking') {
    if (selected) return { state: 'selected' }
    if (
      thinking?.getAttribute('aria-pressed') === 'false' &&
      !data.clicked &&
      !thinking.matches('[aria-disabled=true],:disabled')
    ) {
      thinking.click()
      return { state: 'clicked' }
    }
    return { state: 'waiting' }
  }
  if (!selected) return { state: 'error', message: '深度思考未开启，已停止发送。请检查网页后重试。' }
  if (
    data.inlineSkill &&
    (all('input[type=file]').some((el) => el.files?.length) ||
      controls.some((el) => /移除附件|删除附件|删除文件|remove (file|attachment)/i.test(label(el))))
  ) {
    return { state: 'error', message: 'DeepSeek 中已有附件，请移除后再生成' }
  }
  if (action === 'prepare') {
    if (!data.inlineSkill) {
      const files = all('input[type="file"]:not(:disabled)').filter(
        (el) => !el.accept || /(\.md\b|markdown|text\/|\.txt\b|\*\/\*)/i.test(el.accept),
      )
      const input =
        files.find((el) =>
          all('svg path', el.parentElement).some((p) => p.getAttribute('d')?.startsWith('M5.5498')),
        ) ||
        files.find((el) => /markdown|\.md\b|\.txt\b/i.test(el.accept)) ||
        files[0]
      if (!input) return { state: 'loading' }
      input.setAttribute('data-xiegao-upload', data.marker)
    }
    if (editor.value.trim() && editor.value !== data.prompt) {
      return { state: 'error', message: '网页里有未发送的文字，请清空后重试' }
    }
    editor.focus()
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    set.call(editor, data.prompt)
    editor.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText', data: data.prompt }),
    )
    editor.dispatchEvent(new Event('change', { bubbles: true }))
    return { state: 'prepared' }
  }

  if (data.inlineSkill) {
    if (editor.value !== data.prompt)
      return { state: 'error', message: 'DeepSeek 输入框未保留完整提示词，请检查字数限制。未发送。' }
    if (!enabled) return { state: 'waiting' }
  } else {
    // Match the attachment card, not just the file input's local value.
    const name = data.name.normalize()
    const match = (text) => {
      const value = text?.trim().normalize()
      return (
        value === name ||
        (value?.length >= 5 && /(\.\.\.|…)$/.test(value) && name.startsWith(value.replace(/(\.\.\.|…)$/, '')))
      )
    }
    const file = all('div,span,p,[title]')
      .reverse()
      .find(
        (el) =>
          visible(el) && (match(el.title) || match(el.textContent)) && !el.closest('textarea,nav,aside'),
      )
    let container = file
    for (let i = 0; container && i < 4; i++) {
      const parent = container.parentElement
      if (!parent || parent.querySelector('textarea') || parent.textContent.length > name.length + 180) break
      container = parent
    }
    const nearby = container?.textContent.replace(data.name, '') || ''
    if (
      /上传失败|解析失败|不支持该文件|upload failed|parse failed/i.test(
        nearby + (document.querySelector('[role=alert]')?.textContent || ''),
      )
    ) {
      return { state: 'error', message: 'Skill 上传或解析失败，请检查网页提示' }
    }
    const busy =
      container?.querySelector('[aria-busy=true],[role=progressbar],[data-loading=true]') ||
      /正在上传|上传中|正在解析|解析中|uploading|parsing|processing/i.test(nearby)
    if (!enabled || !file || busy || editor.value !== data.prompt) return { state: 'uploading' }
  }
  if (action === 'send') {
    const keys = items.map(key)
    send.click()
    return { state: 'sent', keys }
  }
  return { state: 'sendable' }
}
