const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function file() {
  return path.join(require("electron").app.getPath("userData"), "bookmarks.json");
}

function cleanUrl(value) {
  const url = String(value || "").trim();
  if (!/^https?:\/\//i.test(url)) return "";
  try { return new URL(url).toString(); } catch (err) { return ""; }
}

function read() {
  try {
    const data = JSON.parse(fs.readFileSync(file(), "utf8"));
    const items = Array.isArray(data.items) ? data.items : [];
    return items.map((item) => ({
      id: String(item && item.id || ""),
      title: String(item && item.title || item && item.url || "").slice(0, 120),
      url: cleanUrl(item && item.url),
    })).filter((item) => item.id && item.url);
  } catch (err) {
    return [];
  }
}

function write(items) {
  const dir = path.dirname(file());
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ items }, null, 2));
}

function add(title, url) {
  const clean = cleanUrl(url);
  if (!clean) return read();
  const items = read().filter((item) => item.url !== clean);
  items.unshift({
    id: crypto.randomBytes(8).toString("hex"),
    title: String(title || clean).replace(/\s+/g, " ").trim().slice(0, 120) || clean,
    url: clean,
  });
  write(items.slice(0, 200));
  return read();
}

function remove(id) {
  write(read().filter((item) => item.id !== String(id || "")));
  return read();
}

module.exports = { read, add, remove };
