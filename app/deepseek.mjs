import { createChat } from './web-chat.mjs'
import { onPage } from './page.mjs'

export const deepseek = createChat({
  name: 'DeepSeek',
  HOME: 'https://chat.deepseek.com/',
  partition: 'persist:deepseek-writing',
  onPage,
  configure: enableThinking,
})

async function enableThinking({ check, pause, progress }) {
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
}
