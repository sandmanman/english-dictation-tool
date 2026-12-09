'use strict'

/**
 * 预加载脚本：只向页面暴露一组窄接口，真正的文件系统访问全部留在主进程，
 * 并限制在用户选定的数据文件夹之内。
 */

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('desktopBridge', {
  isDesktop: true,
  appInfo: () => ipcRenderer.invoke('app:info'),
  pickDataFolder: () => ipcRenderer.invoke('storage:pick'),
  getRememberedFolder: () => ipcRenderer.invoke('storage:remembered'),
  rememberFolder: (root) => ipcRenderer.invoke('storage:remember', root),
  fsCall: (payload) => ipcRenderer.invoke('fs:call', payload),
})
