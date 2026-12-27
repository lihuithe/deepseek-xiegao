import { app, BrowserWindow, WebContentsView, ipcMain, shell, dialog, session, safeStorage } from 'electron'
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
  makeWritingRequest,
  dayLabel,
  DEFAULT_PROMPT,
  updateScript,
  createProject,
  findProject,
  matchProjects,
  splitTitles,
} from './library.mjs'
import { deepseek } from './deepseek.mjs'
import { chatgpt } from './chatgpt.mjs'
import { doubao } from './doubao.mjs'
import { gemini } from './gemini.mjs'
import { createDsApi } from './dsapi.mjs'
import { createKeyStore } from './dsapi-key.mjs'
import { formatManuscript } from './manuscript.mjs'

const local = fileURLToPath(new URL('./ui/index.html', import.meta.url))
export const partition = deepseek.partition

function configureRemote(wc, provider) {
  const authHost = {
    [chatgpt.HOME]:
      /^https:\/\/(auth\.openai\.com|auth0\.openai\.com|accounts\.google\.com|appleid\.apple\.com|login\.live\.com|login\.microsoftonline\.com)\//,
    [deepseek.HOME]: /^https:\/\/(appleid\.apple\.com|open\.weixin\.qq\.com|accounts\.google\.com)\//,
    [gemini.HOME]: /^https:\/\/(accounts|gemini|consent|myaccount)\.google\.com\//,
    [doubao.HOME]:
      /^https:\/\/(www\.doubao\.com|passport\.doubao\.com|open\.douyin\.com|open\.feishu\.cn|passport\.feishu\.cn|accounts\.feishu\.cn|open\.weixin\.qq\.com)\//,
  }[provider.HOME]
  wc.setWindowOpenHandler(({ url }) => {
    if (!authHost.test(url)) return { action: 'deny' }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        webPreferences: {
          session: wc.session,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      },
    }
  })
  wc.on('will-navigate', (event, url) => {
    if (!url.startsWith(provider.HOME) && !authHost.test(url)) event.preventDefault()
  })
}

export async function createStudio({
  downloads = app.getPath('downloads'),
  show = true,
  apiFetch,
  keyStore = createKeyStore(app.getPath('userData'), safeStorage),
} = {}) {
  const dsapi = createDsApi(keyStore, apiFetch)
  const providers = { deepseek, chatgpt, doubao, gemini, dsapi }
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
  let provider, remote, view, chat
  function mount(service) {
    if (view) {
      window.contentView.removeChildView(view)
      if (!chat.isDestroyed()) chat.close()
    }
    provider = service
    if (provider === dsapi) {
      remote = view = chat = null
      return
    }
    remote = {
      partition: provider.partition,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    }
    session
      .fromPartition(provider.partition)
      .setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    view = new WebContentsView({ webPreferences: remote })
    chat = view.webContents
    configureRemote(chat, provider)
    // ChatGPT hides the account control in a zero-width (mobile) viewport.
    // Give the page a desktop layout even before the web tab is opened.
    view.setBounds({ x: 0, y: 0, width: 930, height: 700 })
    window.contentView.addChildView(view)
    view.setVisible(false)
  }
  mount(providers[settings.provider])

  let loginWindow,
    task,
    pending,
    closing = false
  let creating = false
  let dirty = false
  let saving = false
  let signingOut = false
  let switching = false
  let loginClicked = false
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
    if (task || creating || signingOut || switching) throw new Error('请先等待当前任务结束')
  }
  function persist(patch) {
    settings = { ...settings, ...patch }
    const snapshot = settings
    writeQueue = writeQueue.catch(() => {}).then(() => saveSettings(config, snapshot, builtIn.skill))
    return writeQueue
  }
  async function overview(input = settings.title) {
    const snapshot = settings
    const { root, skill } = snapshot
    const titles = splitTitles(input)
    const matches = await matchProjects(snapshot, titles)
    return {
      root,
      skill,
      size: await skillSize(skill).catch(() => 0),
      total: titles.length,
      reservedCount: matches.filter(Boolean).length,
      next: matches[0] || (await plan(root, titles[0] || '').catch(() => null)),
    }
  }
  async function reserve(input) {
    idle()
    if (pending) throw new Error('请先保存当前文稿')
    const titles = splitTitles(input)
    if (!titles.length) throw new Error('请输入视频标题')
    creating = true
    try {
      const { root } = settings
      const day = dayLabel()
      const matches = await matchProjects(settings, titles)
      for (const [index, title] of titles.entries()) {
        if (matches[index]) continue
        const { name } = await createProject(root, title, day)
        // Keep earlier reservations if a later mkdir fails.
        await persist({ title: input, projects: [...settings.projects, { root, name, title }] })
      }
      return await overview(input)
    } finally {
      creating = false
    }
  }
  let checking = false
  let loadingSince = Date.now()
  async function check() {
    if (
      !chat ||
      closing ||
      checking ||
      switching ||
      signingOut ||
      (!loginWindow && chat.getURL() === 'about:blank' && auth === 'login')
    )
      return
    checking = true
    try {
      if (loginWindow && !loginWindow.isDestroyed()) {
        const popup = loginWindow
        const state = await provider.status(popup.webContents)
        if (popup.isDestroyed() || popup !== loginWindow) return
        if (state === 'login' && provider !== deepseek && !loginClicked) {
          const result = await provider.runPage(popup.webContents, 'login').catch(() => null)
          loginClicked = result?.state === 'clicked'
        }
        if (state === 'ready') {
          await chat.session.cookies.flushStore()
          if (popup.isDestroyed() || popup !== loginWindow) return
          await chat.session.flushStorageData()
          popup.destroy()
          await refresh()
        }
        return
      }
      const target = chat
      const state = await provider.status(target)
      if (signingOut || closing || switching || target !== chat || loginWindow) return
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
  async function selectProvider(id) {
    idle()
    if (loginWindow || pending) throw new Error('请先完成登录或保存当前文稿')
    if (typeof id !== 'string' || !Object.hasOwn(providers, id)) throw new Error('未知写稿平台')
    if (provider === providers[id]) return
    switching = true
    try {
      await persist({ provider: id })
      mount(providers[id])
      update({ provider: id, auth: 'checking' })
      void refresh()
    } finally {
      switching = false
    }
  }
  async function refresh() {
    const target = chat
    setAuth('checking')
    if (provider === dsapi) {
      const status = await dsapi.status()
      if (provider === dsapi) setAuth(status)
      return
    }
    loadingSince = Date.now()
    try {
      await target.loadURL(provider.HOME)
    } catch {
      if (chat === target && !signingOut) setAuth('offline')
    }
  }
  function login() {
    idle()
    if (!chat) throw new Error(dsapi.LOGIN_REQUIRED)
    if (loginWindow) return loginWindow.focus()
    const popup = new BrowserWindow({
      parent: window,
      modal: true,
      show,
      width: 930,
      height: 700,
      minWidth: 680,
      title: '登录 ' + provider.name,
      webPreferences: remote,
      autoHideMenuBar: true,
    })
    loginWindow = popup
    loginClicked = false
    configureRemote(popup.webContents, provider)
    popup.on('closed', () => {
      loginWindow = null
    })
    popup.loadURL(provider.HOME).catch(() => {
      if (!popup.isDestroyed()) {
        popup.close()
        setAuth('offline')
        update({ error: `无法连接 ${provider.name}，请检查网络后重新登录` })
      }
    })
  }

  async function logout() {
    idle()
    if (!chat) throw new Error('请在「管理 API Key」中清除密钥')
    signingOut = true
    setAuth('checking')
    try {
      loginWindow?.destroy()
      view.setVisible(false)
      const isolated = chat.session
      for (const child of BrowserWindow.getAllWindows()) {
        if (child !== window && child.webContents.session === isolated) child.destroy()
      }
      if (chat.getURL().startsWith(provider.HOME)) {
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
    if (project) {
      const projects = settings.projects.filter((p) => p.root !== settings.root || p.name !== project.name)
      await persist({ projects }).catch(() => {})
    }
    const result = { ...target, content: pending.content.trim() + '\n' }
    pending = null
    return result
  }

  async function start(retry) {
    idle()
    if (retry && !pending) throw new Error('暂无待保存的文稿')
    if (!retry && pending) throw new Error('请先保存上次生成的文稿')
    const current = new AbortController()
    const snapshot = settings
    const { root } = snapshot
    const { status, generate, LOGIN_REQUIRED } = provider
    if (!retry && loginWindow) throw new Error(LOGIN_REQUIRED)
    const titles = splitTitles(snapshot.title)
    if (!titles.length) throw new Error('请输入视频标题')
    let completed = 0
    let result
    task = current
    try {
      if (retry) {
        result = await save()
        // A disk retry never sends another request without the user's action.
        if (titles.length > 1) {
          const title = titles.slice(1).join('\n')
          await persist({ title })
          update({ remaining: title })
        }
        return { ...result, remaining: titles.length - 1 }
      }
      for (const [index, title] of titles.entries()) {
        current.signal.throwIfAborted()
        if (auth !== 'ready' || (await status(chat)) !== 'ready') throw new Error(LOGIN_REQUIRED)
        const request = await makeWritingRequest(snapshot, title)
        const day = dayLabel()
        const project = await findProject(settings, title)
        await checkRoot(root).catch(() => {
          throw new Error('工作目录不可写，请重新选择')
        })
        update({
          stage: { index: index + 1, total: titles.length, title },
          next: project || (await plan(root, title, day)),
          progress: '正在准备',
        })
        const markdown = await generate(
          chat,
          request,
          current.signal,
          (progress) => update({ progress }),
          (apiText, apiUsage) => update({ apiText, apiUsage }),
        )
        current.signal.throwIfAborted()
        const content = formatManuscript(markdown, title, snapshot)
        pending = { day, title, content, root, project: project?.name }
        result = await save()
        completed++
        if (completed < titles.length) update({ saved: result })
      }
      return { ...result, completed }
    } catch (error) {
      // Retain the failed/cancelled title and all later titles, never resend saved ones.
      if (completed > 0) {
        const remaining = titles.slice(completed).join('\n')
        update({ remaining })
        await persist({ title: remaining }).catch(() => {})
      }
      const prefix = titles.length > 1 ? `已保存 ${completed}/${titles.length} 篇。` : ''
      if (current.signal.aborted) throw new Error(prefix + '已取消，后续标题不会发送')
      if (error.message === LOGIN_REQUIRED) setAuth('login')
      if (pending) {
        update({ pending })
        throw new Error(prefix + '当前文稿尚未保存，请检查或更换工作目录后重试。' + error.message)
      }
      throw new Error(prefix + error.message)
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
    edit: async ({
      title,
      template,
      stripMarkdown,
      exactTitle,
      inlineSkill = settings.inlineSkill,
      effort = settings.effort,
    }) => {
      idle()
      if (pending) throw new Error('请先保存当前文稿')
      if (
        typeof title !== 'string' ||
        typeof template !== 'string' ||
        typeof stripMarkdown !== 'boolean' ||
        typeof exactTitle !== 'boolean' ||
        typeof inlineSkill !== 'boolean' ||
        !['medium', 'low'].includes(effort)
      )
        throw new Error('输入无效')
      await persist({ title, template, stripMarkdown, exactTitle, inlineSkill, effort })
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
    selectProvider,
    setApiKey: async (input) => {
      idle()
      if (provider !== dsapi) throw new Error('请先切换到 DSAPI')
      signingOut = true
      try {
        await keyStore.set(input)
        setAuth(await dsapi.status())
      } finally {
        signingOut = false
      }
    },
    login,
    logout,
    refresh: () => {
      idle()
      return refresh()
    },
    bounds: (rect) => {
      if (!view) return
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
      if (chat) await provider.runPage(chat, 'stop').catch(() => {})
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
    if (chat && !chat.isDestroyed()) chat.close()
  })
  await window.loadFile(local)
  if (show) window.show()
  void refresh()
  return {
    window,
    get chat() {
      return chat
    },
    get view() {
      return view
    },
  }
}
