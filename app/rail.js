const ICONS = {
  ublock: '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M16 3.2c5 0 8.6 3.5 8.6 8.4 0 2.7-1.2 4.8-2.8 6.1v2.4c0 .8-.6 1.4-1.4 1.4h-1.1v2.2h-2v-2.2h-2.6v2.2h-2v-2.2h-1.1c-.8 0-1.4-.6-1.4-1.4v-2.4c-1.6-1.3-2.8-3.4-2.8-6.1C7.4 6.7 11 3.2 16 3.2zM12.6 11.2a1.55 1.55 0 1 1 0 .1zM19.4 11.2a1.55 1.55 0 1 1 0 .1zM13.2 16.2h5.6l-.7 1.5h-4.2z"/><path fill="currentColor" d="M3.4 24.6 12.6 27.8 11.2 30.4 2 27.2zM28.6 24.6 19.4 27.8 20.8 30.4 30 27.2z"/></svg>',
  "page-layer": '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M3 5h26v5.2H3zm0 8.4h26v5.2H3zm0 8.4h26V27H3zM14.2 5h3.6V27h-3.6z"/></svg>',
  shelf: '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M3 13h26v2.2H3zm0 12.2h26V28H3zM5 5h3.2v8H5zm4.4 2.2h3v5.8h-3zm4.4-2.6h2.6V13h-2.6zm4 2.4H22V13h-4.2zM5 16.4h4.2V25H5zm5.4 1.4h3V25h-3zm4.4-1.6h2.6V25h-2.6zM19 18.2h4.4V25H19z"/></svg>',
  "site-zoom": '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="13.2" cy="13.2" r="7.2" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M18.6 18.6 27 27" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>',
  "vault-clip": '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M20.6 8.2 12.2 16.6a3.8 3.8 0 1 0 5.4 5.4l7.8-7.8a5.6 5.6 0 0 0-7.9-7.9L8.4 15.4a6.8 6.8 0 0 0 9.6 9.6l5.8-5.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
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
    if (item.key === "prompt-shelf") {
      button.className = "ext word";
      button.textContent = "Prompt";
    } else if (ICONS[item.key]) {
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
