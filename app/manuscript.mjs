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
    // Compare literally and replace exactly one line, preserving all subsequent paragraphs.
    const lines = text.split('\n')
    if (lines[0] !== title) lines[0] = title
    text = lines.join('\n')
  }
  return text
}
