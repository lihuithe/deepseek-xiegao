import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  dayLabel,
  plan,
  defaults,
  SKILL_NAME,
  createProject,
  findProject,
  updateScript,
  history,
  openScript,
  saveScript,
  makePrompt,
  makeWritingRequest,
  saveSettings,
  loadSettings,
} from '../app/library.mjs'
import { toMarkdown } from '../app/web-chat.mjs'

async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), 'xiegao-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('uses local date and directory max, even with gaps or folders without scripts', async (t) => {
  const root = await directory(t)
  const day = dayLabel(new Date(2026, 1, 3, 0, 5))
  assert.equal(day, '2月3日')
  for (const name of ['2月3日1-前稿', '2月3日12-手工目录', '12月3日99-其他', '2月30日89-其他']) {
    await mkdir(join(root, name))
  }
  await writeFile(join(root, '2月3日59-普通文件'), 'ignored')
  const target = await plan(root, '这/是:标题？', day)
  assert.equal(target.name, '2月3日13-这／是：标题？')
  assert.equal((await plan(root, '标题', '2月4日')).number, 1)
  assert.ok(Buffer.byteLength((await plan(root, '好'.repeat(300))).name) < 256)
})

test('rechecks on save, reserves distinct folders, and opens only named scripts', async (t) => {
  const root = await directory(t)
  const draft = { day: '12月16日', title: '选题', content: '# 口播\n\n**正文**' }
  assert.equal((await plan(root, draft.title, draft.day)).number, 1)
  await mkdir(join(root, '12月16日3-手动'))
  const results = await Promise.all([saveScript(root, draft), saveScript(root, draft)])
  assert.deepEqual(results.map((result) => result.number).sort(), [4, 5])
  const rows = await history(root)
  assert.equal(rows.length, 2)
  const doc = await openScript(root, rows[0].name)
  assert.equal(await readFile(doc.file, 'utf8'), draft.content + '\n')
  await assert.rejects(openScript(root, '../wrong'))
})

test('literal titles, fallback title placement, and saved preferences', async (t) => {
  assert.equal(makePrompt('《{{标题}}》 {{title}}', '$&'), '《$&》 $&')
  assert.equal(makePrompt('要求', '题'), '《题》\n\n要求')
  assert.throws(() => makePrompt('  ', '题'))
  const root = await directory(t)
  const file = join(root, 'settings.json')
  const original = defaults(root)
  const custom = { ...original, template: '口播 {{标题}}', title: '新闻', skill: '/custom/new.md' }
  await saveSettings(file, custom)
  assert.deepEqual(await loadSettings(file, original), custom)
})

test('inline Skill appends the filename and literal Markdown once, and reads each new version', async (t) => {
  const root = await directory(t)
  const skill = join(root, '写稿版.md')
  const template = '《{{标题}}》\n\n请改写《{{标题}}》'
  const settings = { ...defaults(root), skill, template }
  const source = '## 写稿要求\n\n{字数}、{{标题}}、$&、**原文**\n'
  await writeFile(skill, '\ufeff' + source.replaceAll('\n', '\r\n'))
  const prompt = '《选题》\n\n请改写《选题》'
  assert.equal(settings.inlineSkill, false)
  assert.deepEqual(await makeWritingRequest(settings, '选题'), { prompt, skill, effort: 'medium' })
  settings.inlineSkill = true
  const config = join(root, 'writing.json')
  await saveSettings(config, settings)
  assert.deepEqual(await loadSettings(config, defaults(root)), settings)
  assert.deepEqual(await makeWritingRequest(settings, '选题'), {
    prompt: prompt + '\n-\n写稿版.md\n\n' + source,
    skill: null,
    effort: 'medium',
  })
  await writeFile(skill, '更新的要求')
  assert.equal(
    (await makeWritingRequest(settings, '下一篇')).prompt,
    '《下一篇》\n\n请改写《下一篇》\n-\n写稿版.md\n\n更新的要求',
  )
  assert.equal(settings.template, template)
  assert.ok(!(await readFile(config, 'utf8')).includes('写稿要求'))
  await writeFile(skill, '\r\n   ')
  await assert.rejects(makeWritingRequest(settings, '选题'), /为空/)
  await writeFile(skill, Uint8Array.of(0xff))
  await assert.rejects(makeWritingRequest(settings, '选题'), /UTF-8/)
  await rm(skill)
  await assert.rejects(makeWritingRequest(settings, '选题'), /无法读取/)
})

test('turns response HTML into Markdown without search badges or buttons', () => {
  const html =
    '<h1>标题</h1><p><strong>结论</strong>。<a href="https://example.org"><span class="ds-markdown-cite"><span>-</span>4</span></a><button>复制</button></p><p><a href="https://example.org">正文链接</a></p>'
  assert.equal(toMarkdown(html), '# 标题\n\n**结论**。\n\n[正文链接](https://example.org)')
})

test('default Skill follows the project or packaged app, including legacy settings', async (t) => {
  const dir = await directory(t)
  const file = join(dir, 'settings.json')
  const dev = defaults(dir)
  const packaged = defaults(dir, join(dir, 'Resources'))
  assert.equal(dev.skill, join(import.meta.dirname, '..', SKILL_NAME))
  const legacy = join(dev.root, SKILL_NAME)
  await writeFile(file, JSON.stringify({ skill: legacy, root: '/custom/output' }))
  const restored = await loadSettings(file, dev)
  assert.equal(restored.skill, dev.skill)
  assert.equal(restored.root, '/custom/output')
  await saveSettings(file, restored, dev.skill)
  assert.equal((await loadSettings(file, packaged)).skill, join(dir, 'Resources', SKILL_NAME))
  await saveSettings(file, packaged, packaged.skill)
  assert.equal((await loadSettings(file, dev)).skill, dev.skill)
  await writeFile(file, JSON.stringify({ skill: '/custom/old.md' }))
  assert.equal((await loadSettings(file, packaged)).skill, '/custom/old.md')
  await saveSettings(file, { ...dev, skill: legacy }, dev.skill)
  assert.equal((await loadSettings(file, dev)).skill, legacy)
})

test('restores a reserved project after restart and refuses to replace an existing script', async (t) => {
  const root = await directory(t)
  const title = '已选文件夹'
  const { name, file } = await createProject(root, title, '12月16日')
  const config = join(root, 'settings.json')
  await saveSettings(config, { ...defaults(root), root, title, projects: [{ root, title, name }] })
  const settings = await loadSettings(config, defaults(root))
  const project = await findProject(settings, title)
  assert.equal(project.name, name)
  assert.equal(await findProject(settings, '另一条'), null)
  await writeFile(file, '手动保存')
  assert.equal(await findProject(settings, title), null)
  await assert.rejects(saveScript(root, { title, content: '新文稿' }, project), /EEXIST/)
  assert.equal(await readFile(file, 'utf8'), '手动保存')
})

test('edit conflicts retain external text and do not replace a different project', async (t) => {
  const root = await directory(t)
  const { file, name } = await saveScript(root, { title: '文稿', content: '初版' })
  const change = { file, name, original: '初版\n', text: '修改' }
  await writeFile(file, '外部改动')
  await assert.rejects(updateScript(root, change), /原文件/)
  assert.equal(await readFile(file, 'utf8'), '外部改动')
  await assert.rejects(updateScript(root, { ...change, original: '外部改动', file: join(root, '别的文件') }))
})

test('provider and reasoning preferences migrate, persist and reject unknown values', async (t) => {
  const temp = await directory(t)
  const file = join(temp, 'writing.json')
  const fallback = defaults(temp)
  await writeFile(file, JSON.stringify({ title: '第一期\n第二期', exactTitle: true, stripMarkdown: true }))
  const previous = await loadSettings(file, fallback)
  assert.equal(previous.provider, 'deepseek')
  assert.equal(previous.effort, 'medium')
  const changed = { ...previous, provider: 'chatgpt', effort: 'low' }
  await saveSettings(file, changed)
  assert.deepEqual(await loadSettings(file, fallback), changed)
  const doubao = { ...changed, provider: 'doubao' }
  await saveSettings(file, doubao)
  assert.deepEqual(await loadSettings(file, fallback), doubao)
  const gemini = { ...changed, provider: 'gemini' }
  await saveSettings(file, gemini)
  assert.deepEqual(await loadSettings(file, fallback), gemini)
  await writeFile(file, JSON.stringify({ ...previous, provider: 'unknown', effort: 'auto' }))
  assert.deepEqual(await loadSettings(file, fallback), previous)
})
