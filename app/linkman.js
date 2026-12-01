const fs = require("fs");
const path = require("path");

const CANDIDATES = [];

function enabled(dir) {
  return !fs.existsSync(require("path").join(dir, "linkman.off"));
}

function readableFile(file) {
  let handle;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size <= 0) return false;
    handle = fs.openSync(file, "r");
    return true;
  } catch (err) {
    return false;
  } finally {
    if (handle != null) fs.closeSync(handle);
  }
}

function filesIn(target) {
  let stat;
  try { stat = fs.statSync(target); } catch (err) { return []; }
  if (stat.isDirectory()) {
    let names = [];
    try { names = fs.readdirSync(target); } catch (err) { return []; }
    return names
      .filter((name) => name.toLowerCase().endsWith(".lmd"))
      .map((name) => path.join(target, name))
      .filter(readableFile)
      .sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
  }
  return readableFile(target) ? [target] : [];
}

function sources(dir) {
  const listed = path.join(dir, "linkman.path");
  const fromFile = [];
  try {
    fromFile.push(...fs.readFileSync(listed, "utf8").split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
  } catch (err) { /* the path file is optional */ }
  const seen = new Set();
  const files = [];
  for (const candidate of fromFile.concat(CANDIDATES)) {
    for (const file of filesIn(candidate)) {
      const key = file.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      files.push(file);
    }
  }
  return files;
}

function libraryPath(dir) {
  const files = sources(dir);
  return files[0] || "";
}

function empty(note) {
  return { folders: [], note };
}

function decodeTitle(value) {
  return String(value || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").trim();
}

function parseNetscape(html) {
  const root = { name: "Linkman", links: [], folders: [] };
  const stack = [root];
  const re = /<DL[\s>]|<\/DL>|<DT>\s*<H3[^>]*>([\s\S]*?)<\/H3>|<DT>\s*<A\s[^>]*HREF="([^"]+)"[^>]*>([\s\S]*?)<\/A>/gi;
  let match;
  while ((match = re.exec(html))) {
    const token = match[0];
    if (/^<DL/i.test(token)) continue;
    if (/^<\/DL/i.test(token)) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    if (match[1] != null && token.toUpperCase().includes("<H3")) {
      const folder = { name: decodeTitle(match[1]) || "Folder", links: [], folders: [] };
      stack[stack.length - 1].folders.push(folder);
      stack.push(folder);
      continue;
    }
    const url = match[2] || "";
    if (!/^https?:\/\//i.test(url)) continue;
    stack[stack.length - 1].links.push({ title: decodeTitle(match[3]) || url, url });
  }
  return root.folders.length || root.links.length ? { folders: [root], note: "" } : null;
}

function parseSqlite(file) {
  let DatabaseSync;
  try {
    DatabaseSync = require("node:sqlite").DatabaseSync;
  } catch (err) {
    return null;
  }
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
  } catch (err) {
    return null;
  }
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
    const table = tables.find((name) => /link|bookmark|url/i.test(name) && /^[A-Za-z0-9_]+$/.test(name));
    if (!table) return null;
    const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
    const urlCol = columns.find((name) => /url|href|address/i.test(name));
    const titleCol = columns.find((name) => /title|name|caption/i.test(name));
    const folderCol = columns.find((name) => /folder|category|group|parent/i.test(name));
    if (!urlCol) return null;
    const rows = db.prepare(`SELECT * FROM ${table}`).all();
    const folders = new Map();
    for (const row of rows) {
      const url = String(row[urlCol] || "");
      if (!/^https?:\/\//i.test(url)) continue;
      const name = folderCol ? String(row[folderCol] || "Linkman") : "Linkman";
      if (!folders.has(name)) folders.set(name, { name, links: [], folders: [] });
      folders.get(name).links.push({ title: String((titleCol && row[titleCol]) || url), url });
    }
    const list = [...folders.values()].filter((folder) => folder.links.length);
    return list.length ? { folders: list, note: "" } : null;
  } finally {
    db.close();
  }
}

function parseLinkman(text) {
  if (!/<node\b[^>]*\btype=/i.test(text)) return null;
  const root = { name: "Linkman", links: [], folders: [] };
  const stack = [root];
  const re = /<node\b[^>]*\btype=(folder|link)\b[^>]*>|<\/node>|<tit>([\s\S]*?)<\/tit>|<url>([\s\S]*?)<\/url>/gi;
  let match;
  while ((match = re.exec(text))) {
    const token = match[0];
    if (/^<node/i.test(token)) {
      stack.push({ name: "", url: "", kind: match[1].toLowerCase(), links: [], folders: [] });
      continue;
    }
    if (/^<\/node/i.test(token)) {
      const node = stack.pop();
      const parent = stack[stack.length - 1];
      if (!node || !parent || stack.length < 1) continue;
      if (node.kind === "folder") {
        parent.folders.push({ name: node.name || "Folder", links: node.links, folders: node.folders });
      } else if (/^https?:\/\//i.test(node.url)) {
        parent.links.push({ title: node.name || node.url, url: node.url });
      }
      continue;
    }
    if (stack.length < 2) continue;
    const current = stack[stack.length - 1];
    if (match[2] != null && /^<tit/i.test(token) && !current.name) current.name = decodeTitle(match[2]);
    if (match[3] != null && /^<url/i.test(token)) current.url = decodeTitle(match[3]);
  }
  if (!root.folders.length && !root.links.length) return null;
  if (root.links.length) root.folders.unshift({ name: "Linkman", links: root.links, folders: [] });
  return { folders: root.folders, note: "" };
}

function readLibrary(file) {
  let data;
  try {
    data = fs.readFileSync(file);
  } catch (err) {
    const where = /\\dropbox\\/i.test(file) ? "Dropbox" : /icloud/i.test(file) ? "iCloud" : "its folder";
    return empty("Linkman’s library is in " + where + ", and that copy isn’t downloaded on this PC.");
  }
  if (data.slice(0, 40).toString("utf8").includes("encrypted lmd")) {
    return empty(path.basename(file, path.extname(file)) + " is encrypted, so those bookmarks stay in Linkman.");
  }
  if (data.slice(0, 15).toString("utf8") === "SQLite format 3") {
    const parsed = parseSqlite(file);
    if (parsed) return parsed;
  }
  const texts = [data.toString("utf8"), data.toString("utf16le")];
  for (const text of texts) {
    if (/<A\s[^>]*HREF=/i.test(text) || /NETSCAPE-Bookmark/i.test(text)) {
      const parsed = parseNetscape(text);
      if (parsed) return parsed;
    }
    const linkmanFile = parseLinkman(text);
    if (linkmanFile) return linkmanFile;
  }
  return empty("Linkman’s library is there, and this window doesn’t know that file yet.");
}

function load(dir) {
  if (!enabled(dir)) return empty("");
  const files = sources(dir);
  if (!files.length) return empty("Linkman’s library isn’t on this PC yet.");
  const folders = [];
  const notes = [];
  for (const file of files) {
    const parsed = readLibrary(file);
    if (!parsed.folders.length) {
      if (parsed.note) notes.push(parsed.note);
      continue;
    }
    folders.push({ name: path.basename(file, path.extname(file)), links: [], folders: parsed.folders });
  }
  if (!folders.length) return empty(notes.join(" ") || "Linkman’s library is there, and this window doesn’t know that file yet.");
  return { folders, note: notes.join(" ") };
}

module.exports = { load, libraryPath, enabled };
