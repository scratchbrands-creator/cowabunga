const DEFAULT_URL = "http://127.0.0.1:11434/api/generate";
const SEARCH_URL = "";
const DEFAULT_MODEL = "qwen3:30b-a3b-instruct-2507-q4_K_M";
const LIMITS = { brief: 180, page: 520, deep: 900 };
const inflight = new Map();
let opening = null;

function isPrivateUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch (err) {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost") return true;
  const parts = host.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

async function settings() {
  const data = await chrome.storage.local.get(["digestUrl", "digestModel"]);
  return {
    url: typeof data.digestUrl === "string" && data.digestUrl.trim() ? data.digestUrl.trim() : DEFAULT_URL,
    model: typeof data.digestModel === "string" && data.digestModel.trim() ? data.digestModel.trim() : DEFAULT_MODEL,
  };
}

function promptFor(body) {
  const length = {
    brief: "About 80 words.",
    page: "About 250 words.",
    deep: "About 600 words, with short headings.",
  }[body.length] || "About 80 words.";
  const level = {
    plain: "Use everyday words. If a specialist term is necessary, explain it in a few words.",
    working: "Write for a literate adult who is new to this subject. Keep the necessary terms and make the relationships clear.",
    specialist: "Keep the field's own language. Do not simplify terms. Be exact.",
  }[body.level] || "Use everyday words.";
  const shape = {
    gist: "Give the gist: what this is and why it matters.",
    argument: "Give the argument: the claim, what supports it, and the weak point.",
    terms: "List the terms a reader must know. One line each: the word, then what it means here.",
    next: "Say what to take from this, what to skip, and the one work worth reading next. Name that work in the sentence between asterisks, as in *Citizens United v. FEC*. Do not write a web address. End with a last line in this exact form: Read: the title only",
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

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pingFetchPage() {
  try {
    const pong = await chrome.runtime.sendMessage({ summarizeFetch: true, type: "ping" });
    return Boolean(pong && pong.pong);
  } catch (err) {
    return false;
  }
}

function ensureFetchPage() {
  if (opening) return opening;
  opening = (async () => {
    if (chrome.offscreen) {
      try {
        if (!(await chrome.offscreen.hasDocument())) {
          await chrome.offscreen.createDocument({
            url: "fetch.html",
            reasons: ["BLOBS"],
            justification: "Ask the local model for a summary.",
          });
        }
      } catch (err) {
        /* A background tab can ask the model if this Brave has no offscreen page. */
      }
    }
    for (let i = 0; i < 20; i++) {
      if (await pingFetchPage()) return;
      await wait(40);
    }
    const page = chrome.runtime.getURL("fetch.html");
    const tabs = await chrome.tabs.query({ url: page });
    if (!tabs.length) await chrome.tabs.create({ url: page, active: false });
    for (let i = 0; i < 30; i++) {
      if (await pingFetchPage()) return;
      await wait(50);
    }
    throw new Error("The summary page did not start.");
  })().finally(() => {
    opening = null;
  });
  return opening;
}

function splitRead(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n");
  let title = "";
  const kept = [];
  for (const line of lines) {
    const match = line.match(/^\s*Read:\s*(.+?)\s*$/i);
    if (match && !title) title = match[1].replace(/^\*+|\*+$/g, "").replace(/^["']|["']$/g, "").trim();
    else kept.push(line);
  }
  const body = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!title) {
    const star = body.match(/\*([^*\n]{2,180})\*/);
    if (star) title = star[1].trim();
  }
  return { text: body, title };
}

async function privateLink(title, signal) {
  const query = String(title || "").trim();
  if (!query || !SEARCH_URL) return null;
  const search = SEARCH_URL + "?q=" + encodeURIComponent(query);
  try {
    const response = await fetch(search + "&format=json&language=en", {
      headers: { Accept: "application/json", "X-House-Local": "summarize" },
      signal,
    });
    if (!response.ok) return { title: query, url: search };
    const data = await response.json();
    const hit = (data.results || []).find((item) => {
      const url = String(item.url || "");
      return /^https?:\/\//i.test(url) && !/google\.|bing\.com|duckduckgo\.|searx/i.test(url);
    });
    return { title: query, url: hit ? hit.url : search };
  } catch (err) {
    if (err && err.name === "AbortError") throw err;
    return { title: query, url: search };
  }
}

async function withLink(result, body, signal) {
  if (!result || !result.ok || body.use !== "next") return result;
  const split = splitRead(result.text);
  const link = await privateLink(split.title, signal);
  return { ok: true, text: split.text, link };
}

function summaryFrom(data) {
  const text = String((data && (data.response || data.thinking)) || "").trim();
  if (!text) return { ok: false, error: "The local model returned an empty summary." };
  return { ok: true, text };
}

async function postGenerate(url, payload, signal) {
  const init = {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-House-Local": "summarize" },
    body: JSON.stringify(payload),
    signal,
  };
  try {
    return await fetch(url, Object.assign({ targetAddressSpace: "local" }, init));
  } catch (err) {
    if (signal.aborted) throw err;
    return fetch(url, init);
  }
}

async function askModel(url, payload, signal) {
  const response = await postGenerate(url, payload, signal);
  if (!response.ok) return { ok: false, status: response.status, error: "The local model did not answer." };
  return summaryFrom(await response.json());
}

async function digest(tabId, body) {
  const prefs = await settings();
  if (!isPrivateUrl(prefs.url)) return { ok: false, error: "The model address is not a private one." };
  const previous = inflight.get(tabId);
  if (previous) previous.abort();
  const controller = new AbortController();
  inflight.set(tabId, controller);
  const timer = setTimeout(() => controller.abort(), 90000);
  const payload = {
    model: prefs.model,
    prompt: promptFor(body),
    stream: false,
    keep_alive: -1,
    options: { temperature: 0.2, num_predict: LIMITS[body.length] || LIMITS.brief },
  };
  const urls = [prefs.url];
  try {
    let last = { ok: false, error: "The local model did not answer." };
    for (const url of urls) {
      if (controller.signal.aborted) return { ok: false, error: "" };
      try {
        const result = await askModel(url, payload, controller.signal);
        if (result.ok) return await withLink(result, body, controller.signal);
        last = result;
        if (result.status !== 403) break;
      } catch (err) {
        if (err && err.name === "AbortError") return { ok: false, error: "" };
        last = { ok: false, error: "The local model did not answer." };
      }
    }
    if (controller.signal.aborted) return { ok: false, error: "" };
    try {
      await ensureFetchPage();
      if (controller.signal.aborted) return { ok: false, error: "" };
      const forwarded = await chrome.runtime.sendMessage({
        summarizeFetch: true,
        type: "run",
        url: urls[urls.length - 1],
        model: prefs.model,
        prompt: payload.prompt,
        numPredict: payload.options.num_predict,
      });
      if (forwarded && forwarded.ok) return await withLink(forwarded, body, controller.signal);
      return last;
    } catch (err) {
      if (err && err.name === "AbortError") return { ok: false, error: "" };
      return last;
    }
  } finally {
    clearTimeout(timer);
    if (inflight.get(tabId) === controller) inflight.delete(tabId);
  }
}

function installMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "digest-page",
      title: "Summarize",
      contexts: ["page", "selection"],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
    });
  });
}

async function openDigest(tab, selectionText) {
  if (!tab || tab.id == null) return;
  const message = { type: "digest-open", selection: selectionText || "" };
  try {
    await chrome.tabs.sendMessage(tab.id, message);
  } catch (err) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      await chrome.tabs.sendMessage(tab.id, message);
    } catch (injectErr) {
      /* This page does not take the summary panel. */
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.contextMenus) installMenu();
});
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== "digest" || !sender.tab) return false;
  digest(sender.tab.id, message).then(sendResponse);
  return true;
});
if (chrome.contextMenus && chrome.contextMenus.onClicked) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === "digest-page") openDigest(tab, info.selectionText || "");
  });
}
