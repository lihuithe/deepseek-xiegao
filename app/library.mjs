import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { constants } from 'node:fs'
import {
  access,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  rmdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { randomUUID } from 'node:crypto'

export const DEFAULT_PROMPT = `《{{标题}}》

基于这个选题创作一篇6000字的口播文稿，skill里面的其他生产环节不需要，只需要创作好口播文稿就行。直接输出给我。请严格输出大于6000字以上的口播文稿，但是别为了凑字数灌水降低信息密度。`
export const FILENAME = '口播文稿.md'
const folderPattern = /^(\d{1,2}月\d{1,2}日)(\d+)-(.+)$/u

export const SKILL_NAME = '硬核李奥深度内容生产skill.md'
const projectRoot = fileURLToPath(new URL('../', import.meta.url))

export function defaults(downloads, skillDirectory = projectRoot) {
  const root = path.join(downloads, '小黑宣传')
  return {
    root,
    skill: path.join(skillDirectory, SKILL_NAME),
    template: DEFAULT_PROMPT,
    title: '',
    provider: 'deepseek',
    effort: 'medium',
    stripMarkdown: false,
    exactTitle: false,
    inlineSkill: false,
    projects: [],
  }
}

export async function loadSettings(file, fallback) {
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'))
    const settings = { ...fallback }
    for (const key of ['root', 'title', 'template']) {
      if (typeof saved[key] === 'string') settings[key] = saved[key]
    }
    for (const key of ['stripMarkdown', 'exactTitle', 'inlineSkill']) {
      if (typeof saved[key] === 'boolean') settings[key] = saved[key]
    }
    if (['deepseek', 'chatgpt', 'doubao', 'gemini', 'dsapi'].includes(saved.provider))
      settings.provider = saved.provider
    if (['medium', 'low'].includes(saved.effort)) settings.effort = saved.effort
    // Older versions cached the absolute Downloads path, even for the default.
    const legacyDefault = path.join(fallback.root, SKILL_NAME)
    const custom = saved.customSkill ?? (saved.skill !== legacyDefault ? saved.skill : null)
    if (typeof custom === 'string' && custom) settings.skill = custom
    if (Array.isArray(saved.projects))
      settings.projects = saved.projects.filter(
        (p) => p && ['root', 'name', 'title'].every((key) => typeof p[key] === 'string'),
      )
    return settings
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return fallback
  }
}

export async function saveSettings(file, settings, defaultSkill = path.join(projectRoot, SKILL_NAME)) {
  const tmp = file + '.' + randomUUID()
  const { skill, ...saved } = settings
  // Resolve the built-in file afresh when the app moves or switches between dev and packaged.
  if (skill !== defaultSkill) saved.customSkill = skill
  try {
    await writeFile(tmp, JSON.stringify(saved, null, 2), { mode: 0o600 })
    await rename(tmp, file)
  } finally {
    await unlink(tmp).catch(() => {})
  }
}

export function splitTitles(input) {
  return input
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

export function makePrompt(template, title) {
  if (!title.trim()) throw new Error('请输入视频标题')
  if (!template.trim()) throw new Error('请填写提示词模板')
  const variable = /\{\{\s*(?:标题|title)\s*\}\}/gi
  return variable.test(template)
    ? template.trim().replace(variable, () => title.trim())
    : `《${title.trim()}》\n\n${template.trim()}`
}

export async function makeWritingRequest({ template, skill, inlineSkill, effort }, title) {
  const prompt = makePrompt(template, title)
  await skillSize(skill).catch(() => {
    throw new Error('Skill 文件为空或无法读取，请重新选择')
  })
  if (!inlineSkill) return { prompt, skill, effort }

  const bytes = await readFile(skill).catch(() => {
    throw new Error('无法读取 Skill 文件，请重新选择')
  })
  let content
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n')
  } catch {
    throw new Error('无法读取 Skill 内容，请将文件保存为 UTF-8 格式')
  }
  if (!content.trim()) throw new Error('Skill 文件内容为空，请重新选择')
  // Substitute only in the template. Braces and Markdown in the Skill are literal text.
  return { prompt: `${prompt}\n-\n${path.basename(skill)}\n\n${content}`, skill: null, effort }
}

export function dayLabel(date = new Date()) {
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

function safeTitle(title) {
  const clean = title
    .trim()
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/[\\/:*?"<>|]/g, (char) => '＼／：＊？”＜＞｜'['\\/:*?"<>|'.indexOf(char)])
  // Reserve space for the date and sequence within the 255-byte filename limit.
  let result = ''
  for (const char of clean) {
    if (Buffer.byteLength(result + char) > 220) return result + '…'
    result += char
  }
  return result
}

async function entries(root) {
  try {
    return await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

export async function plan(root, title, day = dayLabel()) {
  let number = 1
  for (const entry of await entries(root)) {
    if (!entry.isDirectory()) continue
    const match = folderPattern.exec(entry.name)
    if (match?.[1] === day && Number.isSafeInteger(+match[2] + 1)) number = Math.max(number, +match[2] + 1)
  }
  const name = `${day}${number}-${safeTitle(title) || '视频标题'}`
  return { day, number, name, file: path.join(root, name, FILENAME) }
}

export async function skillSize(file) {
  if (!/\.md$/i.test(file)) throw new Error('请选择 .md 格式的 Skill 文件')
  const info = await stat(file)
  await access(file, constants.R_OK)
  if (!info.isFile() || !info.size) throw new Error('Skill 文件为空或无法读取')
  return info.size
}

export async function checkRoot(root) {
  await mkdir(root, { recursive: true })
  await access(root, constants.W_OK | constants.R_OK)
}

// Only folders explicitly created by this app can be used again for a pending draft.
async function checkProject({ root, name, title }) {
  if (path.basename(name) !== name) return null
  const match = folderPattern.exec(name)
  if (!match || match[3] !== safeTitle(title)) return null
  const dir = path.join(root, name)
  const file = path.join(dir, FILENAME)
  const info = await lstat(dir).catch((error) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (!info?.isDirectory()) return null
  try {
    await lstat(file)
    return null
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return { day: match[1], number: +match[2], name, file, reserved: true }
}

// Repeated titles represent separate episodes. Match each folder at most once,
// in creation order, even if the title list was edited or the app restarted.
export async function matchProjects({ root, projects }, titles) {
  const available = new Map(titles.map((title) => [title, []]))
  const seen = new Set()
  for (const project of projects) {
    if (project.root !== root || !available.has(project.title) || seen.has(project.name)) continue
    const target = await checkProject(project)
    if (target) {
      available.get(project.title).push(target)
      seen.add(project.name)
    }
  }
  return titles.map((title) => available.get(title).shift() || null)
}

export async function findProject(settings, title) {
  return (await matchProjects(settings, [title.trim()]))[0]
}

export async function createProject(root, title, day = dayLabel()) {
  if (!title.trim()) throw new Error('请输入视频标题')
  await checkRoot(root)
  for (let attempt = 0; attempt < 10; attempt++) {
    const target = await plan(root, title, day)
    const dir = path.dirname(target.file)
    try {
      await mkdir(dir)
      return target
    } catch (error) {
      if (error.code === 'EEXIST') continue
      throw error
    }
  }
  throw new Error('目录已被占用，请重试')
}

export async function saveScript(root, { day, title, content }, project = null) {
  if (!content.trim() || !title.trim()) throw new Error('文稿或标题为空')
  const target = project || (await createProject(root, title, day))
  const dir = path.dirname(target.file)
  if (path.dirname(dir) !== path.resolve(root) || !(await lstat(dir)).isDirectory())
    throw new Error('项目文件夹不可用')
  try {
    await writeFile(target.file, content.trim() + '\n', { flag: 'wx', flush: true })
    return target
  } catch (error) {
    if (!project) await rmdir(dir).catch(() => {})
    throw error
  }
}

export async function history(root) {
  const result = []
  for (const item of await entries(root)) {
    const match = folderPattern.exec(item.name)
    if (!item.isDirectory() || !match) continue
    const file = path.join(root, item.name, FILENAME)
    const info = await lstat(file).catch(() => null)
    if (info?.isFile())
      result.push({ name: item.name, day: match[1], number: +match[2], title: match[3], time: info.mtimeMs })
  }
  return result.sort((a, b) => b.time - a.time)
}

export async function openScript(root, name) {
  if (typeof name !== 'string' || path.basename(name) !== name || !folderPattern.test(name))
    throw new Error('无效的文稿目录')
  const dir = path.join(root, name)
  const file = path.join(dir, FILENAME)
  if (!(await lstat(dir)).isDirectory() || !(await lstat(file)).isFile()) throw new Error('未找到文稿')
  return { name, file, content: await readFile(file, 'utf8') }
}

// Validate the original on disk immediately before replacing it. Never follow a symlink.
export async function updateScript(root, { name, file, original, text }) {
  if (typeof original !== 'string' || typeof text !== 'string') throw new Error('文稿内容无效')
  const current = await openScript(root, name)
  if (current.file !== file || current.content !== original) {
    throw new Error('原文件已在其他位置修改。你的编辑仍保留在这里，请复制后重新打开文稿。')
  }
  const tmp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp')
  const content = original.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text
  try {
    const { mode } = await lstat(file)
    await writeFile(tmp, content, { flag: 'wx', mode: mode & 0o777, flush: true })
    if ((await openScript(root, name)).content !== original) throw new Error('原文件已变更，未覆盖')
    await rename(tmp, file)
  } finally {
    await unlink(tmp).catch(() => {})
  }
  return { name, file, content }
}
