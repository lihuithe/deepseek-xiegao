import { createChat } from './web-chat.mjs'
import { onPage } from './doubao-page.mjs'

export const doubao = createChat({
  name: '豆包',
  HOME: 'https://www.doubao.com/chat/',
  partition: 'persist:doubao-writing',
  onPage,
  async configure({ check, pause, progress, now }) {
    progress('正在选择豆包「对话」和「快速」')
    const end = now() + 35_000
    while (now() < end) {
      if ((await check('modes')).state === 'selected') return
      await pause(400)
    }
    throw new Error('无法切换到豆包「对话」和「快速」，请检查网页。未发送提示词。')
  },
})
