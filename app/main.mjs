import { app, dialog, Menu } from 'electron'
import { createStudio } from './studio.mjs'

function setupMenu() {
  const template = [
    {
      label: '小黑写稿',
      submenu: [
        { role: 'about', label: '关于小黑写稿' },
        { type: 'separator' },
        { role: 'hide', label: '隐藏小黑写稿' },
        { role: 'hideOthers', label: '隐藏其他应用' },
        { role: 'unhide', label: '显示全部' },
        { type: 'separator' },
        { role: 'quit', label: '退出小黑写稿' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'togglefullscreen', label: '切换全屏' },
        { role: 'close', label: '关闭窗口' },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app
    .whenReady()
    .then(async () => {
      setupMenu()
      const { window } = await createStudio()
      const show = () => {
        if (window.isDestroyed()) return
        if (window.isMinimized()) window.restore()
        window.show()
        window.focus()
      }
      app.on('second-instance', show)
      app.on('activate', show)
    })
    .catch((error) => {
      dialog.showErrorBox('无法启动小黑写稿', error.message)
      app.quit()
    })
  app.on('window-all-closed', () => app.quit())
}
