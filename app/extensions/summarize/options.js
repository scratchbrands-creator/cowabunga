const urlEl = document.querySelector("#url");
const modelEl = document.querySelector("#model");
const statusEl = document.querySelector("#status");
const DEFAULT_URL = "http://127.0.0.1:11434/api/generate";
const DEFAULT_MODEL = "qwen3:30b-a3b-instruct-2507-q4_K_M";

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

function setStatus(text, kind) {
  statusEl.textContent = text || "";
  statusEl.className = "status" + (kind ? " " + kind : "");
}

async function save() {
  const url = urlEl.value.trim();
  const model = modelEl.value.trim();
  if (!isPrivateUrl(url)) {
    setStatus("The address has to be a private one.");
    return;
  }
  if (!model) {
    setStatus("Name the model that is already loaded.");
    return;
  }
  await chrome.storage.local.set({ digestUrl: url, digestModel: model });
  setStatus("Saved.", "ok");
}

urlEl.addEventListener("change", save);
modelEl.addEventListener("change", save);

chrome.storage.local.get(["digestUrl", "digestModel"]).then((data) => {
  urlEl.value = typeof data.digestUrl === "string" && data.digestUrl ? data.digestUrl : DEFAULT_URL;
  modelEl.value = typeof data.digestModel === "string" && data.digestModel ? data.digestModel : DEFAULT_MODEL;
});
