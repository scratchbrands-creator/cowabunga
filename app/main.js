const { app, BrowserWindow, WebContentsView, Menu, ipcMain, session, clipboard, screen, webContents, dialog } = require("electron");
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const linkman = require("./linkman.js");
const bookmarks = require("./bookmarks.js");
const houseConfig = require("./config.js");

const FRAME = 12;
const CHROME_H = 118;
const RAIL_NARROW = 76;
const RAIL_WIDE = 76;
const ASK_W = 360;
const COLORS = { normal: "#f3f1eb", private: "#c5cad3" };
const START = path.join(__dirname, "start.html");
const house = houseConfig.readConfig(__dirname);
const HOME = house.home;
const PIACTL = "C:\\Program Files\\Private Internet Access\\piactl.exe";
const PLACES = [
  { id: "direct", name: "This network" },
  { id: "ca-toronto", name: "Canada" },
  { id: "us-new-york", name: "USA" },
  { id: "de-frankfurt", name: "Europe" },
  { id: "jp-tokyo", name: "Asia" },
  { id: "au-sydney", name: "Australia" },
];

let win;
let chrome;
let rail;
let ask;
let page;
let railOpen = false;
let askOpen = false;
let askSeen = "";
let tabSeq = 1;
const tabs = [];
let mode = "normal";
let swapping = false;
let lastError = "";
let lastRelax = "";
let placeId = "direct";
let placeNote = "";
let extensionButtons = [];
let extensionNote = "";
let catalog = null;
let dragOffset = null;
let pendingUrl = null;
let quitting = false;
const extensionPopups = new Map();
const externalLog = [];
const popupHosts = new Map();
const SKIP_EXTENSION = /bypass paywall|captcha auto solver/i;
const UBLOCK_ORIGIN = "jcokkipkhhgiakinbnnplhkdbjbgcgpe";
const probing = process.env.COWABUNGA_PROBE === "1";
const probeLogs = [];
if (probing) {
  app.on("browser-window-created", (_event, created) => {
    created.setSkipTaskbar(true);
    created.hide();
    created.on("ready-to-show", () => { if (!created.isDestroyed()) created.hide(); });
  });
  app.on("web-contents-created", (_event, contents) => {
    contents.on("console-message", (_e, level, message, line) => {
      if (probeLogs.length > 60) return;
      let url = "";
      try { url = contents.getURL(); } catch (err) { url = ""; }
      if (!url.includes(UBLOCK_ORIGIN) && !/error|ublock|cow-/i.test(String(message))) return;
      probeLogs.push([level, line, url.slice(0, 90), String(message).slice(0, 240)].join(" | "));
    });
  });
}
if (probing) {
  app.setPath("userData", path.join(process.env.TEMP || "C:\\Temp", "cowabunga-probe"));
}

app.commandLine.appendSwitch("disable-features", "ExtensionManifestV2Unsupported,ExtensionManifestV2Disabled");

function fromChrome(event) {
  return chrome && event.sender === chrome.webContents;
}

function fromUi(event) {
  return fromChrome(event) || (rail && event.sender === rail.webContents) || (catalog && !catalog.isDestroyed() && event.sender === catalog.webContents);
}

function internalHostname(hostname) {
  const host = String(hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost") return true;
  if (host.includes(":")) {
    return host === "::1" || host === "0:0:0:0:0:0:0:1" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd");
  }
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const numbers = parts.map((item) => Number(item));
  if (numbers.some((item) => !Number.isInteger(item) || item < 0 || item > 255)) return false;
  if (numbers[0] === 10 || numbers[0] === 127) return true;
  if (numbers[0] === 192 && numbers[1] === 168) return true;
  if (numbers[0] === 172 && numbers[1] >= 16 && numbers[1] <= 31) return true;
  if (numbers[0] === 169 && numbers[1] === 254) return true;
  return false;
}

function relaxInternal(url) {
  let host = "";
  try { host = new URL(url).hostname; } catch (err) { return; }
  if (!internalHostname(host)) return;
  const run = (attempt) => {
    const background = ublockBackground();
    if (!background) {
      if (attempt < 8) setTimeout(() => run(attempt + 1), 400);
      return;
    }
    const target = JSON.stringify(url);
    background.executeJavaScript(
      `(() => { const ub = self.µBlock; if (!ub || typeof ub.toggleTrustedStatus !== "function") return "missing"; if (typeof ub.isTrustedSite === "function" && ub.isTrustedSite(${target})) return "already"; return "off " + ub.toggleTrustedStatus(${target}, "", true); })()`
    ).then((result) => {
      lastRelax = String(result);
      if ((result === "missing" || result === "off 0") && attempt < 8) setTimeout(() => run(attempt + 1), 400);
    }).catch((err) => { lastRelax = String(err); });
  };
  run(0);
}

function railWidth() {
  return railOpen ? RAIL_WIDE : RAIL_NARROW;
}

function contentBounds() {
  const [width, height] = win.getContentSize();
  const side = railWidth();
  const askW = askOpen ? ASK_W : 0;
  return {
    x: side,
    y: CHROME_H,
    width: Math.max(0, width - side - askW - FRAME),
    height: Math.max(0, height - CHROME_H - FRAME),
  };
}

function raiseRail() {
  if (!rail || !win) return;
  try {
    win.contentView.removeChildView(rail);
    win.contentView.addChildView(rail);
  } catch (err) {}
}

function layout() {
  const [width, height] = win.getContentSize();
  const content = contentBounds();
  if (chrome) chrome.setBounds({ x: 0, y: 0, width, height: CHROME_H });
  for (const tab of tabs) {
    if (!tab.view || tab.view.webContents.isDestroyed()) continue;
    if (tab.view === page) tab.view.setBounds(content);
    else tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  }
  if (rail) {
    rail.setBounds({
      x: 0,
      y: CHROME_H,
      width: railWidth(),
      height: Math.max(0, height - CHROME_H),
    });
    raiseRail();
  }
  if (ask) {
    const content = contentBounds();
    ask.setBounds(askOpen ? {
      x: content.x + content.width,
      y: CHROME_H,
      width: ASK_W,
      height: content.height,
    } : { x: 0, y: 0, width: 0, height: 0 });
    if (askOpen) {
      try {
        win.contentView.removeChildView(ask);
        win.contentView.addChildView(ask);
      } catch (err) {}
    }
    raiseRail();
  }
}

function state() {
  let url = "";
  try { url = page.webContents.getURL(); } catch (err) { url = ""; }
  if (url.startsWith("file:")) url = "";
  const tabList = tabs.map((tab) => ({
    id: tab.id,
    title: tab.title || "New tab",
    active: tab.view === page,
  }));
  return {
    mode, swapping, url, error: lastError, extensions: extensionButtons, tabs: tabList,
    places: PLACES, place: placeId, placeNote,
    bookmarks: bookmarks.read(), extensionNote, ask: askOpen,
  };
}

function piactl(args) {
  return new Promise((resolve) => {
    const child = spawn(PIACTL, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { out += chunk; });
    child.on("error", (err) => resolve({ code: -1, out: String(err) }));
    child.on("close", (code) => resolve({ code, out: out.trim() }));
  });
}

async function readPlace() {
  const connection = await piactl(["get", "connectionstate"]);
  const region = await piactl(["get", "region"]);
  if (connection.code !== 0) return;
  placeId = /^disconnected/i.test(connection.out) ? "direct" : (region.out || "direct").trim();
  publish();
}

async function applyPlace(id) {
  const clean = String(id || "").trim();
  if (!PLACES.some((item) => item.id === clean)) return;
  placeId = clean;
  placeNote = "";
  publish();
  if (probing) return;
  if (clean === "direct") {
    const result = await piactl(["disconnect"]);
    if (result.code !== 0) placeNote = result.out || "Could not return to this network.";
    publish();
    return;
  }
  const set = await piactl(["set", "region", clean]);
  if (set.code !== 0) {
    placeNote = set.out || "Could not choose that place.";
    publish();
    return;
  }
  const connect = await piactl(["connect"]);
  if (connect.code !== 0) placeNote = connect.out || "Could not connect that place.";
  publish();
}

function injectMarks(view) {
  if (!view || view.webContents.isDestroyed() || !linkman.enabled(__dirname)) return;
  let url = "";
  try { url = view.webContents.getURL(); } catch (err) { return; }
  if (!url.startsWith("file:") || !url.toLowerCase().endsWith("/start.html")) return;
  const marks = linkman.load(__dirname);
  view.webContents.executeJavaScript("window.showMarks && window.showMarks(" + JSON.stringify(marks) + ")", true).catch(() => {});
}

function publish() {
  const snapshot = state();
  if (chrome && !chrome.webContents.isDestroyed()) chrome.webContents.send("state", snapshot);
  if (rail && !rail.webContents.isDestroyed()) rail.webContents.send("state", snapshot);
}

function normalize(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return null;
  return "https://" + text;
}

function warming() {
  return (process.argv || []).some((arg) => String(arg).replace(/^"+|"+$/g, "") === "--warm");
}

function urlFromArgv(argv) {
  for (const arg of argv || []) {
    const text = String(arg).trim().replace(/^"+|"+$/g, "");
    if (/^https?:\/\//i.test(text)) return text;
    const marked = text.match(/^privateframe:(.*)$/i);
    if (!marked) continue;
    try {
      const decoded = decodeURIComponent(marked[1]);
      if (/^https?:\/\//i.test(decoded)) return decoded;
    } catch (err) {}
  }
  return null;
}

const SHOW_FLAG = path.join(process.env.LOCALAPPDATA || "", "cowabunga-show.flag");
const OPEN_URL = path.join(process.env.LOCALAPPDATA || "", "cowabunga-open.url");
let seenFlag = "";

function noteReveal(text) {
  try {
    fs.appendFileSync(
      path.join(process.env.LOCALAPPDATA || "", "cowabunga-reveal.log"),
      new Date().toISOString() + " " + text + "\n"
    );
  } catch (err) {}
}

function reveal() {
  if (!win || win.isDestroyed()) {
    noteReveal("no-window");
    return;
  }
  win.setSkipTaskbar(false);
  if (win.isMinimized()) win.restore();
  win.setAlwaysOnTop(true, "screen-saver");
  win.show();
  win.moveTop();
  win.focus();
  win.setAlwaysOnTop(false);
  noteReveal("visible=" + win.isVisible());
}

function openFromFlag() {
  let stamp = "";
  try { stamp = fs.readFileSync(SHOW_FLAG, "utf8"); } catch (err) { return; }
  if (!stamp || stamp === seenFlag) return;
  seenFlag = stamp;
  let url = "";
  try { url = fs.readFileSync(OPEN_URL, "utf8").trim(); } catch (err) { url = ""; }
  pendingUrl = /^https?:\/\//i.test(url) ? url : null;
  noteReveal(pendingUrl ? "flag page" : "flag app");
  showAndOpen();
}

function watchOpen() {
  try {
    if (!fs.existsSync(SHOW_FLAG)) fs.writeFileSync(SHOW_FLAG, "");
  } catch (err) {}
  fs.watchFile(SHOW_FLAG, { persistent: true, interval: 200 }, openFromFlag);
  noteReveal("watcher");
}

function showAndOpen() {
  if (!tabs.length) {
    const url = pendingUrl;
    pendingUrl = null;
    addTab(url || HOME);
  }
  reveal();
  const url = pendingUrl;
  if (!url || !page) return;
  pendingUrl = null;
  let current = "";
  try { current = page.webContents.getURL(); } catch (err) { current = ""; }
  if (current === url) return;
  lastError = "";
  page.webContents.loadURL(url).catch(() => {
    lastError = "That address did not open.";
    publish();
  });
}

function extensionsRoot() {
  if (process.env.MYXTENSIONS) return process.env.MYXTENSIONS;
  return "";
}

function browserProfiles() {
  if (process.platform !== "win32") return { brave: "", chrome: "" };
  const local = process.env.LOCALAPPDATA || "C:\\Users\\Admin\\AppData\\Local";
  return {
    brave: path.join(local, "BraveSoftware", "Brave-Browser", "User Data", "Default", "Extensions"),
    chrome: path.join(local, "Google", "Chrome", "User Data", "Default", "Extensions"),
  };
}

function latestExtensionDir(idDir) {
  let entries = [];
  try { entries = fs.readdirSync(idDir, { withFileTypes: true }); } catch (err) { return ""; }
  const versions = entries
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(idDir, entry.name, "manifest.json")))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return versions.length ? path.join(idDir, versions[versions.length - 1]) : "";
}

function extensionList() {
  const file = path.join(__dirname, "extensions.json");
  const fallback = { brave: [UBLOCK_ORIGIN], chrome: [], paths: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      brave: Array.isArray(parsed.brave) ? parsed.brave : fallback.brave,
      chrome: Array.isArray(parsed.chrome) ? parsed.chrome : [],
      paths: Array.isArray(parsed.paths) ? parsed.paths : [],
    };
  } catch (err) {
    return fallback;
  }
}

function listedExtensionDirs() {
  const list = extensionList();
  const profiles = browserProfiles();
  const dirs = [];
  for (const id of list.brave) {
    const dir = latestExtensionDir(path.join(profiles.brave, String(id)));
    if (dir) dirs.push(dir);
  }
  for (const id of list.chrome) {
    const dir = latestExtensionDir(path.join(profiles.chrome, String(id)));
    if (dir) dirs.push(dir);
  }
  for (const item of list.paths) {
    const folder = path.isAbsolute(String(item || "")) ? item : path.resolve(__dirname, String(item || ""));
    if (folder && fs.existsSync(path.join(folder, "manifest.json"))) dirs.push(folder);
  }
  return dirs;
}

function extensionName(dir, manifest) {
  const raw = manifest.name || path.basename(dir);
  const message = /^__MSG_(.+)__$/.exec(raw);
  if (!message) return raw;
  const locale = manifest.default_locale || "en";
  try {
    const messages = JSON.parse(fs.readFileSync(path.join(dir, "_locales", locale, "messages.json"), "utf8"));
    const entry = messages[message[1]];
    if (entry && entry.message) return entry.message;
  } catch (err) {}
  return raw;
}

function extensionDirs(root) {
  const found = [];
  const walk = (dir, depth) => {
    if (!dir || depth > 3) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { return; }
    if (SKIP_EXTENSION.test(dir)) return;
    const base = path.basename(dir);
    if (/^(OLD|custom|mv2|node_modules|icons|open-in-frame)$/i.test(base)) return;
    if (fs.existsSync(path.join(dir, "manifest.json"))) {
      found.push(dir);
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name), depth + 1);
    }
  };
  if (root && fs.existsSync(root)) walk(root, 0);
  return found;
}

function iconData(dir, manifest) {
  const action = manifest.action || manifest.browser_action || {};
  let icon = action.default_icon || manifest.icons || "";
  if (icon && typeof icon === "object") {
    const sizes = Object.keys(icon).sort((a, b) => Number(a) - Number(b));
    icon = icon[sizes[sizes.length - 1]] || "";
  }
  if (!icon || typeof icon !== "string") return "";
  try {
    const file = path.join(dir, icon);
    const ext = path.extname(file).toLowerCase();
    const mime = ext === ".svg" ? "image/svg+xml" : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "image/png";
    return "data:" + mime + ";base64," + fs.readFileSync(file).toString("base64");
  } catch (err) {
    return "";
  }
}

function popupPath(manifest) {
  const action = manifest.action || manifest.browser_action || {};
  if (action.default_popup) return action.default_popup;
  if (manifest.options_ui && manifest.options_ui.page) return manifest.options_ui.page;
  if (typeof manifest.options_page === "string") return manifest.options_page;
  return "";
}

function rememberExtension(ext, dir, manifest) {
  const popup = popupPath(manifest);
  const key = ext.id === UBLOCK_ORIGIN ? "ublock" : path.basename(dir);
  if (popup) extensionPopups.set(ext.id, popup);
  const button = { id: ext.id, name: extensionName(dir, manifest), key, icon: iconData(dir, manifest) };
  const index = extensionButtons.findIndex((item) => item.id === ext.id);
  if (index >= 0) extensionButtons[index] = button;
  else extensionButtons.push(button);
  return button;
}

function saveExtensionPath(dir) {
  const list = extensionList();
  const resolved = path.resolve(dir);
  if (!list.paths.some((item) => path.resolve(item).toLowerCase() === resolved.toLowerCase())) {
    list.paths.push(resolved);
    fs.writeFileSync(path.join(__dirname, "extensions.json"), JSON.stringify({ brave: list.brave, chrome: list.chrome, paths: list.paths }, null, 2));
  }
}

async function installExtension(dir, persist) {
  const folder = path.resolve(String(dir || ""));
  const manifestPath = path.join(folder, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    extensionNote = "That folder has no manifest.json.";
    publish();
    return { ok: false, reason: "no-manifest" };
  }
  let manifest = {};
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); } catch (err) {
    extensionNote = "That manifest could not be read.";
    publish();
    return { ok: false, reason: "bad-manifest" };
  }
  try {
    const ext = await session.defaultSession.loadExtension(folder, { allowFileAccess: true });
    try { await session.fromPartition("persist:private-frame").loadExtension(folder, { allowFileAccess: true }); } catch (err) {}
    if (persist) saveExtensionPath(folder);
    const button = rememberExtension(ext, folder, manifest);
    extensionNote = button.name + " is on the sidebar.";
    publish();
    return { ok: true, id: ext.id, name: button.name };
  } catch (err) {
    extensionNote = "That extension did not load.";
    publish();
    return { ok: false, reason: err && err.message ? err.message : "load" };
  }
}

async function loadExtensions(ses) {
  const buttons = [];
  const notes = [];
  const seen = new Set();
  const dirs = listedExtensionDirs().concat(extensionDirs(extensionsRoot()));
  for (const dir of dirs) {
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    let manifest = {};
    try { manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")); } catch (err) { manifest = {}; }
    const name = extensionName(dir, manifest);
    const permissions = (manifest.permissions || []).filter((item) => typeof item === "string");
    const requested = listedExtensionDirs().some((item) => path.resolve(item).toLowerCase() === key);
    const pageLayer = path.basename(dir) === "page-layer";
    if (!requested && !pageLayer && permissions.some((item) => item === "contextMenus" || item === "downloads" || item === "nativeMessaging")) continue;
    try {
      const ext = await ses.loadExtension(dir, { allowFileAccess: true });
      if (ses === session.defaultSession) buttons.push(rememberExtension(ext, dir, manifest));
    } catch (err) {
      notes.push(name + " did not load: " + (err && err.message ? err.message : "unknown error"));
    }
  }
  return { buttons, notes };
}

function searchBase() {
  const raw = String(house.search || "").trim();
  if (!raw) return "";
  const withScheme = /^https?:\/\//i.test(raw) ? raw : "http://" + raw;
  return withScheme.replace(/\/+$/, "");
}

function asUrl(value) {
  const raw = String(value || "").trim();
  if (!raw || /\s/.test(raw)) return "";
  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate)) {
    if (/^www\./i.test(candidate) || /^[a-z0-9.-]+\.[a-z]{2,}([/:?#]|$)/i.test(candidate)) candidate = "https://" + candidate;
    else return "";
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.toString();
  } catch (err) {
    return "";
  }
}

function searxUrl(term) {
  const base = searchBase();
  if (!base) return "";
  const root = /\/search$/i.test(base) ? base : base + "/search";
  return root + "?q=" + encodeURIComponent(String(term || "").replace(/\s+/g, " ").trim());
}

function browserExe() {
  const local = process.env.LOCALAPPDATA || "";
  const brave = [
    local && path.join(local, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
    "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
  ];
  const chrome = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    local && path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
  ];
  const candidates = (house.browser === "chrome" ? chrome : brave).filter(Boolean);
  return candidates.find((item) => fs.existsSync(item)) || "";
}

function openInBrowser(url) {
  const exe = browserExe();
  const target = asUrl(url);
  if (!exe || !target || probing) return false;
  const child = spawn(exe, [target], { detached: true, stdio: "ignore" });
  child.unref();
  return true;
}

function contextActions(params) {
  const selected = String((params && params.selectionText) || "").replace(/\s+/g, " ").trim();
  const linked = asUrl(params && params.linkURL) || asUrl(selected);
  const actions = [];
  const search = selected ? searxUrl(selected) : "";
  if (search) actions.push({ id: "searx", label: "SearxNG", url: search });
  if (linked) {
    actions.push({ id: "open", label: "Open URL", url: linked });
    actions.push({ id: "brave", label: houseConfig.browserMenuLabel(house.browser), url: linked });
  }
  return actions;
}

function shortMenu(contents, params) {
  const template = [
    { label: "Back", enabled: contents.canGoBack(), click: () => contents.goBack() },
    { label: "Forward", enabled: contents.canGoForward(), click: () => contents.goForward() },
    { label: "Reload", click: () => contents.reload() },
    { type: "separator" },
  ];
  for (const action of contextActions(params)) {
    if (action.id === "brave") template.push({ label: action.label, click: () => openInBrowser(action.url) });
    else template.push({ label: action.label, click: () => addTab(action.url) });
  }
  if (params.linkURL) template.push({ label: "Copy link", click: () => clipboard.writeText(params.linkURL) });
  if (params.selectionText && !params.isEditable) template.push({ label: "Copy", role: "copy" });
  if (params.isEditable) {
    template.push({ label: "Cut", role: "cut" });
    template.push({ label: "Copy", role: "copy" });
    template.push({ label: "Paste", role: "paste" });
  }
  return Menu.buildFromTemplate(template);
}

function makePage(partition) {
  const webPreferences = {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  };
  if (partition) webPreferences.session = session.fromPartition(partition);
  const view = new WebContentsView({ webPreferences });
  bindTabKeys(view.webContents);
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) addTab(url);
    return { action: "deny" };
  });
  view.webContents.on("did-finish-load", () => {
    injectMarks(view);
    patchPicker(view.webContents);
    noteTab(view);
  });
  view.webContents.on("page-title-updated", () => noteTab(view));
  const relaxEvent = (_event, url, _second, isMainFrame) => {
    const target = typeof url === "string" ? url : (_event && _event.url);
    if (isMainFrame === false) return;
    if (target) relaxInternal(target);
  };
  view.webContents.on("will-navigate", relaxEvent);
  view.webContents.on("will-frame-navigate", relaxEvent);
  view.webContents.on("did-start-navigation", relaxEvent);
  view.webContents.on("did-fail-load", (_event, _code, _desc, url, isMainFrame) => {
    if (isMainFrame) relaxInternal(url);
  });
  view.webContents.on("did-navigate", (_event, url) => {
    noteTab(view, url);
    relaxInternal(url);
  });
  view.webContents.on("did-navigate-in-page", () => noteTab(view));
  view.webContents.on("context-menu", (event, params) => {
    event.preventDefault();
    shortMenu(view.webContents, params).popup({ window: win });
  });
  return view;
}

function targetOf(view) {
  const url = view.webContents.getURL();
  if (url.startsWith("file:") && url.endsWith("/start.html")) return { kind: "file", file: START };
  if (/^https?:\/\//i.test(url)) return { kind: "url", url };
  return null;
}

function load(view, target) {
  if (target.kind === "file") return view.webContents.loadFile(target.file);
  return view.webContents.loadURL(target.url);
}

function beginSwap() {
  if (mode === "private" || swapping) return Promise.resolve(false);
  const target = targetOf(page);
  if (!target) {
    lastError = "Open a page first.";
    publish();
    return Promise.resolve(false);
  }
  const ghost = makePage("persist:private-frame");
  win.contentView.addChildView(ghost, 0);
  ghost.setBounds(contentBounds());
  swapping = true;
  lastError = "";
  publish();

  return new Promise((resolve) => {
    let settled = false;
    const finish = async (ok, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ghost.webContents.removeListener("did-finish-load", onLoad);
      ghost.webContents.removeListener("did-fail-load", onFail);
      if (!ok) {
        if (!ghost.webContents.isDestroyed()) ghost.webContents.close();
        win.contentView.removeChildView(ghost);
        swapping = false;
        lastError = error || "The private page did not load.";
        publish();
        resolve(false);
        return;
      }
      try {
        const pos = await page.webContents.executeJavaScript("({x:window.scrollX,y:window.scrollY})");
        const x = Number(pos && pos.x) || 0;
        const y = Number(pos && pos.y) || 0;
        await ghost.webContents.executeJavaScript(`window.scrollTo(${x},${y})`);
      } catch (err) {}
      const front = page;
      const tab = tabs.find((item) => item.view === front);
      page = ghost;
      if (tab) tab.view = ghost;
      win.contentView.removeChildView(front);
      if (!front.webContents.isDestroyed()) front.webContents.close();
      mode = "private";
      swapping = false;
      lastError = "";
      paintCaption();
      layout();
      publish();
      resolve(true);
    };
    const onLoad = () => {
      const url = ghost.webContents.getURL();
      if (!url || url === "about:blank") return;
      finish(true);
    };
    const onFail = (_event, code, _desc, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      finish(false, "The private page did not load.");
    };
    const timer = setTimeout(() => finish(false, "The private page took too long."), 30000);
    ghost.webContents.on("did-finish-load", onLoad);
    ghost.webContents.on("did-fail-load", onFail);
    load(ghost, target).catch(() => finish(false, "The private page did not load."));
  });
}

function noteTab(view, url) {
  const tab = tabs.find((item) => item.view === view);
  if (!tab) return;
  if (url) tab.url = url;
  let title = "";
  try { title = view.webContents.getTitle(); } catch (err) { title = ""; }
  if (!title || title === "about:blank") {
    try { title = new URL(tab.url || url || "").hostname; } catch (err) { title = ""; }
  }
  tab.title = title || "New tab";
  const changed = view === page && askOpen && (tab.url || "") !== askSeen;
  if (view === page) publish();
  if (changed) refreshAsk();
}

function addTab(url) {
  const view = makePage("");
  const tab = { id: tabSeq++, view, title: "New tab", url: url || "" };
  tabs.push(tab);
  win.contentView.addChildView(view);
  page = view;
  view.webContents.loadURL(url || HOME).catch(() => {});
  layout();
  publish();
  return tab;
}

function selectTab(id) {
  const tab = tabs.find((item) => item.id === id);
  if (!tab || tab.view === page) return;
  page = tab.view;
  layout();
  publish();
  if (askOpen) refreshAsk();
}

function bindTabKeys(contents) {
  contents.on("before-input-event", (event, input) => {
    if (!input || input.type !== "keyDown") return;
    if (input.alt || input.shift) return;
    if (!input.control && !input.meta) return;
    const key = String(input.key || "").toLowerCase();
    if (key !== "w" && key !== "f4") return;
    event.preventDefault();
    const active = tabs.find((tab) => tab.view === page);
    if (active) closeTab(active.id);
  });
}

function closeTab(id) {
  const index = tabs.findIndex((item) => item.id === id);
  if (index < 0) return;
  const tab = tabs[index];
  const wasActive = tab.view === page;
  tabs.splice(index, 1);
  try { win.contentView.removeChildView(tab.view); } catch (err) {}
  if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
  if (!tabs.length) {
    page = null;
    publish();
    if (win && !win.isDestroyed()) win.close();
    return;
  }
  if (wasActive) page = tabs[Math.max(0, index - 1)].view;
  layout();
  publish();
}

function paintCaption() {
  const color = mode === "private" ? COLORS.private : COLORS.normal;
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(color);
  win.setTitleBarOverlay({ color, symbolColor: "#241910", height: 34 });
}

function createWindow() {
  const hidden = probing || (warming() && !pendingUrl);
  win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 640,
    minHeight: 480,
    show: !hidden,
    skipTaskbar: hidden,
    resizable: true,
    minimizable: true,
    maximizable: true,
    closable: true,
    titleBarStyle: "hidden",
    titleBarOverlay: { color: COLORS.normal, symbolColor: "#241910", height: 34 },
    autoHideMenuBar: true,
    backgroundColor: COLORS.normal,
    title: "Private Frame",
    icon: path.join(__dirname, "cowabunga.ico"),
  });
  win.setMenuBarVisibility(false);
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    win.setSkipTaskbar(true);
    win.hide();
  });
  const framePrefs = {
    preload: path.join(__dirname, "preload.js"),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  };
  chrome = new WebContentsView({ webPreferences: framePrefs });
  rail = new WebContentsView({ webPreferences: framePrefs });
  ask = new WebContentsView({ webPreferences: framePrefs });
  bindTabKeys(chrome.webContents);
  bindTabKeys(rail.webContents);
  bindTabKeys(ask.webContents);
  win.contentView.addChildView(chrome);
  win.contentView.addChildView(rail);
  win.contentView.addChildView(ask);
  layout();
  win.on("resize", layout);
  chrome.webContents.on("did-finish-load", publish);
  rail.webContents.on("did-finish-load", publish);
  const opening = pendingUrl || HOME;
  pendingUrl = null;
  if (!hidden) win.show();
  const note = path.join(process.env.LOCALAPPDATA || "", "cowabunga-warm.txt");
  const mark = (text) => {
    try { fs.writeFileSync(note, text + "\n"); } catch (err) {}
  };
  const first = addTab(opening);
  if (!probing) {
    first.view.webContents.once("did-finish-load", () => mark(first.view.webContents.getURL()));
    first.view.webContents.once("did-fail-load", (_event, code, desc, url, isMainFrame) => {
      if (isMainFrame) mark("error " + code + " " + url);
    });
  }
  chrome.webContents.loadFile(path.join(__dirname, "chrome.html")).catch(() => {});
  rail.webContents.loadFile(path.join(__dirname, "rail.html")).catch(() => {});
  ask.webContents.loadFile(path.join(__dirname, "ask.html")).catch(() => {});
  return Promise.resolve();
}

const PICKER_PATCH = "(function(){if(!self.crypto||typeof self.crypto.randomUUID!=='function'||self.crypto.__cow)return;var orig=self.crypto.randomUUID.bind(self.crypto);self.crypto.randomUUID=function(){var id=orig();var chars=id.split('');if(chars[19]==='8')chars[19]='a';else if(chars[19]==='9')chars[19]='b';return chars.join('');};self.crypto.__cow=1;})();";

const TRACKING_PARAMS = new Set([
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id", "utm_name",
  "utm_cid", "utm_reader", "utm_viz_id", "utm_pubreferrer", "utm_swu", "utm_referrer",
  "fbclid", "gclid", "dclid", "gbraid", "wbraid", "msclkid", "twclid", "ttclid", "igshid", "igsh",
  "mc_cid", "mc_eid", "mkt_tok", "oly_anon_id", "oly_enc_id", "_hsenc", "_hsmi", "hsctatracking",
  "vero_id", "nr_email_referer", "at_medium", "at_campaign", "at_custom1", "at_custom2", "at_custom3", "at_custom4",
  "ref_src", "wickedid", "yclid", "epik", "rb_clickid", "sc_cid", "scid", "spm",
]);

function stripTracking(raw) {
  let url;
  try { url = new URL(raw); } catch (err) { return raw; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return raw;
  const drop = [];
  for (const key of url.searchParams.keys()) {
    const low = key.toLowerCase();
    if (low.startsWith("utm_") || TRACKING_PARAMS.has(low)) drop.push(key);
  }
  if (!drop.length) return raw;
  for (const key of drop) url.searchParams.delete(key);
  return url.toString();
}

function attachTrackingStrip(ses) {
  if (!ses || ses.__cowStrip) return;
  ses.__cowStrip = true;
  const seen = new Set();
  ses.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (details, callback) => {
    let answer = {};
    if (!details.method || details.method === "GET" || details.method === "HEAD") {
      const next = stripTracking(details.url);
      if (next && next !== details.url && !seen.has(details.url)) {
        seen.add(details.url);
        answer = { redirectURL: next };
      }
    }
    if (typeof callback === "function") callback(answer);
  });
}

async function allowImages() {
  const started = Date.now();
  let background = null;
  while (Date.now() - started < 8000) {
    background = ublockBackground();
    if (background) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!background) return { ok: false, reason: "no-background" };
  try {
    return await Promise.race([
      background.executeJavaScript(`(async () => {
        const ub = self.µBlock;
        if (!ub || typeof ub.changeUserSettings !== "function") return { ok: false, reason: "no-ub" };
        const started = Date.now();
        while (ub.readyToFilter !== true && Date.now() - started < 7000) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const before = !!(ub.userSettings && ub.userSettings.noLargeMedia);
        ub.changeUserSettings("noLargeMedia", false);
        return { ok: true, ready: ub.readyToFilter === true, before, after: !!(ub.userSettings && ub.userSettings.noLargeMedia) };
      })()`),
      new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: "timeout" }), 12000)),
    ]);
  } catch (err) {
    return { ok: false, reason: String(err) };
  }
}

function watchImages() {
  allowImages().then((result) => {
    try {
      fs.writeFileSync(path.join(process.env.TEMP || "", "cowabunga-images.json"), JSON.stringify(result));
    } catch (err) {}
    if (!result || result.ok !== true) return;
    if (!page || page.webContents.isDestroyed()) return;
    let url = "";
    try { url = page.webContents.getURL(); } catch (err) { url = ""; }
    if (/^https?:/i.test(url)) page.webContents.reload();
  }).catch(() => {});
}

function ublockBackground() {
  return webContents.getAllWebContents().find((contents) => {
    try { return contents.getURL().includes(UBLOCK_ORIGIN) && contents.getURL().includes("background"); }
    catch (err) { return false; }
  });
}

function patchPicker(contents) {
  const background = ublockBackground();
  if (!background || !contents || contents.isDestroyed()) return Promise.resolve("skip");
  const tabId = contents.id;
  const code = JSON.stringify(PICKER_PATCH);
  return background.executeJavaScript(
    `new Promise(function(resolve){try{chrome.tabs.executeScript(${tabId},{code:${code},runAt:"document_idle"},function(){resolve(chrome.runtime.lastError?chrome.runtime.lastError.message:"ok");});}catch(err){resolve(String(err));}})`
  ).catch((err) => String(err));
}

function popupPreferences(id) {
  const prefs = {
    session: page.webContents.session,
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
  };
  if (id === UBLOCK_ORIGIN) {
    prefs.contextIsolation = false;
    prefs.preload = path.join(__dirname, "ublock-page.js");
  }
  return prefs;
}

function popupUrl(id, popup) {
  const url = new URL(String(popup || "popup.html"), "chrome-extension://" + id + "/");
  if (page && !page.webContents.isDestroyed()) url.searchParams.set("tabId", String(page.webContents.id));
  return url.toString();
}

function placePopup(host, width, height) {
  if (!host || host.isDestroyed()) return;
  const parent = win && !win.isDestroyed() ? win.getBounds() : screen.getPrimaryDisplay().workArea;
  const area = screen.getDisplayMatching(parent).workArea;
  host.setContentSize(Math.max(240, width), Math.max(160, height));
  const bounds = host.getBounds();
  const x = Math.round(parent.x + (parent.width - bounds.width) / 2);
  const y = Math.round(parent.y + (parent.height - bounds.height) / 2);
  const clampedX = Math.min(Math.max(x, area.x), area.x + area.width - bounds.width);
  const clampedY = Math.min(Math.max(y, area.y), area.y + area.height - bounds.height);
  host.setPosition(clampedX, clampedY);
}

function acceptExternal(url) {
  const next = String(url || "");
  externalLog.push(next);
  if (!next || next === "about:blank") return;
  if (next.startsWith("chrome-extension:")) {
    openExtensionPage(next);
    return;
  }
  if (/^https?:\/\//i.test(next)) addTab(next);
}

function armExternal(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    acceptExternal(url);
    return { action: "deny" };
  });
}

const extensionPages = new Map();

function openExtensionPage(url) {
  const abs = String(url || "");
  if (!abs.startsWith("chrome-extension://")) return null;
  const existing = extensionPages.get(abs);
  if (existing && !existing.isDestroyed()) {
    if (!probing) { existing.show(); existing.focus(); }
    return existing;
  }
  const host = new BrowserWindow({
    width: 980,
    height: 760,
    show: false,
    skipTaskbar: probing,
    title: "Extension",
    autoHideMenuBar: true,
    backgroundColor: "#ffffff",
    webPreferences: {
      session: page && !page.webContents.isDestroyed() ? page.webContents.session : session.defaultSession,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  armExternal(host.webContents);
  extensionPages.set(abs, host);
  host.on("closed", () => { if (extensionPages.get(abs) === host) extensionPages.delete(abs); });
  host.once("ready-to-show", () => { if (!probing && !host.isDestroyed()) host.show(); });
  host.loadURL(abs);
  return host;
}

function refreshCatalog() {
  if (catalog && !catalog.isDestroyed()) catalog.webContents.send("bookmarks-refresh");
}

function openCatalog() {
  if (catalog && !catalog.isDestroyed()) {
    refreshCatalog();
    if (!probing) { catalog.show(); catalog.focus(); }
    return catalog;
  }
  catalog = new BrowserWindow({
    width: 720,
    height: 680,
    show: false,
    skipTaskbar: probing,
    title: "Bookmarks",
    autoHideMenuBar: true,
    backgroundColor: "#f3f1eb",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  catalog.on("closed", () => { catalog = null; });
  catalog.once("ready-to-show", () => { if (!probing && catalog && !catalog.isDestroyed()) catalog.show(); });
  catalog.loadFile(path.join(__dirname, "bookmarks.html"));
  return catalog;
}

function bookmarkCurrent() {
  if (!page || page.webContents.isDestroyed()) return;
  let url = "";
  let title = "";
  try { url = page.webContents.getURL(); } catch (err) { url = ""; }
  try { title = page.webContents.getTitle(); } catch (err) { title = ""; }
  bookmarks.add(title, url);
  publish();
  refreshCatalog();
}

async function fitPopup(host) {
  if (!host || host.isDestroyed()) return;
  let box = null;
  const started = Date.now();
  while (Date.now() - started < 2500) {
    try {
      box = await host.webContents.executeJavaScript(`(() => {
        const body = document.body;
        const target = document.querySelector("#panes") || document.querySelector("#main") || body;
        if (!target) return null;
        const rect = target.getBoundingClientRect();
        const w = Math.max(rect.width, target.scrollWidth);
        const h = Math.max(rect.height, target.scrollHeight);
        if (w < 40 || h < 40) return null;
        return { w: Math.ceil(w), h: Math.ceil(h), loading: !!(body && body.classList.contains("loading")) };
      })()`);
    } catch (err) { box = null; }
    if (box && box.loading === false) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const width = box ? Math.max(280, Math.min(920, box.w + 24)) : 420;
  const height = box ? Math.max(180, Math.min(760, box.h + 24)) : 520;
  placePopup(host, width, height);
}

function showPopup(host) {
  if (probing || !host || host.isDestroyed()) return;
  host.show();
  host.focus();
}

function toggleSummary() {
  if (!page || page.webContents.isDestroyed()) return;
  page.webContents.executeJavaScript(
    "window.postMessage({ type: 'cow-summarize', action: 'toggle' }, '*')"
  ).catch(() => {});
}

function openPopup(id) {
  const button = extensionButtons.find((item) => item.id === id);
  if (button && button.key === "summarize") {
    toggleSummary();
    return;
  }
  const popup = extensionPopups.get(id);
  if (!popup || !page || page.webContents.isDestroyed()) return;
  const url = popupUrl(id, popup);
  const existing = popupHosts.get(id);
  if (existing && !existing.isDestroyed()) {
    existing.loadURL(url);
    existing.webContents.once("did-finish-load", () => fitPopup(existing).finally(() => showPopup(existing)));
    return;
  }
  const host = new BrowserWindow({
    width: 436,
    height: 560,
    show: false,
    skipTaskbar: probing,
    title: button ? button.name : "Extension",
    frame: true,
    movable: true,
    minimizable: true,
    maximizable: false,
    autoHideMenuBar: true,
    backgroundColor: "#f3f1eb",
    webPreferences: popupPreferences(id),
  });
  armExternal(host.webContents);
  host.webContents.on("will-navigate", (event, next) => {
    const current = host.webContents.getURL();
    if (!current || current === next || !next.startsWith("chrome-extension:")) return;
    if (next.includes("popup")) return;
    event.preventDefault();
    acceptExternal(next);
  });
  placePopup(host, 420, 520);
  popupHosts.set(id, host);
  host.on("closed", () => {
    if (popupHosts.get(id) === host) popupHosts.delete(id);
  });
  host.webContents.once("did-finish-load", () => fitPopup(host).finally(() => showPopup(host)));
  host.loadURL(url);
}

function probeSnapshot() {
  return `(async () => {
    const asked = Number(new URLSearchParams(location.search).get("tabId"));
    let tabs = null;
    let tab = null;
    let tabErr = "";
    try { tabs = await chrome.tabs.query({}); } catch (err) { tabErr = String(err); }
    try { if (asked) tab = await chrome.tabs.get(asked); } catch (err) { tabErr += " get " + err; }
    const body = document.body;
    const style = body ? getComputedStyle(body) : null;
    return {
      href: location.href,
      ready: document.readyState,
      className: body ? body.className : "",
      opacity: style ? style.opacity : "",
      text: body ? body.innerText.slice(0, 400) : "",
      pick: !!document.querySelector("#gotoPick"),
      zap: !!document.querySelector("#gotoZap"),
      scripting: !!(chrome.scripting && chrome.scripting.executeScript),
      tabsExec: !!(chrome.tabs && chrome.tabs.executeScript),
      asked,
      tabErr,
      tab: tab && { id: tab.id, url: tab.url, title: tab.title },
      tabs: (tabs || []).map((item) => ({ id: item.id, url: item.url, active: item.active })),
    };
  })()`;
}

function probePopup(button) {
  const popup = extensionPopups.get(button.id);
  return new Promise((resolve) => {
    let settled = false;
    const logs = [];
    const host = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      width: 460,
      height: 720,
      webPreferences: popupPreferences(button.id),
    });
    host.webContents.on("console-message", (_event, level, message, line, sourceId) => {
      if (logs.length < 30) logs.push([level, line, sourceId, message].map((item) => String(item).slice(0, 240)).join(" | "));
    });
    const finish = async (extra) => {
      if (settled) return;
      settled = true;
      let snap = null;
      try {
        snap = await Promise.race([
          host.webContents.executeJavaScript(probeSnapshot(), true),
          new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 4000)),
        ]);
      } catch (err) {
        snap = { evalError: String(err) };
      }
      let dataDump = null;
      if (button.key === "ublock") {
        try {
          dataDump = await Promise.race([host.webContents.executeJavaScript(`vAPI.messaging.send('popupPanel', { what: 'getPopupData', tabId: Number(new URLSearchParams(location.search).get('tabId')) }).then((data) => ({
            kind: data && typeof data,
            pageHostname: data && data.pageHostname,
            pageURL: data && data.pageURL,
            rawURL: data && data.rawURL,
            cname: data && data.cnameMap,
            hosts: data && data.hostnameDict && Object.keys(data.hostnameDict),
            sample: data && data.hostnameDict && Object.fromEntries(Object.entries(data.hostnameDict).slice(0, 8)),
          }))`, true), new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 4000))]);
        } catch (err) {
          dataDump = { error: String(err) };
        }
      }
      let picker = null;
      if (button.key === "ublock" && snap && snap.pick && snap.opacity !== "0") {
        try {
          const patched = await patchPicker(page.webContents);
          await host.webContents.executeJavaScript("document.querySelector('#gotoPick') && document.querySelector('#gotoPick').click()");
          await new Promise((done) => setTimeout(done, 1600));
          picker = await page.webContents.executeJavaScript(`(() => {
            const kids = [...document.documentElement.children].map((el) => el.tagName);
            return { kids };
          })()`);
          if (picker && typeof picker === "object") picker.patched = patched;
          const background = webContents.getAllWebContents().find((contents) => {
            try { return contents.getURL().includes(UBLOCK_ORIGIN) && contents.getURL().includes("background"); }
            catch (err) { return false; }
          });
          if (background) {
            picker.inject = await Promise.race([
              background.executeJavaScript(`(async () => {
                try {
                  const tabId = ${page.webContents.id};
                  const result = await vAPI.tabs.executeScript(tabId, { file: "/js/scriptlets/epicker.js", runAt: "document_idle" });
                  return { ok: true, result: Array.isArray(result) ? result.length : result };
                } catch (err) { return { error: String(err) }; }
              })()`),
              new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 4000)),
            ]);
            picker.after = await page.webContents.executeJavaScript("([...document.documentElement.children].map((el) => el.tagName))");
          }
        } catch (err) {
          picker = { error: String(err) };
        }
      }
      if (!host.isDestroyed()) host.destroy();
      resolve({ logs, picker, snap, extra, dataDump });
    };
    host.webContents.on("did-fail-load", (_event, code, desc, url, isMainFrame) => {
      if (isMainFrame) finish({ fail: code + " " + desc + " " + url });
    });
    host.webContents.on("did-finish-load", async () => {
      const started = Date.now();
      while (Date.now() - started < 8000) {
        let opacity = "0";
        try {
          opacity = await host.webContents.executeJavaScript("document.body ? getComputedStyle(document.body).opacity : '0'");
        } catch (err) { opacity = "0"; }
        if (opacity !== "0") break;
        await new Promise((done) => setTimeout(done, 300));
      }
      finish({ loaded: host.webContents.getURL() });
    });
    host.loadURL(popupUrl(button.id, popup)).catch((err) => finish({ loadError: String(err) }));
    setTimeout(() => finish({ timeout: true }), 14000);
  });
}

async function probeMarks() {
  const result = { clicked: false };
  try {
    await chrome.webContents.executeJavaScript("document.querySelector('#marks').click()");
    result.clicked = true;
  } catch (err) {
    result.error = String(err);
    return result;
  }
  const read = () => page.webContents.executeJavaScript(`(() => {
    const root = document.querySelector("#marks");
    const libraries = root ? [...root.querySelectorAll(":scope > section > h2")].map((heading) => (heading.textContent || "").trim()) : [];
    return {
      heading: document.querySelector("h1") ? document.querySelector("h1").textContent : "",
      folders: root ? root.querySelectorAll("h2").length : 0,
      links: root ? root.querySelectorAll("a").length : 0,
      libraries,
      note: root && root.querySelector("p") ? root.querySelector("p").textContent : "",
    };
  })()`);
  const started = Date.now();
  while (Date.now() - started < 15000) {
    try { result.url = page.webContents.getURL(); } catch (err) { result.url = ""; }
    try { result.page = await read(); } catch (err) { result.page = { error: String(err) }; }
    const pageInfo = result.page || {};
    if (String(result.url).toLowerCase().endsWith("/start.html") && pageInfo.heading === "Linkman" && (pageInfo.links || pageInfo.note || pageInfo.folders)) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return result;
}

async function probePictures() {
  const images = await allowImages();
  const target = "https://example.com/?utm_source=cow&utm_medium=email&id=7";
  const fail = {};
  const which = await new Promise((resolve) => {
    const onFinish = () => { cleanup(); resolve("finish"); };
    const onFail = (_event, code, desc, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      fail.code = code;
      fail.desc = desc;
      fail.url = failedUrl;
      cleanup();
      resolve("fail");
    };
    const timer = setTimeout(() => { cleanup(); resolve("timeout"); }, 8000);
    function cleanup() {
      clearTimeout(timer);
      page.webContents.removeListener("did-finish-load", onFinish);
      page.webContents.removeListener("did-fail-load", onFail);
    }
    page.webContents.on("did-finish-load", onFinish);
    page.webContents.on("did-fail-load", onFail);
    page.webContents.loadURL(target).catch((err) => { cleanup(); resolve(String(err)); });
  });
  let finalUrl = "";
  try { finalUrl = page.webContents.getURL(); } catch (err) { finalUrl = String(err); }
  const photo = await Promise.race([
    page.webContents.executeJavaScript(`new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ ok: true, w: img.naturalWidth || 0, h: img.naturalHeight || 0 });
      img.onerror = () => resolve({ ok: false, w: 0 });
      img.src = "https://imgs.xkcd.com/comics/tiny_squirrels.png";
    })`),
    new Promise((resolve) => setTimeout(() => resolve({ ok: false, timeout: true }), 6000)),
  ]);
  return { images, which, fail, finalUrl, photo, visible: !!(win && win.isVisible()) };
}

async function probeFrame() {
  const before = win.getBounds();
  win.setBounds({ x: before.x, y: before.y, width: before.width + 120, height: before.height + 80 });
  await new Promise((resolve) => setTimeout(resolve, 150));
  const grown = win.getBounds();
  win.setBounds(before);
  const controls = await chrome.webContents.executeJavaScript("({min: !!document.querySelector('#min'), max: !!document.querySelector('#max'), close: !!document.querySelector('#close')})");
  return {
    resizable: win.isResizable(),
    minimizable: win.isMinimizable(),
    maximizable: win.isMaximizable(),
    closable: win.isClosable(),
    grew: grown.width >= before.width + 100 && grown.height >= before.height + 60,
    controls,
    visible: !!(win && win.isVisible()),
  };
}

async function probePlace() {
  if (chrome.webContents.isLoading()) {
    await new Promise((resolve) => {
      chrome.webContents.once("did-finish-load", resolve);
      setTimeout(resolve, 4000);
    });
  }
  publish();
  await new Promise((resolve) => setTimeout(resolve, 200));
  const ui = await chrome.webContents.executeJavaScript(`(() => {
    const select = document.querySelector("#place");
    const names = [...select.options].map((option) => option.textContent);
    select.value = "ca-toronto";
    select.dispatchEvent(new Event("change"));
    return { names, value: select.value };
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  return { ui, place: placeId, visible: !!(win && win.isVisible()) };
}

async function probeLastTab() {
  const before = tabs.length;
  const id = tabs[0] && tabs[0].id;
  closeTab(id);
  await new Promise((resolve) => setTimeout(resolve, 150));
  return { before, after: tabs.length, visible: !!(win && win.isVisible()) };
}

async function probeGear() {
  const report = {};
  const started = Date.now();
  while (Date.now() - started < 8000) {
    let url = "";
    try { url = page.webContents.getURL(); } catch (err) { url = ""; }
    if (/^https?:/i.test(url)) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const origin = extensionButtons.find((item) => item.key === "ublock");
  if (!origin) {
    report.missing = true;
    report.visible = BrowserWindow.getAllWindows().some((item) => !item.isDestroyed() && item.isVisible());
    return report;
  }
  openPopup(origin.id);
  const popup = popupHosts.get(origin.id);
  const wait = Date.now();
  let link = false;
  while (Date.now() - wait < 8000) {
    try {
      link = await popup.webContents.executeJavaScript(`!!document.querySelector('a[href="dashboard.html"]')`);
    } catch (err) { link = false; }
    if (link) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  report.link = link;
  await popup.webContents.executeJavaScript(`(() => { const link = document.querySelector('a[href="dashboard.html"]'); if (link) link.click(); })()`);
  const opened = Date.now();
  while (Date.now() - opened < 8000) {
    const dash = webContents.getAllWebContents().find((contents) => {
      try { return contents.getURL().includes("dashboard.html"); } catch (err) { return false; }
    });
    if (dash) {
      try {
        report.settings = await dash.executeJavaScript(`(() => ({
          url: location.href,
          ready: !document.body.classList.contains("notReady"),
          text: (document.body.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 180),
        }))()`);
      } catch (err) { report.settings = { error: String(err) }; }
      if (report.settings && report.settings.ready && report.settings.text) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  report.popupClosed = !popup || popup.isDestroyed();
  report.visible = BrowserWindow.getAllWindows().some((item) => !item.isDestroyed() && item.isVisible());
  return report;
}

async function probeSummary() {
  const read = `(() => {
    const host = document.querySelector("[data-cow-summary]");
    if (!host) return null;
    const style = getComputedStyle(host);
    const rect = host.getBoundingClientRect();
    const result = host.shadowRoot && host.shadowRoot.querySelector(".dg-result");
    const status = host.shadowRoot && host.shadowRoot.querySelector(".dg-status");
    return {
      opacity: style.opacity,
      setOpacity: host.style.opacity,
      top: Math.round(rect.top),
      rightGap: Math.round(window.innerWidth - rect.right),
      width: Math.round(rect.width),
      setWidth: host.style.width,
      zoom: host.dataset.zoom || "",
      text: result ? result.textContent.trim().slice(0, 180) : "",
      status: status ? status.textContent.trim() : "",
      close: !!(host.shadowRoot && host.shadowRoot.querySelector(".dg-close")),
    };
  })()`;
  const report = {};
  const started = Date.now();
  while (Date.now() - started < 8000) {
    let url = "";
    try { url = page.webContents.getURL(); } catch (err) { url = ""; }
    if (/^https?:/i.test(url)) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const appear = Date.now();
  while (Date.now() - appear < 8000) {
    try { report.small = await page.webContents.executeJavaScript(read); } catch (err) { report.small = { error: String(err) }; }
    if (report.small && report.small.zoom) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const filled = Date.now();
  while (Date.now() - filled < 55000) {
    try { report.filled = await page.webContents.executeJavaScript(read); } catch (err) { report.filled = { error: String(err) }; }
    const text = report.filled && report.filled.text;
    const status = report.filled && report.filled.status;
    if (text && text.length > 12) break;
    if (status && status !== "Reading…" && status !== "Updating…") break;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  await page.webContents.executeJavaScript(`(() => { const host = document.querySelector("[data-cow-summary]"); if (host) host.click(); })()`);
  await new Promise((resolve) => setTimeout(resolve, 250));
  try { report.zoomed = await page.webContents.executeJavaScript(read); } catch (err) { report.zoomed = { error: String(err) }; }
  await page.webContents.executeJavaScript("document.body.click()");
  await new Promise((resolve) => setTimeout(resolve, 200));
  try { report.afterOutside = await page.webContents.executeJavaScript(read); } catch (err) { report.afterOutside = { error: String(err) }; }
  await page.webContents.executeJavaScript(`window.postMessage({ type: "cow-summarize", action: "toggle" }, "*")`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  try { report.toggled = await page.webContents.executeJavaScript(read); } catch (err) { report.toggled = { error: String(err) }; }
  await page.webContents.executeJavaScript(`window.postMessage({ type: "cow-summarize", action: "toggle" }, "*")`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  try { report.closed = await page.webContents.executeJavaScript(read); } catch (err) { report.closed = { error: String(err) }; }
  report.visible = BrowserWindow.getAllWindows().some((item) => !item.isDestroyed() && item.isVisible());
  return report;
}

async function probeTools() {
  const report = { rail: rail.getBounds().width };
  const started = Date.now();
  while (Date.now() - started < 8000) {
    let url = "";
    try { url = page.webContents.getURL(); } catch (err) { url = ""; }
    if (/^https?:/i.test(url)) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  report.page = page.webContents.getURL();
  report.icons = await rail.webContents.executeJavaScript(`(() => {
    const view = document.body.getBoundingClientRect();
    return [...document.querySelectorAll("#extensions button, #marks, #load")].map((button) => {
      const rect = button.getBoundingClientRect();
      const icon = button.querySelector("svg, img");
      const iconRect = icon ? icon.getBoundingClientRect() : null;
      return {
        label: button.getAttribute("aria-label") || button.title || button.textContent.trim(),
        full: rect.left >= -1 && rect.right <= view.width + 1 && rect.width >= 48,
        icon: iconRect ? iconRect.width >= 24 && iconRect.left >= rect.left - 1 && iconRect.right <= rect.right + 1 : button.classList.contains("word"),
      };
    });
  })()`);
  await chrome.webContents.executeJavaScript("document.querySelector('#bookmark-add').click()");
  await new Promise((resolve) => setTimeout(resolve, 200));
  report.bar = await chrome.webContents.executeJavaScript(`(() => [...document.querySelectorAll("#bookmark-list button")].map((button) => button.textContent))()`);
  const host = openCatalog();
  await new Promise((resolve) => {
    if (host.webContents.isLoading()) host.webContents.once("did-finish-load", resolve);
    else resolve();
    setTimeout(resolve, 4000);
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  report.catalog = await host.webContents.executeJavaScript(`(async () => {
    document.querySelector("#title").value = "Catalog mark";
    document.querySelector("#url").value = "https://example.com/catalog";
    document.querySelector("#add").requestSubmit();
    await new Promise((resolve) => setTimeout(resolve, 250));
    return {
      mine: [...document.querySelectorAll("#mine a")].map((item) => item.textContent),
      visible: document.body.innerText.slice(0, 180),
    };
  })()`);
  const dir = path.join(process.env.TEMP || "C:\\Temp", "cow-probe-ext");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({
    manifest_version: 3,
    name: "Cow Probe",
    version: "1.0.0",
    action: { default_popup: "popup.html", default_title: "Cow Probe" },
  }));
  fs.writeFileSync(path.join(dir, "popup.html"), "<!doctype html><title>Cow Probe</title><p id='ready'>Probe extension</p>");
  report.loaded = await installExtension(dir, false);
  await new Promise((resolve) => setTimeout(resolve, 200));
  report.sidebar = await rail.webContents.executeJavaScript(`(() => [...document.querySelectorAll("#extensions button")].map((button) => button.getAttribute("aria-label") || button.textContent.trim()))()`);
  const probeButton = extensionButtons.find((item) => item.name === "Cow Probe");
  if (probeButton) {
    openPopup(probeButton.id);
    const popup = popupHosts.get(probeButton.id);
    const wait = Date.now();
    while (popup && !popup.isDestroyed() && popup.webContents.isLoading() && Date.now() - wait < 4000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    report.probePopup = await popup.webContents.executeJavaScript("document.body.innerText.trim()");
  }
  const origin = extensionButtons.find((item) => item.key === "ublock");
  if (origin) {
    openPopup(origin.id);
    const popup = popupHosts.get(origin.id);
    const originLogs = [];
    if (popup && !popup.isDestroyed()) {
      popup.webContents.on("console-message", (_event, level, message) => {
        if (originLogs.length < 20) originLogs.push(String(message).slice(0, 200));
      });
      popup.webContents.on("did-fail-load", (_event, code, description, url) => {
        originLogs.push("fail " + code + " " + description + " " + url);
      });
    }
    const wait = Date.now();
    let form = null;
    while (Date.now() - wait < 7000) {
      try {
        form = await popup.webContents.executeJavaScript(`(() => {
          const main = document.querySelector("#main");
          const body = document.body;
          if (!main || !body) return null;
          const rect = main.getBoundingClientRect();
          const css = getComputedStyle(document.documentElement);
          return {
            offset: rect.width ? Math.abs((rect.left + rect.width / 2) - (window.innerWidth / 2)) : null,
            width: Math.round(rect.width),
            view: window.innerWidth,
            loading: body.classList.contains("loading"),
            justify: css.justifyContent,
            align: css.alignItems,
            left: Math.round(rect.left),
            firewall: Math.round((document.querySelector("#firewall") || { getBoundingClientRect: () => ({ width: 0 }) }).getBoundingClientRect().width),
          };
        })()`);
      } catch (err) { form = { error: String(err) }; }
      if (form && form.justify === "center" && form.width > 40 && form.offset != null && form.offset < 40) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    report.form = form;
    report.originLogs = originLogs;
    try {
      report.originPage = await popup.webContents.executeJavaScript(`(() => ({
        url: location.href,
        className: document.body ? document.body.className : "",
        html: document.documentElement ? document.documentElement.outerHTML.slice(0, 240) : "",
        main: !!document.querySelector("#main"),
      }))()`);
    } catch (err) {
      report.originPage = { error: String(err), url: popup && !popup.isDestroyed() ? popup.webContents.getURL() : "" };
    }
    const before = webContents.getAllWebContents().map((contents) => contents.id);
    report.opened = await popup.webContents.executeJavaScript(`(() => {
      let thrown = "";
      try { window.open("dashboard.html", "uBODashboard"); } catch (err) { thrown = String(err); }
      return { thrown };
    })()`);
    report.external = externalLog.slice();
    const opened = Date.now();
    let settings = null;
    while (Date.now() - opened < 8000) {
      const page = webContents.getAllWebContents().find((contents) => {
        try { return contents.getURL().includes("dashboard.html"); } catch (err) { return false; }
      });
      if (page) {
        try {
          settings = await page.executeJavaScript(`(() => {
            const frame = document.querySelector("#iframe");
            let frameText = "";
            try { frameText = (frame.contentDocument && frame.contentDocument.body && frame.contentDocument.body.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 180); } catch (err) { frameText = String(err); }
            return {
              url: location.href,
              ready: !document.body.classList.contains("notReady"),
              text: (document.body.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 240),
              pane: (frame && frame.src) || "",
              frameText,
            };
          })()`);
        } catch (err) { settings = { error: String(err) }; }
        if (settings && settings.ready && (settings.text || settings.frameText)) break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    report.settings = settings;
    report.newContents = webContents.getAllWebContents().filter((contents) => !before.includes(contents.id)).map((contents) => {
      try { return contents.getURL(); } catch (err) { return ""; }
    });
  }
  report.visible = BrowserWindow.getAllWindows().some((item) => !item.isDestroyed() && item.isVisible());
  return report;
}

async function probeKeys() {
  const report = {};
  if (chrome.webContents.isLoading()) {
    await new Promise((resolve) => {
      chrome.webContents.once("did-finish-load", resolve);
      setTimeout(resolve, 4000);
    });
  }
  publish();
  await new Promise((resolve) => setTimeout(resolve, 200));
  await chrome.webContents.executeJavaScript("document.querySelector('#tab-new').click()");
  await new Promise((resolve) => setTimeout(resolve, 200));
  report.afterNew = tabs.length;
  const closed = await chrome.webContents.executeJavaScript(`(() => {
    const tab = document.querySelector("#tabs button.tab:not(.new)");
    if (!tab) return "missing";
    tab.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true }));
    return "sent";
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  report.middle = closed;
  report.afterMiddle = tabs.length;
  await chrome.webContents.executeJavaScript("document.querySelector('#tab-new').click()");
  await new Promise((resolve) => setTimeout(resolve, 200));
  report.beforeKey = tabs.length;
  page.webContents.focus();
  page.webContents.sendInputEvent({ type: "keyDown", keyCode: "W", modifiers: ["control"] });
  page.webContents.sendInputEvent({ type: "keyUp", keyCode: "W", modifiers: ["control"] });
  await new Promise((resolve) => setTimeout(resolve, 200));
  report.afterKey = tabs.length;
  report.visible = !!(win && win.isVisible());
  return report;
}

async function probeShell() {
  const report = {};
  const waitView = (contents) => new Promise((resolve) => {
    if (!contents.isLoading()) return resolve();
    contents.once("did-finish-load", resolve);
    setTimeout(resolve, 4000);
  });
  await waitView(chrome.webContents);
  await waitView(rail.webContents);
  publish();
  await new Promise((resolve) => setTimeout(resolve, 200));
  report.chrome = await chrome.webContents.executeJavaScript(`(() => ({
    tabs: document.querySelectorAll("#tabs button.tab:not(.new)").length,
    extensions: document.querySelectorAll("#extensions button").length,
    marks: !!document.querySelector("#marks"),
  }))()`);
  report.rail = await rail.webContents.executeJavaScript(`(() => ({
    tools: document.querySelectorAll("#extensions button").length,
    marks: !!document.querySelector("#marks"),
  }))()`);
  await chrome.webContents.executeJavaScript("document.querySelector('#tab-new').click()");
  await new Promise((resolve) => setTimeout(resolve, 250));
  report.tabCount = tabs.length;
  report.active = tabs.filter((tab) => tab.view === page).length;
  report.railNarrow = rail.getBounds().width;
  await rail.webContents.executeJavaScript("document.body.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))");
  await new Promise((resolve) => setTimeout(resolve, 80));
  report.railWide = rail.getBounds().width;
  await rail.webContents.executeJavaScript("document.body.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }))");
  await new Promise((resolve) => setTimeout(resolve, 1500));
  report.railClosed = rail.getBounds().width;
  const button = extensionButtons.find((item) => item.key === "ublock");
  if (button) {
    openPopup(button.id);
    const host = popupHosts.get(button.id);
    const started = Date.now();
    while (host && !host.isDestroyed() && Date.now() - started < 8000) {
      const box = host.getBounds();
      const parent = win.getBounds();
      const dx = Math.abs((box.x + box.width / 2) - (parent.x + parent.width / 2));
      const dy = Math.abs((box.y + box.height / 2) - (parent.y + parent.height / 2));
      report.popup = { dx: Math.round(dx), dy: Math.round(dy), width: box.width, height: box.height, visible: host.isVisible() };
      if (dx < 80 && dy < 80) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (host && !host.isDestroyed()) {
      report.origin = await host.webContents.executeJavaScript(`(() => new Promise((resolve) => {
        const started = Date.now();
        const tick = () => {
          const ready = window.vAPI && window.vAPI.messaging && document.querySelector("#switch") && !document.body.classList.contains("loading");
          if (!ready && Date.now() - started < 6000) return setTimeout(tick, 150);
          const link = document.querySelector('a[href="dashboard.html"]');
          if (link) link.click();
          const sw = document.querySelector("#switch");
          if (sw) sw.click();
          setTimeout(() => resolve({
            more: document.body.dataset.more || "",
            href: location.pathname,
            scope: window.__cowSwitch || null,
            options: window.__cowOptions || "",
          }), 500);
        };
        tick();
      }))()`);
    }
  }
  page.webContents.loadURL("http://10.9.9.9/cow-internal").catch(() => {});
  const started = Date.now();
  while (Date.now() - started < 4000) {
    const background = ublockBackground();
    if (background) {
      try {
        report.internal = await background.executeJavaScript(`(() => { const ub = self.µBlock; if (!ub) return { missing: true }; return { trusted: typeof ub.isTrustedSite === "function" ? ub.isTrustedSite("http://10.9.9.9/cow-internal") : "no-check" }; })()`);
      } catch (err) {
        report.internal = { error: String(err) };
      }
      report.relax = lastRelax;
      if (report.internal && report.internal.trusted === true) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  report.visible = !!(win && win.isVisible());
  return report;
}

async function runProbe() {
  const out = path.join(process.env.TEMP || "C:\\Temp", "cowabunga-probe.json");
  const report = { buttons: extensionButtons, pageId: page.webContents.id, pageUrl: "", popups: {}, chrome: null, visible: false, background: null };
  const wanted = process.env.COWABUNGA_PROBE_KEYS
    ? process.env.COWABUNGA_PROBE_KEYS.split(",").map((item) => item.trim()).filter(Boolean)
    : ["ublock", "prompt-shelf", "shelf", "site-zoom", "vault-clip", "page-layer"];
  if (wanted.length === 1 && wanted[0] === "menu") {
    const term = contextActions({ selectionText: "P/E ratio" });
    const address = contextActions({ selectionText: "https://example.com/pe" });
    const link = contextActions({ linkURL: "https://www.advisorperspectives.com/dshort", selectionText: "" });
    const plain = contextActions({ selectionText: "hello" });
    report.menu = {
      term: term.map((item) => item.label + " " + item.url),
      address: address.map((item) => item.label),
      addressUrl: address.find((item) => item.id === "open") && address.find((item) => item.id === "open").url,
      link: link.map((item) => item.label),
      plain: plain.map((item) => item.label),
      brave: browserExe(),
    };
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "ask") {
    if (ask.webContents.isLoading()) await new Promise((resolve) => ask.webContents.once("did-finish-load", resolve));
    if (rail.webContents.isLoading()) await new Promise((resolve) => rail.webContents.once("did-finish-load", resolve));
    const sample = "data:text/html," + encodeURIComponent("<title>Sample page</title><article><p>The house model answers from the local network. Paris is the sample city.</p></article>");
    await new Promise((resolve) => {
      const done = () => resolve();
      page.webContents.once("did-finish-load", done);
      page.webContents.loadURL(sample).catch(done);
    });
    const closed = {
      page: page.getBounds().width,
      ask: ask.getBounds().width,
    };
    await page.webContents.executeJavaScript(`(() => { const node = document.querySelector("article p"); const range = document.createRange(); range.selectNodeContents(node); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); return sel.toString(); })()`);
    setAsk(true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const opened = {
      page: page.getBounds().width,
      ask: ask.getBounds(),
      pressed: await rail.webContents.executeJavaScript(`document.querySelector("#ask").getAttribute("aria-pressed")`),
      title: await ask.webContents.executeJavaScript(`document.querySelector("#page").textContent`),
      selectionReady: await ask.webContents.executeJavaScript(`document.querySelector("#selection").disabled === false`),
    };
    await ask.webContents.executeJavaScript(`document.querySelector("#question").value = "Name the sample city in one word."`);
    await ask.webContents.executeJavaScript(`document.querySelector("#composer").requestSubmit()`);
    const started = Date.now();
    let reply = "";
    let status = "";
    while (Date.now() - started < 45000) {
      reply = await ask.webContents.executeJavaScript(`(document.querySelector(".turn.assistant") || {}).textContent || ""`);
      status = await ask.webContents.executeJavaScript(`document.querySelector("#status").textContent || ""`);
      if (reply || (status && status !== "Reading…")) break;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    setAsk(false);
    report.ask = {
      closed,
      opened,
      reply,
      status,
      closedAgain: ask.getBounds().width,
      model: house.ai.model,
    };
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "copy") {
    const started = Date.now();
    let shown = "";
    while (Date.now() - started < 8000) {
      try { shown = await chrome.webContents.executeJavaScript(`document.querySelector("#url").value`); } catch (err) { shown = ""; }
      if (/^https?:/i.test(shown)) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    clipboard.writeText("");
    await chrome.webContents.executeJavaScript(`document.querySelector("#url").click()`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const selected = await chrome.webContents.executeJavaScript(`(() => { const el = document.querySelector("#url"); return el.selectionStart === 0 && el.selectionEnd === el.value.length; })()`);
    report.copy = { shown, clipboard: clipboard.readText(), selected };
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "gear") {
    report.gear = await probeGear();
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "sum") {
    report.sum = await probeSummary();
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "tools") {
    report.tools = await probeTools();
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "last") {
    report.last = await probeLastTab();
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "pictures") {
    report.pictures = await probePictures();
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "frame") {
    report.frame = await probeFrame();
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "place") {
    report.place = await probePlace();
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "keys") {
    report.keys = await probeKeys();
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "shell") {
    report.shell = await probeShell();
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  if (wanted.length === 1 && wanted[0] === "marks") {
    report.marks = await probeMarks();
    try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    return;
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = ublockBackground();
    if (candidate) {
      const ready = await Promise.race([
        candidate.executeJavaScript("!!(self.vAPI && self.vAPI.messaging && self.vAPI.messaging.ports)"),
        new Promise((resolve) => setTimeout(() => resolve(false), 800)),
      ]);
      if (ready === true) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const background = webContents.getAllWebContents().find((contents) => {
    try { return contents.getURL().includes(UBLOCK_ORIGIN) && contents.getURL().includes("background"); }
    catch (err) { return false; }
  });
  if (background) {
    try {
      report.background = await Promise.race([
        background.executeJavaScript("({url: location.href, cow: window.__cowPage || 0, vapi: typeof vAPI === 'object', ports: !!(self.vAPI && self.vAPI.messaging && self.vAPI.messaging.ports), listening: !!(chrome.runtime.onConnect && chrome.runtime.onConnect.hasListeners && chrome.runtime.onConnect.hasListeners())})"),
        new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 3000)),
      ]);
    } catch (err) {
      report.background = { error: String(err) };
    }
  } else {
    report.background = "missing";
  }
  await new Promise((resolve) => {
    const done = () => resolve();
    page.webContents.once("did-finish-load", done);
    page.webContents.once("did-fail-load", done);
    setTimeout(done, 12000);
  });
  try { report.pageUrl = page.webContents.getURL(); } catch (err) { report.pageUrl = ""; }
  for (const key of wanted) {
    const button = extensionButtons.find((item) => item.key === key);
    if (!button) {
      report.popups[key] = { missing: true };
      continue;
    }
    report.popups[key] = await probePopup(button);
  }
    try {
    report.chrome = await chrome.webContents.executeJavaScript(`(() => {
      return [...document.querySelectorAll("button")].map((button) => ({
        title: button.title || button.getAttribute("aria-label") || "",
        text: (button.textContent || "").trim(),
        svg: !!button.querySelector("svg"),
        img: button.querySelector("img") ? button.querySelector("img").getAttribute("src") : "",
      }));
    })()`);
  } catch (err) {
    report.chrome = { error: String(err) };
  }
  try {
    const shot = await chrome.webContents.capturePage();
    fs.writeFileSync(path.join(process.env.TEMP || "C:\\Temp", "cowabunga-chrome.png"), shot.toPNG());
  } catch (err) {
    report.chromeShot = String(err);
  }
  try { report.visible = !!(win && win.isVisible()); } catch (err) { report.visible = true; }
  if (background && !background.isDestroyed()) {
    try {
      report.backgroundLate = await Promise.race([
        background.executeJavaScript("({cow: window.__cowPage || 0, ports: !!(self.vAPI && self.vAPI.messaging && self.vAPI.messaging.ports), listening: !!(chrome.runtime.onConnect && chrome.runtime.onConnect.hasListeners && chrome.runtime.onConnect.hasListeners())})"),
        new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 3000)),
      ]);
    } catch (err) {
      report.backgroundLate = { error: String(err) };
    }
  }
  report.probeLogs = probeLogs;
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
}

pendingUrl = urlFromArgv(process.argv);
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on("second-instance", (_event, argv) => {
  const url = urlFromArgv(argv);
  if (url) pendingUrl = url;
  showAndOpen();
});

app.whenReady().then(async () => {
  if (!gotLock) return;
  Menu.setApplicationMenu(null);
  const privateSession = session.fromPartition("persist:private-frame");
  const actionPreload = path.join(__dirname, "ublock-action.js");
  for (const ses of [session.defaultSession, privateSession]) {
    const summaryPreload = path.join(__dirname, "summary-bridge.js");
    const current = ses.getPreloads();
    const next = current.slice();
    if (!next.includes(actionPreload)) next.push(actionPreload);
    if (!next.includes(summaryPreload)) next.push(summaryPreload);
    if (next.length !== current.length) ses.setPreloads(next);
    attachTrackingStrip(ses);
  }
  await privateSession.clearStorageData();
  const loaded = await loadExtensions(session.defaultSession);
  extensionButtons = loaded.buttons;
  const loadedPrivate = await loadExtensions(privateSession);
  const failed = loaded.notes.concat(loadedPrivate.notes);
  if (failed.length) lastError = failed.join(" ");
  fs.writeFileSync(path.join(__dirname, "loaded.txt"), extensionButtons.map((item) => item.name).concat(failed).join("\n") + "\n");
  if (probing) {
    pendingUrl = "https://example.com";
    setTimeout(() => app.exit(2), 90000);
  }
  await createWindow();
  if (probing) {
    await runProbe();
    app.quit();
    return;
  }
  watchOpen();
  readPlace();
  watchImages();
  if (process.env.FRAME_TEST !== "1") return;
  const normalSession = page.webContents.session;
  await normalSession.cookies.set({ url: "https://frame.test/", name: "frameprobe", value: "normal" });
  await new Promise((resolve) => setTimeout(resolve, 600));
  const before = await win.capturePage();
  const beforePage = await page.webContents.capturePage();
  const beforeChrome = await chrome.webContents.capturePage();
  fs.writeFileSync("/tmp/frame-normal.png", before.toPNG());
  fs.writeFileSync("/tmp/frame-normal-page.png", beforePage.toPNG());
  fs.writeFileSync("/tmp/frame-normal-chrome.png", beforeChrome.toPNG());
  const swapped = await beginSwap();
  await new Promise((resolve) => setTimeout(resolve, 600));
  const after = await win.capturePage();
  const afterPage = await page.webContents.capturePage();
  const afterChrome = await chrome.webContents.capturePage();
  fs.writeFileSync("/tmp/frame-private.png", after.toPNG());
  fs.writeFileSync("/tmp/frame-private-page.png", afterPage.toPNG());
  fs.writeFileSync("/tmp/frame-private-chrome.png", afterChrome.toPNG());
  const privateCookies = await page.webContents.session.cookies.get({ url: "https://frame.test/" });
  const normalCookies = await normalSession.cookies.get({ url: "https://frame.test/" });
  fs.writeFileSync("/tmp/frame-test.json", JSON.stringify({
    swapped,
    mode,
    beforeEmpty: before.isEmpty(),
    afterEmpty: after.isEmpty(),
    pageBytes: [beforePage.toPNG().length, afterPage.toPNG().length],
    chromeBytes: [beforeChrome.toPNG().length, afterChrome.toPNG().length],
    visible: win.isVisible(),
    bounds: win.getBounds(),
    privateProbe: privateCookies.map((cookie) => cookie.value),
    normalProbe: normalCookies.map((cookie) => cookie.value),
    extensions: extensionButtons,
    extensionNotes: lastError,
    extensionKeys: Object.getOwnPropertyNames(Object.getPrototypeOf(session.defaultSession)).filter((name) => /ext/i.test(name)),
  }));
  app.quit();
});

app.on("before-quit", () => { quitting = true; });
app.on("window-all-closed", () => app.quit());

ipcMain.on("home", (event) => {
  if (!fromUi(event) || swapping || !page) return;
  let current = "";
  try { current = page.webContents.getURL(); } catch (err) { current = ""; }
  const revealMarks = () => injectMarks(page);
  if (current.toLowerCase().endsWith("/start.html")) {
    revealMarks();
    return;
  }
  page.webContents.once("did-finish-load", revealMarks);
  page.webContents.loadFile(START).catch(() => {});
});

ipcMain.on("copy", (event, text) => {
  if (!fromChrome(event)) return;
  const value = String(text || "").trim();
  if (!value) return;
  clipboard.writeText(value);
});

ipcMain.on("go", (event, raw) => {
  if (!fromUi(event) || swapping) return;
  const url = normalize(raw);
  if (!url) return;
  lastError = "";
  page.webContents.loadURL(url).catch(() => {
    lastError = "That address did not open.";
    publish();
  });
});

ipcMain.on("swap", (event) => {
  if (!fromChrome(event)) return;
  beginSwap();
});

ipcMain.on("popup", (event, id) => {
  if (!fromUi(event)) return;
  openPopup(id);
});

ipcMain.on("bookmark", (event, action, payload) => {
  if (!fromUi(event)) return;
  if (action === "current") bookmarkCurrent();
  else if (action === "catalog") openCatalog();
  else if (action === "add") {
    bookmarks.add(payload && payload.title, payload && payload.url);
    publish();
    refreshCatalog();
  } else if (action === "remove") {
    bookmarks.remove(payload);
    publish();
    refreshCatalog();
  }
});

const PAGE_CONTEXT = `(() => {
  const sel = String(window.getSelection ? window.getSelection() : "").replace(/\\s+/g, " ").trim().slice(0, 2000);
  const base = document.querySelector("article") || document.querySelector("main") || document.body;
  let text = "";
  if (base) {
    const copy = base.cloneNode(true);
    copy.querySelectorAll("script, style, noscript, svg, nav, footer, form, [aria-hidden='true']").forEach((node) => node.remove());
    text = String(copy.innerText || "").replace(/[ \\t]+\\n/g, "\\n").replace(/\\n{3,}/g, "\\n\\n").trim().slice(0, 7000);
  }
  try { window.postMessage({ type: "cow-summarize", action: "close" }, "*"); } catch (err) {}
  return { title: document.title || "", url: location.href, selection: sel, text };
})()`;

async function pageContext() {
  if (!page || page.webContents.isDestroyed()) return { title: "", url: "", selection: "", text: "" };
  try {
    const ctx = await page.webContents.executeJavaScript(PAGE_CONTEXT, true);
    return ctx && typeof ctx === "object" ? ctx : { title: "", url: "", selection: "", text: "" };
  } catch (err) {
    return { title: "", url: "", selection: "", text: "" };
  }
}

function pushAsk(ctx) {
  if (!ask || ask.webContents.isDestroyed()) return;
  askSeen = String((ctx && ctx.url) || "");
  ask.webContents.send("ask-context", {
    title: String((ctx && ctx.title) || ""),
    url: askSeen,
    selection: String((ctx && ctx.selection) || ""),
    open: askOpen,
  });
}

async function refreshAsk() {
  if (!askOpen) return;
  pushAsk(await pageContext());
}

function setAsk(open) {
  askOpen = !!open;
  layout();
  publish();
  if (askOpen) refreshAsk();
}

const DIGEST_LIMITS = { brief: 180, page: 520, deep: 900 };

async function modelAnswer(prompt, predict, temperature, timeoutMs) {
  const ai = house.ai || {};
  const model = String(ai.model || "").trim();
  if (!model) return { ok: false, error: "No model is set. Run Setup and name a model." };
  const kind = ai.kind === "openai" ? "openai" : "ollama";
  const headers = { "Content-Type": "application/json" };
  let url = "";
  let payload = null;
  if (kind === "openai") {
    url = houseConfig.openaiChatUrl(ai.url);
    if (ai.key) headers.Authorization = "Bearer " + ai.key;
    payload = {
      model,
      messages: [{ role: "user", content: prompt }],
      temperature,
      max_tokens: predict,
    };
  } else {
    url = houseConfig.ollamaGenerateUrl(ai.url);
    payload = {
      model,
      prompt,
      stream: false,
      keep_alive: -1,
      options: { temperature, num_predict: predict },
    };
  }
  if (!url) return { ok: false, error: "No model address is set. Run Setup." };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, error: "The model did not answer." };
    const data = await response.json();
    let text = "";
    if (kind === "openai") {
      const choice = data && data.choices && data.choices[0];
      text = String(choice && choice.message && choice.message.content || "").trim();
    } else {
      text = String((data && (data.response || data.thinking)) || "").trim();
    }
    if (!text) return { ok: false, error: "The model did not answer." };
    return { ok: true, text };
  } catch (err) {
    return { ok: false, error: "The model did not answer." };
  } finally {
    clearTimeout(timer);
  }
}

function digestPrompt(body) {
  const length = { brief: "About 80 words.", page: "About 250 words.", deep: "About 600 words, with short headings." }[body.length] || "About 80 words.";
  const level = {
    plain: "Use everyday words. If a specialist term is necessary, explain it in a few words.",
    working: "Write for a literate adult who is new to this subject. Keep the necessary terms and make the relationships clear.",
    specialist: "Keep the field's own language. Do not simplify terms. Be exact.",
  }[body.level] || "Use everyday words.";
  const shape = {
    gist: "Give the gist: what this is and why it matters.",
    argument: "Give the argument: the claim, what supports it, and the weak point.",
    terms: "List the terms a reader must know. One line each: the word, then what it means here.",
    next: "Say what to take from this, what to skip, and the one work worth reading next.",
  }[body.use] || "Give the gist: what this is and why it matters.";
  return [
    "Summarize the source for one reader. Answer with the summary only.",
    "Length: " + length,
    "Erudition: " + level,
    "Shape: " + shape,
    "Title: " + String(body.title || "").slice(0, 180),
    "From: " + (body.source === "selection" ? "the passage the reader selected" : "the page"),
    "",
    String(body.text || "").slice(0, 8000),
  ].join("\n");
}

async function cowDigest(body) {
  if (!body || typeof body.text !== "string" || !body.text.trim()) return { ok: false, error: "This page has no text to digest." };
  const answer = await modelAnswer(digestPrompt(body), DIGEST_LIMITS[body.length] || DIGEST_LIMITS.brief, 0.2, 25000);
  if (!answer.ok && answer.error === "The model did not answer.") return { ok: false, error: "The local model did not answer." };
  return answer;
}

ipcMain.handle("cow-digest", (_event, body) => cowDigest(body));

function askPrompt(body) {
  const turns = Array.isArray(body.turns) ? body.turns.slice(-6) : [];
  const lines = [
    "You are the reader's assistant for the page open in Private Frame.",
    "Answer the question in plain sentences. Use the page and the selected passage.",
    "If the page does not contain the answer, say so.",
    "Title: " + String(body.title || "").slice(0, 180),
    "Address: " + String(body.url || "").slice(0, 300),
    "Selected passage: " + (String(body.selection || "").trim() || "(none)"),
    "",
    "Page:",
    String(body.text || "").slice(0, 7000),
    "",
    "Conversation:",
  ];
  for (const turn of turns) {
    if (!turn || typeof turn.text !== "string") continue;
    lines.push((turn.role === "assistant" ? "Assistant: " : "Reader: ") + turn.text.slice(0, 1200));
  }
  lines.push("Reader: " + String(body.question || "").slice(0, 1200));
  lines.push("Assistant:");
  return lines.join("\n");
}

async function cowAsk(body) {
  return modelAnswer(askPrompt(body), 520, 0.3, 40000);
}

ipcMain.on("ask-toggle", (event) => {
  if (!rail || event.sender !== rail.webContents) return;
  setAsk(!askOpen);
});

ipcMain.handle("ask-send", async (event, body) => {
  if (!ask || event.sender !== ask.webContents) return { ok: false, error: "Ask is closed." };
  const question = String((body && body.question) || "").trim().slice(0, 1200);
  if (!question) return { ok: false, error: "Ask a question first." };
  const ctx = await pageContext();
  pushAsk(ctx);
  const turns = Array.isArray(body && body.turns) ? body.turns.slice(-6) : [];
  return cowAsk({ ...ctx, question, turns });
});

ipcMain.handle("bookmarks-list", () => ({
  items: bookmarks.read(),
  linkman: linkman.load(__dirname),
}));

ipcMain.on("popup-open", (event, url) => {
  const host = BrowserWindow.fromWebContents(event.sender);
  if (!host || host.isDestroyed() || typeof url !== "string") return;
  if (![...popupHosts.values()].includes(host)) return;
  acceptExternal(url);
});

ipcMain.on("popup-fit", (event, box) => {
  const host = BrowserWindow.fromWebContents(event.sender);
  if (!host || host.isDestroyed() || !box) return;
  const width = Math.max(280, Math.min(920, Number(box.w) + 24));
  const height = Math.max(180, Math.min(760, Number(box.h) + 24));
  if (!Number.isFinite(width) || !Number.isFinite(height)) return;
  placePopup(host, width, height);
});

ipcMain.on("extension-load", async (event) => {
  if (!rail || event.sender !== rail.webContents || probing) return;
  const result = await dialog.showOpenDialog(win, {
    title: "Extension folder",
    properties: ["openDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return;
  await installExtension(result.filePaths[0], true);
});

ipcMain.on("place", (event, id) => {
  if (!fromChrome(event)) return;
  applyPlace(id);
});

ipcMain.on("tab", (event, action, id) => {
  if (!fromChrome(event) || swapping) return;
  if (action === "new") addTab(HOME);
  else if (action === "select") selectTab(id);
  else if (action === "close") closeTab(id);
});

ipcMain.on("rail", (event, open) => {
  if (!rail || event.sender !== rail.webContents) return;
  railOpen = !!open;
  layout();
});

ipcMain.on("window", (event, action) => {
  if (!fromChrome(event)) return;
  if (action === "close") win.close();
  if (action === "min") win.minimize();
  if (action === "max") {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  }
});

ipcMain.on("drag", (event, phase) => {
  if (!fromChrome(event) || !win) return;
  const cursor = screen.getCursorScreenPoint();
  if (phase === "start") {
    if (win.isMaximized()) win.unmaximize();
    const [x, y] = win.getPosition();
    dragOffset = { x: cursor.x - x, y: cursor.y - y };
    return;
  }
  if (phase === "move" && dragOffset) {
    win.setPosition(Math.round(cursor.x - dragOffset.x), Math.round(cursor.y - dragOffset.y));
    return;
  }
  if (phase === "end") dragOffset = null;
});
