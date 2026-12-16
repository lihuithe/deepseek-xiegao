import { app, BrowserWindow, WebContentsView, ipcMain, shell, dialog, session } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  defaults,
  loadSettings,
  saveSettings,
  plan,
  checkRoot,
  skillSize,
  history,
  openScript,
  saveScript,
  makePrompt,
  dayLabel,
  DEFAULT_PROMPT,
  updateScript,
  createProject,
  findProject,
} from './library.mjs'
import { status, runPage, generate, HOME, LOGIN_REQUIRED } from './deepseek.mjs'

const local = fileURLToPath(new URL('./ui/index.html', import.meta.url))
export const partition = 'persist:deepseek-writing'

function configureRemote(wc) {
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(appleid\.apple\.com|open\.weixin\.qq\.com|accounts\.google\.com)\//.test(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
        },
      }
    }
    return { action: 'deny' }
  })
  wc.on('will-navigate', (event, url) => {
    if (
      !url.startsWith(HOME) &&
      !/^https:\/\/(appleid\.apple\.com|open\.weixin\.qq\.com|accounts\.google\.com)\//.test(url)
    )
      event.preventDefault()
  })
}

export async function createStudio({ downloads = app.getPath('downloads'), show = true } = {}) {
  const config = path.join(app.getPath('userData'), 'writing.json')
  // Chromium's file input needs a real file, not a path inside app.asar.
  const builtIn = defaults(downloads, app.isPackaged ? process.resourcesPath : undefined)
  let settings = await loadSettings(config, builtIn)
  const window = new BrowserWindow({
    width: 1250,
    height: 840,
    minWidth: 1000,
    minHeight: 700,
    show: false,
    title: '小黑写稿',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 20, y: 24 },
    backgroundColor: '#f6f8fb',
    autoHideMenuBar: true,
    webPreferences: {
      preload: fileURLToPath(new URL('preload.cjs', import.meta.url)),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const remote = {
    partition,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    backgroundThrottling: false,
  }
  session
    .fromPartition(partition)
    .setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  const view = new WebContentsView({ webPreferences: remote })
  const chat = view.webContents
  configureRemote(chat)
  window.contentView.addChildView(view)
  view.setVisible(false)

  let loginWindow,
    task,
    pending,
    closing = false
  let creating = false
  let dirty = false
  let saving = false
  let signingOut = false
  let auth = 'checking'
  let writeQueue = Promise.resolve()
  function update(patch) {
    if (!window.isDestroyed()) window.webContents.send('studio:update', patch)
  }
  function setAuth(value) {
    if (auth !== value) {
      auth = value
      update({ auth })
    }
  }
  function idle() {
    if (task || creating || signingOut) throw new Error('请先等待当前任务结束')
  }
  function persist(patch) {
    settings = { ...settings, ...patch }
    const snapshot = settings
    writeQueue = writeQueue.catch(() => {}).then(() => saveSettings(config, snapshot, builtIn.skill))
    return writeQueue
  }
  async function overview(title = settings.title) {
    const snapshot = settings
    const { root, skill } = snapshot
    return {
      root,
      skill,
      size: await skillSize(skill).catch(() => 0),
      next: (await findProject(snapshot, title)) || (await plan(root, title).catch(() => null)),
    }
  }
  function otherProjects(title) {
    return settings.projects.filter((p) => p.root !== settings.root || p.title !== title.trim())
  }
  async function reserve(title) {
    idle()
    if (pending) throw new Error('请先保存当前文稿')
    creating = true
    try {
      if (!(await findProject(settings, title))) {
        const { root } = settings
        const { name } = await createProject(root, title)
        const projects = [...otherProjects(title), { root, name, title: title.trim() }]
        await persist({ title, projects })
      }
      return await overview(title)
    } finally {
      creating = false
    }
  }
  let checking = false
  let loadingSince = Date.now()
  async function check() {
    if (
      closing ||
      checking ||
      signingOut ||
      (!loginWindow && chat.getURL() === 'about:blank' && auth === 'login')
    )
      return
    checking = true
    try {
      if (loginWindow && !loginWindow.isDestroyed()) {
        const popup = loginWindow
        if ((await status(popup.webContents)) === 'ready' && !popup.isDestroyed()) {
          await chat.session.flushStorageData()
          popup.destroy()
          await refresh()
        }
        return
      }
      const state = await status(chat)
      if (signingOut || closing) return
      if (state === 'ready' || state === 'login') {
        loadingSince = Date.now()
        setAuth(state)
      } else if (Date.now() - loadingSince > 30_000 && !task) {
        setAuth('offline')
      }
    } finally {
      checking = false
    }
  }
  async function refresh() {
    setAuth('checking')
    loadingSince = Date.now()
    try {
      await chat.loadURL(HOME)
    } catch {
      setAuth('offline')
    }
  }
  function login() {
    idle()
    if (loginWindow) return loginWindow.focus()
    const popup = new BrowserWindow({
      parent: window,
      modal: true,
      show,
      width: 930,
      height: 700,
      minWidth: 680,
      title: '登录 DeepSeek',
      webPreferences: remote,
      autoHideMenuBar: true,
    })
    loginWindow = popup
    configureRemote(popup.webContents)
    popup.on('closed', () => {
      loginWindow = null
    })
    popup.loadURL(HOME).catch(() => {
      if (!popup.isDestroyed()) {
        popup.close()
        setAuth('offline')
        update({ error: '无法连接 DeepSeek，请检查网络后重新登录' })
      }
    })
  }

  async function logout() {
    idle()
    signingOut = true
    setAuth('checking')
    try {
      loginWindow?.destroy()
      view.setVisible(false)
      const isolated = chat.session
      for (const child of BrowserWindow.getAllWindows()) {
        if (child !== window && child.webContents.session === isolated) child.destroy()
      }
      if (chat.getURL().startsWith(HOME)) {
        await chat.executeJavaScriptInIsolatedWorld(101, [{ code: 'sessionStorage.clear()' }]).catch(() => {})
      }
      await chat.loadURL('about:blank')
      chat.navigationHistory.clear()
      await isolated.closeAllConnections()
      await isolated.clearAuthCache()
      await isolated.clearData()
      await isolated.cookies.flushStore()
      setAuth('login')
      return true
    } catch (error) {
      setAuth('offline')
      throw new Error('清除登录状态失败，请重试。' + error.message)
    } finally {
      signingOut = false
    }
  }

  async function save() {
    update({ progress: '正在保存文稿' })
    const project = await findProject(settings, pending.title)
    if (pending.project && pending.root === settings.root && project?.name !== pending.project) {
      pending.project = null
      throw new Error('预建的文件夹已移动或已有文稿，重试将使用新目录。')
    }
    const target = await saveScript(settings.root, pending, project)
    if (project) await persist({ projects: otherProjects(pending.title) }).catch(() => {})
    const result = { ...target, content: pending.content.trim() + '\n' }
    pending = null
    return result
  }

  async function start(retry) {
    idle()
    if (retry && !pending) throw new Error('暂无待保存的文稿')
    if (!retry && pending) throw new Error('请先保存上次生成的文稿')
    const current = new AbortController()
    task = current
    try {
      if (retry) return await save()
      if (auth !== 'ready' || (await status(chat)) !== 'ready') throw new Error(LOGIN_REQUIRED)
      const { skill, root, title, template } = settings
      const prompt = makePrompt(template, title)
      const day = dayLabel()
      const project = await findProject(settings, title)
      await skillSize(skill).catch(() => {
        throw new Error('无法读取 Skill 文件，请重新选择')
      })
      await checkRoot(root).catch(() => {
        throw new Error('工作目录不可写，请重新选择')
      })
      const content = await generate(chat, { prompt, skill }, current.signal, (progress) =>
        update({ progress }),
      )
      current.signal.throwIfAborted()
      pending = { day, title, content, root, project: project?.name }
      return await save()
    } catch (error) {
      if (current.signal.aborted) throw new Error('任务已取消，未保存文稿')
      if (error.message === LOGIN_REQUIRED) setAuth('login')
      if (pending) {
        update({ pending })
        throw new Error('文稿尚未保存，请检查或更换工作目录后重试。' + error.message)
      }
      throw error
    } finally {
      task = null
    }
  }

  const handlers = {
    initial: async () => ({
      ...settings,
      ...(await overview()),
      auth,
      defaultPrompt: DEFAULT_PROMPT,
      pending,
    }),
    edit: async ({ title, template }) => {
      idle()
      if (typeof title !== 'string' || typeof template !== 'string') throw new Error('输入无效')
      await persist({ title, template })
    },
    plan: (title) => overview(title),
    reserve,
    dirty: (value) => {
      dirty = !!value
    },
    updateScript: async (change) => {
      idle()
      if (saving) throw new Error('正在保存，请稍候')
      saving = true
      try {
        const doc = await updateScript(settings.root, change)
        dirty = false
        return doc
      } finally {
        saving = false
      }
    },
    project: async (title) => {
      const project = await findProject(settings, title)
      if (!project) throw new Error('项目文件夹已变更，请重新检查')
      const error = await shell.openPath(path.dirname(project.file))
      if (error) throw new Error(error)
    },
    choose: async (key) => {
      idle()
      if (!['skill', 'root'].includes(key)) throw new Error('类型无效')
      const result = await dialog.showOpenDialog(
        window,
        key === 'skill'
          ? {
              title: '选择 Skill 文件',
              defaultPath: settings.skill,
              properties: ['openFile'],
              filters: [{ name: 'Markdown', extensions: ['md'] }],
            }
          : {
              title: '选择工作目录',
              defaultPath: settings.root,
              properties: ['openDirectory', 'createDirectory'],
            },
      )
      if (!result.canceled) {
        const file = result.filePaths[0]
        if (key === 'skill') await skillSize(file)
        else await checkRoot(file)
        await persist({ [key]: file })
      }
      return overview()
    },
    login,
    logout,
    refresh: () => {
      idle()
      return refresh()
    },
    bounds: (rect) => {
      if (rect) {
        const { x, y, width, height } = rect
        if (![x, y, width, height].every((v) => Number.isInteger(v) && v >= 0)) return
        view.setBounds({ x, y, width, height })
      }
      view.setVisible(Boolean(rect))
    },
    generate: () => start(false),
    retry: () => start(true),
    cancel: async () => {
      if (!task || pending) return
      task.abort()
      await runPage(chat, 'stop').catch(() => {})
    },
    history: () => history(settings.root),
    read: (name) => openScript(settings.root, name),
    reveal: async (name) => shell.showItemInFolder((await openScript(settings.root, name)).file),
    folder: async () => {
      await checkRoot(settings.root)
      const error = await shell.openPath(settings.root)
      if (error) throw new Error(error)
    },
  }

  for (const [method, handler] of Object.entries(handlers)) {
    ipcMain.handle('studio:' + method, async (event, ...args) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
        return { error: '来源无效' }
      try {
        return { value: await handler(...args) }
      } catch (error) {
        return { error: error.message }
      }
    })
  }
  const timer = setInterval(() => void check(), 1200)
  window.on('close', (event) => {
    if (closing) return
    event.preventDefault()
    if (saving) return
    if (
      dirty &&
      dialog.showMessageBoxSync(window, {
        type: 'warning',
        buttons: ['返回编辑', '放弃修改并退出'],
        defaultId: 0,
        cancelId: 0,
        message: '口播文稿有未保存的修改，退出将丢失这些修改。',
      }) !== 1
    )
      return
    if (
      (task || pending) &&
      dialog.showMessageBoxSync(window, {
        type: 'warning',
        buttons: ['继续写稿', '退出'],
        defaultId: 0,
        cancelId: 0,
        message: '文稿尚未保存，确定退出吗？',
      }) !== 1
    )
      return
    closing = true
    task?.abort()
    writeQueue.finally(() => window.destroy()).catch(() => {})
  })
  window.on('closed', () => {
    clearInterval(timer)
    for (const key of Object.keys(handlers)) ipcMain.removeHandler('studio:' + key)
    if (!chat.isDestroyed()) chat.close()
  })
  await window.loadFile(local)
  if (show) window.show()
  void refresh()
  return { window, chat, view }
}
