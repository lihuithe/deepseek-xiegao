import { createChat } from './web-chat.mjs'
import { onPage } from './gemini-page.mjs'

export const gemini = createChat({
  name: 'Gemini',
  HOME: 'https://gemini.google.com/app',
  partition: 'persist:gemini-writing',
  matchesPage: (url) => /^https:\/\/gemini\.google\.com\/(?:u\/\d+\/)?app(?:[/?#]|$)/.test(url),
  onPage,
  async configure({ check, pause, progress, now }) {
    progress('正在检查 Gemini 新对话')
    const deadline = now() + 35_000
    while (now() < deadline) {
      if ((await check('status')).state === 'ready') return
      await pause(300)
    }
    throw new Error('未能打开 Gemini 新对话，请检查登录状态和网络。未发送提示词。')
  },
})
