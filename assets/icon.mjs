import { app, BrowserWindow, nativeImage } from 'electron'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

app
  .whenReady()
  .then(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xiegao-icon-'))
    const window = new BrowserWindow({ show: false })
    const svg = await readFile('app/ui/mark.svg', 'base64')
    await window.loadURL('about:blank')
    const data = await window.webContents.executeJavaScript(`(async () => {
    const img = new Image()
    img.src = 'data:image/svg+xml;base64,${svg}'
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1024
    const ctx = canvas.getContext('2d')
    ctx.shadowColor = '#0e1b5440'
    ctx.shadowBlur = 22
    ctx.shadowOffsetY = 15
    ctx.drawImage(img, 92, 92, 840, 840)
    return canvas.toDataURL()
  })()`)
    const image = nativeImage.createFromDataURL(data)
    const set = join(dir, 'icon.iconset')
    await import('node:fs/promises').then((fs) => fs.mkdir(set))
    for (const width of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const name = `icon_${width}x${width}${scale === 2 ? '@2x' : ''}.png`
        await writeFile(join(set, name), image.resize({ width: width * scale, quality: 'best' }).toPNG())
      }
    }
    execFileSync('iconutil', ['-c', 'icns', set, '-o', 'assets/icon.icns'])
    await rm(dir, { recursive: true })
    app.quit()
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
