const { contextBridge, ipcRenderer } = require('electron')

const api = {}
for (const method of [
  'initial',
  'updateScript',
  'dirty',
  'reserve',
  'project',
  'edit',
  'choose',
  'plan',
  'selectProvider',
  'setApiKey',
  'login',
  'refresh',
  'bounds',
  'generate',
  'logout',
  'cancel',
  'retry',
  'history',
  'read',
  'reveal',
  'folder',
]) {
  api[method] = async (...args) => {
    const result = await ipcRenderer.invoke('studio:' + method, ...args)
    if (result.error) throw new Error(result.error)
    return result.value
  }
}
api.listen = (callback) => ipcRenderer.on('studio:update', (_, state) => callback(state))
contextBridge.exposeInMainWorld('studio', api)
