const { contextBridge, ipcRenderer } = require('electron');
async function ask(action, arg) {
  const result = await ipcRenderer.invoke('pkb:desktop', action, arg);
  if (!result.ok) throw Error(result.error || '操作没有完成');
  return result.value;
}
if (process.isMainFrame)
  contextBridge.exposeInMainWorld('pkbDesktop', {
    info: () => ask('info'),
    open: (type, id) => ask('open', { type, id }),
    chooser: () => ask('chooser'),
    pickRoots: () => ask('roots'),
    pickCli: () => ask('cli'),
    gitlab: (params) => ask('gitlab', params),
    folder: () => ask('folder'),
    transfer: () => ask('transfer'),
    savePdf: (id) => ask('save', id),
    link: (url) => ask('link', url),
    onMenu: (fn) => {
      if (typeof fn === 'function') ipcRenderer.on('pkb:menu', (_event, command) => fn(command));
    },
  });
