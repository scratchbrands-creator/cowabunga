const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("frame", {
  go: (url) => ipcRenderer.send("go", url),
  home: () => ipcRenderer.send("home"),
  swap: () => ipcRenderer.send("swap"),
  popup: (id) => ipcRenderer.send("popup", id),
  window: (action) => ipcRenderer.send("window", action),
  drag: (phase) => ipcRenderer.send("drag", phase),
  tab: (action, id) => ipcRenderer.send("tab", action, id),
  rail: (open) => ipcRenderer.send("rail", !!open),
  place: (id) => ipcRenderer.send("place", id),
  copy: (text) => ipcRenderer.send("copy", text),
  bookmark: (action, payload) => ipcRenderer.send("bookmark", action, payload || null),
  bookmarks: () => ipcRenderer.invoke("bookmarks-list"),
  extensionLoad: () => ipcRenderer.send("extension-load"),
  ask: () => ipcRenderer.send("ask-toggle"),
  askSend: (body) => ipcRenderer.invoke("ask-send", body),
  onAsk: (fn) => ipcRenderer.on("ask-context", (_event, ctx) => fn(ctx)),
  onState: (fn) => ipcRenderer.on("state", (_event, state) => fn(state)),
  onBookmarks: (fn) => ipcRenderer.on("bookmarks-refresh", () => fn()),
});
