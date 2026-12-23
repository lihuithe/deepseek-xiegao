import { createChat } from './web-chat.mjs'
import { onPage } from './chatgpt-page.mjs'

export const chatgpt = createChat({
  name: 'ChatGPT',
  HOME: 'https://chatgpt.com/',
  partition: 'persist:chatgpt-writing',
  onPage,
  configure: selectAstra,
})

async function selectAstra({ check, pause, progress, effort = 'medium' }) {
  if (!['medium', 'low'].includes(effort)) throw new Error('推理强度无效')
  const target = 'GPT-6.3 Astra · ' + (effort === 'low' ? '低' : '中')
  progress('正在确认 ' + target)
  const deadline = Date.now() + 35_000
  let step = 'open'
  while (Date.now() < deadline) {
    const result = await check('model', { effort, step })
    if (result.state === 'selected') return
    if (result.step) step = result.step
    await pause(350)
  }
  throw new Error('未能确认 ' + target + '，请检查 ChatGPT 模型菜单。未发送提示词。')
}
