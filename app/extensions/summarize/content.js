const LENGTHS = [["brief", "Brief"], ["page", "Page"], ["deep", "Deep"]];
const LEVELS = [["plain", "Plain"], ["working", "Working"], ["specialist", "Specialist"]];
const USES = [["gist", "Gist"], ["argument", "Argument"], ["terms", "Terms"], ["next", "Next"]];

let root = null;
let shadow = null;
let resultEl = null;
let statusEl = null;
let zoomed = false;
const CHOICE_KEY = "summarizeChoice";
let choice = { length: "brief", level: "plain", use: "gist" };
let source = "page";
let sourceText = "";
let ticket = 0;

function pageFontSize() {
  const base = document.querySelector("article") || document.querySelector("main") || document.body;
  let sample = base;
  if (base) {
    for (const paragraph of base.querySelectorAll("p")) {
      if ((paragraph.innerText || "").trim().length > 40) {
        sample = paragraph;
        break;
      }
    }
  }
  const size = parseFloat(sample ? getComputedStyle(sample).fontSize : "");
  if (!Number.isFinite(size)) return "16px";
  return Math.min(28, Math.max(13, size)) + "px";
}

function readableText() {
  const base = document.querySelector("article") || document.querySelector("main") || document.body;
  if (!base) return "";
  const copy = base.cloneNode(true);
  copy.querySelectorAll("script, style, noscript, svg, nav, footer, form, [aria-hidden='true']").forEach((node) => node.remove());
  return copy.innerText.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function known(items, value, fallback) {
  return items.some(([id]) => id === value) ? value : fallback;
}

async function loadChoice() {
  let saved = {};
  try {
    const data = await chrome.storage.local.get(CHOICE_KEY);
    saved = data[CHOICE_KEY] && typeof data[CHOICE_KEY] === "object" ? data[CHOICE_KEY] : {};
  } catch (err) {
    saved = {};
  }
  choice = {
    length: known(LENGTHS, saved.length, "brief"),
    level: known(LEVELS, saved.level, "plain"),
    use: known(USES, saved.use, "gist"),
  };
}

function paintFrame() {
  if (!root) return;
  const card = shadow && shadow.querySelector(".dg-card");
  if (card) card.classList.toggle("dg-compact", !zoomed);
  root.dataset.zoom = zoomed ? "open" : "small";
  root.style.position = "fixed";
  root.style.top = "12px";
  root.style.right = "12px";
  root.style.zIndex = "2147483647";
  root.style.display = "block";
  root.style.width = zoomed ? "360px" : "220px";
  root.style.maxHeight = zoomed ? "calc(100vh - 24px)" : "76px";
  root.style.overflow = zoomed ? "auto" : "hidden";
  root.style.opacity = zoomed ? "1" : "0.72";
  root.style.transformOrigin = "top right";
  root.style.cursor = zoomed ? "auto" : "pointer";
  root.style.transition = "width .16s ease, opacity .16s ease";
}

function askCow(body) {
  return new Promise((resolve) => {
    const id = Math.random().toString(36).slice(2);
    const node = document.createElement("div");
    node.dataset.cowDigest = id;
    node.hidden = true;
    node.textContent = JSON.stringify(body);
    document.documentElement.appendChild(node);
    const timer = setInterval(() => {
      const reply = document.querySelector('[data-cow-digest-reply="' + id + '"]');
      if (!reply) return;
      clearInterval(timer);
      clearTimeout(giveUp);
      let parsed = { ok: false, error: "The local model did not answer." };
      try { parsed = JSON.parse(reply.textContent || ""); } catch (err) {}
      reply.remove();
      node.remove();
      resolve(parsed);
    }, 200);
    const giveUp = setTimeout(() => {
      clearInterval(timer);
      node.remove();
      resolve({ ok: false, error: "The local model did not answer." });
    }, 70000);
  });
}

function saveChoice() {
  chrome.storage.local.set({ [CHOICE_KEY]: { length: choice.length, level: choice.level, use: choice.use } });
}

function paintChoice() {
  if (!shadow) return;
  for (const button of shadow.querySelectorAll("button[data-group]")) {
    button.setAttribute("aria-pressed", choice[button.dataset.group] === button.dataset.value ? "true" : "false");
  }
}

function group(label, name, items) {
  const wrap = document.createElement("div");
  wrap.className = "dg-group";
  const caption = document.createElement("span");
  caption.textContent = label;
  wrap.append(caption);
  const row = document.createElement("div");
  row.className = "dg-row";
  for (const [id, text] of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.dataset.group = name;
    button.dataset.value = id;
    button.setAttribute("aria-pressed", choice[name] === id ? "true" : "false");
    button.addEventListener("click", () => {
      choice[name] = id;
      saveChoice();
      for (const peer of row.querySelectorAll("button")) {
        peer.setAttribute("aria-pressed", peer === button ? "true" : "false");
      }
      run();
    });
    row.append(button);
  }
  wrap.append(row);
  return wrap;
}

async function mount(selection) {
  await loadChoice();
  const picked = String(selection || "").trim() || (window.getSelection ? window.getSelection().toString().trim() : "");
  if (picked) {
    source = "selection";
    sourceText = picked.slice(0, 8000);
  } else {
    source = "page";
    sourceText = readableText().slice(0, 8000);
  }
  if (root) {
    const card = shadow.querySelector(".dg-card");
    if (card) card.style.fontSize = pageFontSize();
    paintChoice();
    paintFrame();
    run();
    return;
  }
  zoomed = false;
  root = document.createElement("div");
  root.dataset.cowSummary = "1";
  document.documentElement.appendChild(root);
  paintFrame();
  shadow = root.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  shadow.append(style);
  fetch(chrome.runtime.getURL("content.css")).then((response) => response.text()).then((css) => {
    style.textContent = css;
  });
  const card = document.createElement("section");
  card.className = "dg-card";
  card.style.fontSize = pageFontSize();
  const head = document.createElement("header");
  const title = document.createElement("h2");
  title.textContent = "Summarize";
  head.append(title);
  const from = document.createElement("p");
  from.className = "dg-from";
  resultEl = document.createElement("div");
  resultEl.className = "dg-result";
  statusEl = document.createElement("p");
  statusEl.className = "dg-status";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "dg-copy";
  copy.textContent = "Copy";
  copy.addEventListener("click", async () => {
    const text = resultEl.textContent || "";
    if (!text) return;
    const href = resultEl.dataset.href || "";
    try {
      await navigator.clipboard.writeText(href ? text + "\n" + href : text);
      statusEl.textContent = "Copied.";
    } catch (err) {
      statusEl.textContent = "The summary was not copied.";
    }
  });
  card.append(
    head,
    group("Length", "length", LENGTHS),
    group("Erudition", "level", LEVELS),
    group("Use", "use", USES),
    from,
    resultEl,
    statusEl,
    copy
  );
  shadow.append(card);
  card.querySelector(".dg-from").textContent = source === "selection" ? "From the selection." : "From this page.";
  paintFrame();
  run();
}

function showResult(text, link) {
  resultEl.replaceChildren();
  delete resultEl.dataset.href;
  const title = link && link.title ? String(link.title) : "";
  const href = link && /^https?:\/\//i.test(link.url || "") ? link.url : "";
  if (!title || !href) {
    resultEl.textContent = text;
    return;
  }
  resultEl.dataset.href = href;
  const at = text.toLowerCase().indexOf(title.toLowerCase());
  let start = at;
  let end = at + title.length;
  if (at >= 0 && text[at - 1] === "*" && text[end] === "*") {
    start = at - 1;
    end = end + 1;
  }
  const anchor = document.createElement("a");
  anchor.className = "dg-link";
  anchor.href = href;
  anchor.target = "_blank";
  anchor.rel = "noreferrer noopener";
  anchor.textContent = title;
  anchor.title = "Found by private search";
  if (at < 0) {
    resultEl.append(document.createTextNode(text.replace(/\s+$/, "") + "\n"), anchor);
    return;
  }
  resultEl.append(document.createTextNode(text.slice(0, start)), anchor, document.createTextNode(text.slice(end)));
}

function unmount() {
  ticket += 1;
  zoomed = false;
  if (root) root.remove();
  root = null;
  shadow = null;
  resultEl = null;
  statusEl = null;
}

function toggle() {
  if (root) unmount();
  else mount("");
}

async function run() {
  if (!resultEl) return;
  const mine = ++ticket;
  const from = shadow.querySelector(".dg-from");
  if (from) from.textContent = source === "selection" ? "From the selection." : "From this page.";
  if (!sourceText) {
    resultEl.textContent = "";
    statusEl.textContent = "This page has no text to digest.";
    return;
  }
  const previous = resultEl.textContent;
  statusEl.textContent = previous ? "Updating…" : "Reading…";
  const body = {
    type: "digest",
    title: document.title || "",
    source,
    text: sourceText,
    length: choice.length,
    level: choice.level,
    use: choice.use,
  };
  let result = await askCow(body);
  if (!result || !result.ok) {
    try { result = await chrome.runtime.sendMessage(body); } catch (err) {}
  }
  if (mine !== ticket || !resultEl) return;
  if (!result || result.error === "") return;
  if (!result.ok) {
    if (!previous) resultEl.textContent = "";
    statusEl.textContent = result.error || "The local model did not answer.";
    return;
  }
  showResult(result.text, result.link);
  const trimmed = source === "page" && sourceText.length >= 8000;
  statusEl.textContent = trimmed ? "The opening of a long page." : "";
}

if (!globalThis.__cowSummarizeBoot) {
  globalThis.__cowSummarizeBoot = true;
  chrome.runtime.onMessage.addListener((message) => {
    if (!message) return;
    if (message.type === "digest-open") mount(message.selection || "");
    if (message.type === "digest-toggle") toggle();
  });
  window.addEventListener("message", (event) => {
    if (!event.data || event.data.type !== "cow-summarize") return;
    if (event.data.action === "toggle") toggle();
    if (event.data.action === "close") unmount();
  });
  document.addEventListener("click", (event) => {
    if (!root) return;
    const path = typeof event.composedPath === "function" ? event.composedPath() : [];
    if (path.includes(root)) {
      if (!zoomed) {
        event.preventDefault();
        event.stopPropagation();
        zoomed = true;
        paintFrame();
      }
      return;
    }
    unmount();
  }, true);
  mount("");
}
