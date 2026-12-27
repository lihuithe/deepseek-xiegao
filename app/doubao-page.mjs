// Serialized into an isolated world. Only the selected site's own composer is controlled.
export function onPage(origin, action, data, insertPrompt) {
  if (location.origin !== origin) return { state: 'outside' }
  const all = (selector, root = document) => Array.from(root.querySelectorAll(selector))
  const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  const find = (selector, root) => all(selector, root).find(visible)
  const text = (el) => el?.innerText?.trim() || ''
  const normalize = (value) => value.replace(/\s+/g, ' ').trim()
  const disabled = (el) =>
    el.matches(':disabled,[aria-disabled=true],[data-disabled=true],[data-disabled=""],[aria-busy=true]')
  const waiting = { state: 'waiting' }
  const fail = (message) => ({ state: 'error', message })
  const dialog = find('[role=dialog]')
  if (dialog && /下载电脑版.*订阅权益/s.test(text(dialog))) {
    find('button[aria-label="关闭"]', dialog)?.click()
    return waiting
  }
  const login =
    find('[data-testid=to_login_button]') || all('button').find((el) => visible(el) && text(el) === '登录')
  if (login || find('[data-testid=not_login_about_us]')) {
    if (action === 'login' && !dialog && login && !disabled(login)) {
      login.click()
      return { state: 'clicked' }
    }
    return { state: 'login' }
  }
  const account = document.querySelector(
    '[data-testid=chat_header_avatar_button], [data-testid=sidebar_footer_setting_entry]',
  )
  const input = find('[data-testid=chat_input]')
  const editor = input && find('.ProseMirror[contenteditable=true],textarea,[contenteditable=true]', input)
  const toggle = find('[data-testid=conversation-mode-switch]')
  const ready = account && (editor || toggle)
  // The isolated world resets on navigation. Leave manual changes alone until the next page load.
  if (ready && !dialog && (action === 'status' || action === 'modes') && !window.xiegaoSidebarInitialized) {
    const collapsed = find(
      '[aria-label="显示侧栏"], [aria-label="展开侧栏"], [data-testid=siderbar_closed_status_btn]',
    )
    const close = find('[aria-label="收起侧栏"]') || find('[data-testid=siderbar_close_btn]')
    if (collapsed) {
      window.xiegaoSidebarInitialized = true
    } else if (close && !disabled(close)) {
      window.xiegaoSidebarInitialized = true
      close.click()
    }
  }
  if (action === 'status') return { state: ready ? 'ready' : 'loading' }
  const stop = find(
    '[data-testid=stop_button],[data-testid=stop_generate_button],button[aria-label="停止生成"],button[aria-label="停止"]',
  )
  if (action === 'stop') {
    stop?.click()
    return { state: 'stopped' }
  }
  const alerts = all('[role=alert], [role=status], [data-sonner-toast]').filter(visible).map(text).join(' ')
  if (/上传失败|解析失败|文件格式不支持|不支持该文件|无法上传/.test(alerts))
    return fail('豆包未能上传或解析 Skill，请检查网页提示')
  if (/额度不足|已达.{0,10}上限|需要付费|次数已用完|请求过于频繁/.test(alerts))
    return fail('豆包提示额度或频率受限，当前篇未保存')
  const challenge = find('iframe[src*="/verifycenter/captcha/"], iframe[title="验证码"]')
  if (challenge) return { state: 'verification' }
  if (dialog && /支付|付费|购买|开通会员|升级套餐|消耗积分/.test(text(dialog)))
    return fail('豆包提示需要付费或消耗积分，请检查网页')
  const list = find('[data-testid=message-list]')
  const messages = list ? all('[data-testid=receive_message], [data-message-role=assistant]', list) : []
  const key = (el) => el.dataset.messageId || el.closest('[data-message-id]')?.dataset.messageId || 'reply'
  if (action === 'output') {
    const local = /^\/chat(?:\/(?:local_.*)?)?$/.test(location.pathname)
    const turns = list ? all('[data-testid=send_message]', list) : []
    const sent = turns.at(-1)
    // The editor was checked in full before sending. The rendered bubble can
    // contain Markdown decoration, injected controls and extra line breaks.
    const compact = (value) => value.normalize().replace(/[\s\u200b-\u200f\ufeff]/gu, '')
    const matchesPrompt = () => {
      const pieces = all('[data-testid=message_text_content]', sent)
      const copies = pieces.map((piece) => {
        const copy = piece.cloneNode(true)
        copy.querySelectorAll('button,[role=button],svg,[aria-hidden=true]').forEach((el) => el.remove())
        return copy
      })
      const displayed = () => compact(copies.map((el) => el.textContent).join(''))
      const expected = compact(data.prompt)
      if (displayed() === expected) return true
      // Doubao turns **words** into <strong>words</strong>. Restore the
      // delimiters on detached copies, retaining the entire prompt comparison.
      for (const copy of copies) {
        for (const bold of copy.querySelectorAll('strong,b')) bold.replaceWith('**' + bold.textContent + '**')
      }
      return displayed() === expected
    }
    const path = local ? '/' : location.pathname
    const failed = !!list?.querySelector('[data-testid=message_box_failed_icon]')
    const reply = messages.filter((m) => !data.keys.includes(key(m))).at(-1)
    const pending =
      stop ||
      reply?.matches('[data-streaming=true]') ||
      reply?.querySelector('[data-streaming=true],[data-testid=message_loading]')
    if (sent && (turns.length !== 1 || !matchesPrompt()))
      return { state: 'output', path, failed, unmatched: true, processing: !!pending }
    const blocks = reply
      ? all('[data-testid=message_text_content]', reply).filter(
          (el) =>
            !el.closest(
              '[data-testid=message_thinking], [data-testid=suggest_message_list], [data-testid=message_action_bar], [aria-hidden=true]',
            ),
        )
      : []
    const count = blocks.map(text).join('').replace(/\s/g, '').length
    const actions = reply?.querySelector(
      '[data-testid=message_action_copy], [data-testid=message_action_regenerate]',
    )
    const done = !!(sent && reply && count && actions && !pending && !local)
    let html = null
    if (done) {
      html = blocks
        .map((block) => {
          const copy = block.cloneNode(true)
          copy
            .querySelectorAll(
              'button,svg,[hidden],[aria-hidden=true],[data-testid*=citation],[data-message-reference=search],[data-testid=suggest_message_list]',
            )
            .forEach((el) => el.remove())
          return copy.innerHTML
        })
        .join('\n')
    }
    return {
      state: 'output',
      accepted: !!sent || !!reply || !!stop,
      id: reply && key(reply),
      count,
      html,
      path,
      failed,
    }
  }
  if (!account) return waiting
  if (!/^\/chat\/?$/.test(location.pathname) || messages.length || stop)
    return fail('当前不是豆包新对话，请重新开始生成')
  // The home screen has a segmented switch. The expanded composer uses a menu.
  const mode = find(
    '[data-testid=chat_input_action_mode], [data-testid=chat_input] button[aria-label="对话"], [data-testid=chat_input] button[aria-label^="工作"]',
  )
  const model = find('[data-testid=chat_input_action_model]')
  const adjusting = { state: 'adjusting' }
  const chatTab = toggle && all('button,[role=tab]', toggle).find((el) => visible(el) && text(el) === '对话')
  const active = chatTab?.matches(
    '.v4-home-active,[aria-selected=true],[aria-pressed=true],[data-state=active]',
  )
  const choose = (button, target) => {
    const items = all('[role=menuitem],[role=menuitemradio],[role=option]').filter(visible)
    const option = items.find((el) => text(el) === target)
    if (option && !disabled(option)) {
      option.click()
    } else if (button && !items.length && !disabled(button)) {
      // The site's menu opens on pointerdown, not on a synthetic click.
      for (const type of ['pointerdown', 'pointerup'])
        button.dispatchEvent(
          new PointerEvent(type, { button: 0, pointerType: 'mouse', bubbles: true, cancelable: true }),
        )
    }
    return adjusting
  }
  if (chatTab && !active) {
    if (!disabled(chatTab)) chatTab.click()
    return adjusting
  }
  if (mode && (text(mode) || mode.getAttribute('aria-label')) !== '对话') return choose(mode, '对话')
  if (!active && !mode) return waiting
  if (!model || disabled(model)) return waiting
  if (text(model) !== '快速') return choose(model, '快速')
  if (action === 'modes') return { state: 'selected' }
  if (!editor) return waiting
  const current = () => normalize(editor.value ?? editor.innerText)
  const attachments = all('[data-testid=attachment_file_item]', input).filter(visible)
  if ((data.inlineSkill || action === 'prepare') && attachments.length)
    return fail('豆包中已有附件，请移除后再生成')
  if (action === 'prepare') {
    if (!data.inlineSkill) {
      const file = all('input[type=file]:not(:disabled)').find((el) =>
        /\.md\b|markdown|text\/\*/i.test(el.accept),
      )
      if (!file) {
        find('[data-testid=upload_file_button]', input)?.click()
        return waiting
      }
      file.setAttribute('data-xiegao-upload', data.marker)
    }
    if (current() && current() !== normalize(data.prompt)) return fail('豆包中有未发送的草稿，请清空后重试')
    if (!current() && !insertPrompt(editor, data)) return fail('无法填写豆包提示词')
    return { state: 'prepared' }
  }
  const send = find('[data-testid=chat_input_send_button],button[aria-label="发送"]', input)
  if (!data.inlineSkill) {
    if (attachments.length > 1) return fail('豆包中有多份附件，未发送')
    const file = attachments[0]
    if (!file) return waiting
    const filename = find('[data-testid=message_nested_content_file_name]', file)
    if (text(filename).normalize() !== data.name.normalize()) return waiting
    if (/上传失败|解析失败|重新上传|文件不支持/.test(text(file))) return fail('豆包未能解析 Skill')
    const stage = text(file).replace(text(filename), '')
    const busy =
      find('[role=progressbar],[aria-busy=true],[data-loading=true]', file) ||
      /上传中|正在上传|解析中|正在解析|处理中|上传排队|%|uploading|processing|parsing/i.test(stage)
    if (busy || !/(?:markdown|\bmd\b)/i.test(stage)) return waiting
  }
  if (current() !== normalize(data.prompt))
    return fail('豆包输入框未保留完整提示词，请检查字数限制。未发送。')
  if (!send || disabled(send)) return waiting
  if (action === 'send') {
    const keys = messages.map(key)
    send.click()
    return { state: 'sent', keys }
  }
  return { state: 'sendable' }
}
