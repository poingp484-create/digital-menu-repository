// Exposes a small, explicit API to the pages (window.shoppos). No Node.js access is given to pages.
import { contextBridge, ipcRenderer } from 'electron';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? '';
const kind = arg('shoppos-kind') as 'server' | 'terminal';

function listen<T>(channel: string, cb: (v: T) => void): () => void {
  const h = (_e: unknown, v: T) => cb(v);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
}

const api = {
  appKind: kind,
  version: arg('shoppos-version'),
  bluetooth: {
    onDeviceList: (cb: (d: unknown[]) => void) => listen('bt:devices', cb),
    select: (id: string) => ipcRenderer.send('bt:select', id),
    cancel: () => ipcRenderer.send('bt:cancel'),
    setPreferred: (id: string | null) => ipcRenderer.send('bt:preferred', id),
  },
  serial: {
    onPortList: (cb: (p: unknown[]) => void) => listen('serial:ports', cb),
    select: (id: string) => ipcRenderer.send('serial:select', id),
    cancel: () => ipcRenderer.send('serial:cancel'),
    setPreferred: (name: string | null) => ipcRenderer.send('serial:preferred', name),
    acquire: (name: string) => ipcRenderer.invoke('serial:acquire', name),
  },
  printers: {
    list: () => ipcRenderer.invoke('printers:list'),
    printHtml: (deviceName: string, html: string, widthMm: number, heightMm: number) => ipcRenderer.invoke('printers:printHtml', { deviceName, html, widthMm, heightMm }),
  },
  ...(kind === 'terminal'
    ? {
        terminal: {
          getConfig: () => ipcRenderer.invoke('terminal:getConfig'),
          discover: () => ipcRenderer.invoke('terminal:discover'),
          pair: (serverUrl: string, code: string, name: string) => ipcRenderer.invoke('terminal:pair', { serverUrl, code, name }),
          test: (serverUrl: string) => ipcRenderer.invoke('terminal:test', serverUrl),
          reset: () => ipcRenderer.invoke('terminal:reset'),
          openPos: () => ipcRenderer.send('terminal:openPos'),
        },
      }
    : {
        server: {
          openPos: () => ipcRenderer.send('server:openPos'),
          openDataFolder: () => ipcRenderer.send('server:openDataFolder'),
          info: () => ipcRenderer.invoke('server:info'),
        },
      }),
};

contextBridge.exposeInMainWorld('shoppos', api);
