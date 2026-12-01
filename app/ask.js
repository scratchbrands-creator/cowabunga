const threads = new Map();
let current = "";
let thread = [];
let busy = false;

const log = document.querySelector("#log");
const pageEl = document.querySelector("#page");
const statusEl = document.querySelector("#status");
const questionEl = document.querySelector("#question");
const selectionEl = document.querySelector("#selection");

function paint() {
  log.replaceChildren();
  for (const turn of thread) {
    const row = document.createElement("div");
    row.className = "turn " + (turn.role === "assistant" ? "assistant" : "reader");
    row.textContent = turn.text;
    log.append(row);
  }
  log.scrollTop = log.scrollHeight;
}

function showPage(ctx) {
  const url = String((ctx && ctx.url) || "");
  pageEl.textContent = (ctx && ctx.title) || "This page";
  selectionEl.disabled = !(ctx && ctx.selection);
  if (url === current) return;
  current = url;
  thread = threads.get(url) || [];
  threads.set(url, thread);
  paint();
  statusEl.textContent = "";
}

async function send(text) {
  const question = String(text || "").trim();
  if (!question || busy) return;
  busy = true;
  statusEl.textContent = "Reading…";
  questionEl.value = "";
  const prior = thread.slice(-6).map((turn) => ({ role: turn.role, text: turn.text }));
  thread.push({ role: "reader", text: question });
  paint();
  let result = { ok: false, error: "The local model did not answer." };
  try {
    result = await window.frame.askSend({ question, turns: prior });
  } catch (err) {
    result = { ok: false, error: "The local model did not answer." };
  }
  busy = false;
  if (!result || !result.ok) {
    statusEl.textContent = (result && result.error) || "The local model did not answer.";
    return;
  }
  thread.push({ role: "assistant", text: result.text });
  paint();
  statusEl.textContent = "";
}

document.querySelector("#composer").addEventListener("submit", (event) => {
  event.preventDefault();
  send(questionEl.value);
});

questionEl.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    send(questionEl.value);
  }
});

for (const button of document.querySelectorAll("#starters button")) {
  button.addEventListener("click", () => send(button.dataset.q));
}

window.frame.onAsk(showPage);
