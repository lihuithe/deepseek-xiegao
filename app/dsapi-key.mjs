import { randomUUID } from 'node:crypto'
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

// Kept separate from writing.json. Only the main process can read a saved key.
export function createKeyStore(directory, storage) {
  const file = path.join(directory, 'dsapi.key')
  return {
    async has() {
      return (await stat(file).catch(() => null))?.size > 0
    },
    async read() {
      try {
        const { result } = await storage.decryptStringAsync(await readFile(file))
        if (result) return result
      } catch {
        // Do not forward OS errors, paths or key material to the renderer.
      }
      throw new Error('无法解密 API Key，请检查系统钥匙串或重新配置')
    },
    async set(input) {
      if (input === null) {
        await unlink(file).catch((error) => {
          if (error.code !== 'ENOENT') throw new Error('无法清除本机 API Key')
        })
        return
      }
      if (typeof input !== 'string' || !/^[!-~]+$/.test(input.trim()))
        throw new Error('请填写 DeepSeek 官方 API Key，密钥中不能有空格或换行')
      const temp = file + '.' + randomUUID()
      try {
        if (
          !(await storage.isAsyncEncryptionAvailable()) ||
          (process.platform === 'linux' && storage.getSelectedStorageBackend() === 'basic_text')
        )
          throw new Error()
        const encrypted = await storage.encryptStringAsync(input.trim())
        await writeFile(temp, encrypted, { flag: 'wx', mode: 0o600 })
        await rename(temp, file)
      } catch {
        throw new Error('无法加密保存 API Key，请检查系统钥匙串和本地存储权限')
      } finally {
        await unlink(temp).catch(() => {})
      }
    },
  }
}
