/* 只暴露必要的几个能力给页面，页面拿不到 Node */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aimate', {
  /** 弹系统「选择文件夹」对话框，返回选中的绝对路径；取消返回 '' */
  pickFolder: (current) => ipcRenderer.invoke('aimate:pick-folder', current),
  /** 用系统默认程序打开某个文件夹 */
  openFolder: (dir) => ipcRenderer.invoke('aimate:open-folder', dir),
  /** 把 B站 登录 cookie 写进 Electron 的 session，内嵌播放器才算登录 */
  setBiliCookies: (cookies) => ipcRenderer.invoke('aimate:set-bili-cookies', cookies),
  clearBiliCookies: () => ipcRenderer.invoke('aimate:clear-bili-cookies'),
  isDesktop: true,
});
