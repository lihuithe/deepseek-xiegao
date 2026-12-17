import test from 'node:test'
import assert from 'node:assert/strict'
import { splitTitles } from '../app/library.mjs'
import { formatManuscript } from '../app/manuscript.mjs'
import { toMarkdown } from '../app/deepseek.mjs'

test('one episode per nonempty line, repeated titles retain their order', () => {
  assert.deepEqual(splitTitles(' 题一？ \r\n \n题二\r题二\n\n  题三 '), ['题一？', '题二', '题二', '题三'])
  assert.deepEqual(splitTitles('\t\r\n  '), [])
})

test('exact first line retains the input punctuation, spaces, and literal replacement characters', () => {
  const title = '怎么算拥有政治头脑？'
  const rest = '\n\n**开头**不改。\n下一段。'
  for (const first of [
    title,
    '怎么算拥有政治头脑?',
    '《' + title + '》',
    title + '。',
    '# ' + title,
    '标题：《怎么算拥有政治头脑》',
    '怎样才算拥有政治头脑？',
    '怎么算有政治头脑？',
    '《到底怎么算拥有政治头脑？》',
  ]) {
    assert.equal(formatManuscript(first + rest, title, { exactTitle: true }), title + rest)
  }
  assert.equal(
    formatManuscript('《选题 $&  +？》\r\n正文', '选题 $&  +?', { exactTitle: true }),
    '选题 $&  +?\n正文',
  )
  assert.equal(formatManuscript('题目。', '题目', { exactTitle: true }), '题目')
})

test('preserve introductions and ambiguous lines, even if they mention the topic', () => {
  const title = '怎么算拥有政治头脑？'
  for (const first of [
    '大家好，我是大家的老朋友李召伟。',
    '不一样的第一行',
    '政治头脑很重要。',
    '今天聊聊怎么算拥有政治头脑？',
    '大家好，怎么算有政治头脑？',
    '《怎么算拥有政治头脑？》这个问题值得聊。',
    '怎么算拥有政治头脑？我举个例子。',
    '算怎脑头治政有拥么',
    '头头头脑脑脑',
  ]) {
    const original = first + '\n\n第二段。\n第三段。'
    const result = formatManuscript(original, title, { exactTitle: true })
    assert.equal(result, title + '\n\n' + original)
    assert.equal(formatManuscript(result, title, { exactTitle: true }), result)
    assert.equal(formatManuscript(original, title, { exactTitle: false }), original)
  }
})

test('require three ordered matches and a high share, except punctuation-only differences', () => {
  const options = { exactTitle: true }
  assert.equal(formatManuscript('头脑好', '头脑热', options), '头脑热\n\n头脑好')
  assert.equal(formatManuscript('政治头脑', '政治头绪', options), '政治头绪')
  assert.equal(formatManuscript('《ＡＩ？》', 'AI', options), 'AI')
  assert.equal(formatManuscript('大家好！', '题目', options), '题目\n\n大家好！')
})

test('Markdown cleanup and title replacement are independent, cleanup runs first', () => {
  const text = '# 《原题》\n\n**正文**和[资料](https://example.org)。\n\n- 内容一\n- 内容二'
  const plain = '《原题》\n\n正文和资料。\n\n内容一\n内容二'
  const title = '原题？'
  assert.equal(formatManuscript(text, title, {}), text)
  assert.equal(formatManuscript(text, title, { stripMarkdown: true }), plain)
  assert.equal(formatManuscript(text, title, { exactTitle: true }), title + text.slice(text.indexOf('\n')))
  assert.equal(
    formatManuscript(text, title, { stripMarkdown: true, exactTitle: true }),
    title + plain.slice(plain.indexOf('\n')),
  )
  assert.equal(
    formatManuscript('**大家好**，我是老朋友。\n\n继续。', title, { stripMarkdown: true, exactTitle: true }),
    title + '\n\n大家好，我是老朋友。\n\n继续。',
  )
})

test('DeepSeek rendered and raw markup, fenced Markdown, quotes and normal punctuation', () => {
  const html =
    '<p>《提问》</p><p>**原样强调**，<strong>“重点”</strong>是 3 * 5，a_b_c</p><blockquote>引用正文</blockquote>'
  const options = { stripMarkdown: true }
  assert.equal(
    formatManuscript(toMarkdown(html), '提问', options),
    '《提问》\n\n原样强调，“重点”是 3 * 5，a_b_c\n\n引用正文',
  )
  assert.equal(
    formatManuscript('~~~markdown\n# 开场\n\n1. **你好**\n2. 大家好\n~~~', '题', options),
    '开场\n\n你好\n大家好',
  )
  assert.throws(() => formatManuscript('---', '标题', { ...options, exactTitle: true }), /没有可保存/)
})
