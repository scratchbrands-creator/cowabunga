const ICONS = {
  ublock: '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M16 3.2c5 0 8.6 3.5 8.6 8.4 0 2.7-1.2 4.8-2.8 6.1v2.4c0 .8-.6 1.4-1.4 1.4h-1.1v2.2h-2v-2.2h-2.6v2.2h-2v-2.2h-1.1c-.8 0-1.4-.6-1.4-1.4v-2.4c-1.6-1.3-2.8-3.4-2.8-6.1C7.4 6.7 11 3.2 16 3.2zM12.6 11.2a1.55 1.55 0 1 1 0 .1zM19.4 11.2a1.55 1.55 0 1 1 0 .1zM13.2 16.2h5.6l-.7 1.5h-4.2z"/><path fill="currentColor" d="M3.4 24.6 12.6 27.8 11.2 30.4 2 27.2zM28.6 24.6 19.4 27.8 20.8 30.4 30 27.2z"/></svg>',
};

function renderExtensions(list) {
  const row = document.querySelector("#extensions");
  const items = Array.isArray(list) ? list : [];
  const key = items.map((item) => item.id + ":" + (item.key || "")).join("|");
  if (row.dataset.key === key) return;
  row.dataset.key = key;
  row.replaceChildren();
  for (const item of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.title = item.name;
    button.setAttribute("aria-label", item.name);
    button.addEventListener("click", () => window.frame.popup(item.id));
    if (ICONS[item.key]) {
      button.className = "ext";
      button.innerHTML = ICONS[item.key];
    } else if (item.icon) {
      button.className = "ext";
      const img = document.createElement("img");
      img.alt = "";
      img.src = item.icon;
      button.appendChild(img);
    } else {
      button.className = "ext word";
      button.textContent = String(item.name || "Ext").slice(0, 8);
    }
    row.appendChild(button);
  }
}

function show(state) {
  renderExtensions(state.extensions);
  document.body.classList.toggle("private", state.mode === "private");
  const ask = document.querySelector("#ask");
  ask.setAttribute("aria-pressed", state.ask ? "true" : "false");
  const load = document.querySelector("#load");
  if (state.extensionNote) load.title = state.extensionNote;
}

document.body.addEventListener("mouseenter", () => window.frame.rail(true));
document.body.addEventListener("mouseleave", () => window.frame.rail(false));

document.querySelector("#ask").title = "Ask about this page";
document.querySelector("#ask").addEventListener("click", () => window.frame.ask());
document.querySelector("#marks").addEventListener("click", () => window.frame.home());
document.querySelector("#marks").title = "Linkman bookmarks";
const loadEl = document.querySelector("#load");
loadEl.title = "Load an extension folder";
loadEl.addEventListener("click", () => window.frame.extensionLoad());
window.frame.onState(show);
