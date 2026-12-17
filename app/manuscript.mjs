import { lexer } from 'marked'

// Read the Markdown syntax tree so '*' in arithmetic and '_' in names stay intact.
function plainText(tokens, depth = 0) {
  return tokens
    .map((token) => {
      switch (token.type) {
        case 'space':
          return token.raw
        case 'br':
        case 'hr':
          return '\n'
        case 'html':
          return /^<br\b/i.test(token.raw) ? '\n' : ''
        case 'list':
          return token.items.map((item) => plainText(item.tokens, depth).trim()).join('\n')
        case 'table':
          return [token.header, ...token.rows]
            .map((row) => row.map((cell) => plainText(cell.tokens, depth)).join('  '))
            .join('\n')
        case 'code':
          // A model may wrap the whole manuscript in a Markdown code block.
          return depth === 0 && (!token.lang || /^(md|markdown)$/i.test(token.lang))
            ? plainText(lexer(token.text), depth + 1)
            : token.text
        default: {
          const text = token.tokens ? plainText(token.tokens, depth) : token.text || ''
          return token.raw.endsWith('\n') && !text.endsWith('\n') ? text + '\n' : text
        }
      }
    })
    .join('')
}

// Normalize only for comparison. Always write the title exactly as supplied.
function comparable(text) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{Cf}~>|]/gu, '')
}

// Longest common subsequence: each character can match only once and in order.
function looksLikeTitle(first, title) {
  const expected = comparable(title)
  if (!expected) return false
  if (comparable(first) === expected) return true
  const line = first.replace(/^[\s#>*_]*(?:(?:视频标题|标题|选题)\s*[:：]\s*)?/u, '')
  const candidate = comparable(line)
  if (candidate === expected) return true

  // Never erase an introduction just because it quotes the topic.
  if (
    /^(?:大家好|各位好|朋友们|各位观众|哈喽|你好|您好|我是|欢迎|今天|这期|本期|咱们|我们来|你有没有)/u.test(
      candidate,
    )
  )
    return false
  const wrapped = /^《[^》]+》[\s\p{P}]*$/u.test(line)
  if ((!wrapped && candidate.includes(expected)) || /[。！？!?》]\s*[\p{L}\p{N}]/u.test(line)) return false

  const a = Array.from(expected)
  const b = Array.from(candidate)
  const length = Math.max(a.length, b.length)
  const required = Math.max(3, Math.ceil(length * 0.75))
  // Bound work on long opening paragraphs and err on the side of keeping text.
  if (length > 512 || Math.min(a.length, b.length) < required) return false
  const row = new Uint16Array(a.length + 1)
  for (const char of b) {
    let diagonal = 0
    for (let j = 1; j <= a.length; j++) {
      const previous = row[j]
      row[j] = char === a[j - 1] ? diagonal + 1 : Math.max(previous, row[j - 1])
      diagonal = previous
    }
  }
  return row[a.length] >= required
}

export function formatManuscript(markdown, title, { stripMarkdown, exactTitle }) {
  let text = markdown.replace(/\r\n?/g, '\n').trim()
  if (stripMarkdown) {
    // Turndown escapes raw Markdown typed by the model in a normal paragraph.
    // Chinese punctuation directly beside emphasis can also prevent delimiter recognition.
    const source = text.replace(/\\([*_\x60#>\[\]~+-])/g, '$1').replace(/^(\d+)\\\. /gm, '$1. ')
    text = plainText(lexer(source))
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }
  if (!text) throw new Error('回复中没有可保存的正文')
  if (exactTitle) {
    const first = text.split('\n', 1)[0]
    if (first !== title) {
      text = looksLikeTitle(first, title) ? title + text.slice(first.length) : title + '\n\n' + text
    }
  }
  return text
}
