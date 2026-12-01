const fs = require("fs");
const path = require("path");

const NEWS = "https://news.gaiacrafted.com/brief";

function stripSlash(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function ollamaGenerateUrl(value) {
  const base = stripSlash(value);
  if (!base) return "";
  if (/\/api\/generate$/i.test(base)) return base;
  return base + "/api/generate";
}

function openaiChatUrl(value) {
  const base = stripSlash(value);
  if (!base) return "";
  if (/\/chat\/completions$/i.test(base)) return base;
  if (/\/api$/i.test(base) || /\/v1$/i.test(base)) return base + "/chat/completions";
  return base + "/v1/chat/completions";
}

function browserMenuLabel(browser) {
  return browser === "chrome" ? "Open URL in Chrome" : "Open URL in Brave";
}

function homeUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return NEWS;
  if (/^about:/i.test(raw)) return raw;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return NEWS;
  return "https://" + raw;
}

function readConfig(dir) {
  let parsed = {};
  try {
    const raw = fs.readFileSync(path.join(dir, "config.json"), "utf8").replace(/^\uFEFF/, "");
    parsed = JSON.parse(raw);
  } catch (err) {
    parsed = {};
  }
  const ai = parsed.ai && typeof parsed.ai === "object" ? parsed.ai : {};
  const browser = parsed.browser === "chrome" ? "chrome" : "brave";
  const kind = ai.kind === "openai" ? "openai" : "ollama";
  return {
    browser,
    home: homeUrl(parsed.home),
    search: typeof parsed.search === "string" ? parsed.search.trim() : "",
    ai: {
      kind,
      url: stripSlash(ai.url || "http://127.0.0.1:11434"),
      model: String(ai.model || "").trim(),
      key: String(ai.key || ""),
    },
  };
}

module.exports = { NEWS, ollamaGenerateUrl, openaiChatUrl, browserMenuLabel, homeUrl, readConfig };
