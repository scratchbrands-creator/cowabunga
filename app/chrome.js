const urlEl = document.querySelector("#url");
const swapEl = document.querySelector("#swap");
const placeEl = document.querySelector("#place");

function renderTabs(list) {
  const row = document.querySelector("#tabs");
  const items = Array.isArray(list) ? list : [];
  const key = items.map((item) => item.id + ":" + item.title + ":" + (item.active ? "1" : "0")).join("|");
  if (row.dataset.key === key) return;
  row.dataset.key = key;
  row.replaceChildren();
  for (const item of items) {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "tab" + (item.active ? " active" : "");
    tab.title = item.title || "New tab";
    const label = document.createElement("span");
    label.textContent = item.title || "New tab";
    const close = document.createElement("span");
    close.className = "close";
    close.textContent = "×";
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      window.frame.tab("close", item.id);
    });
    tab.appendChild(label);
    tab.appendChild(close);
    tab.addEventListener("click", () => window.frame.tab("select", item.id));
    tab.addEventListener("auxclick", (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      window.frame.tab("close", item.id);
    });
    row.appendChild(tab);
  }
  const add = document.createElement("button");
  add.id = "tab-new";
  add.type = "button";
  add.className = "tab new";
  add.title = "New tab";
  add.textContent = "+";
  add.addEventListener("click", () => window.frame.tab("new"));
  row.appendChild(add);
}

function renderPlaces(state) {
  const items = Array.isArray(state.places) ? state.places.slice() : [];
  if (state.place && !items.some((item) => item.id === state.place)) {
    items.push({ id: state.place, name: state.place });
  }
  const key = items.map((item) => item.id).join("|");
  if (placeEl.dataset.key !== key) {
    placeEl.dataset.key = key;
    placeEl.replaceChildren();
    for (const item of items) {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.name;
      placeEl.appendChild(option);
    }
  }
  if (document.activeElement !== placeEl && state.place) placeEl.value = state.place;
  placeEl.title = state.placeNote || "Location";
}

function renderBookmarks(list) {
  const row = document.querySelector("#bookmark-list");
  const items = Array.isArray(list) ? list : [];
  const key = items.map((item) => item.id + ":" + item.title).join("|");
  if (row.dataset.key === key) return;
  row.dataset.key = key;
  row.replaceChildren();
  for (const item of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mark";
    button.textContent = item.title || item.url;
    button.title = item.url;
    button.addEventListener("click", () => window.frame.go(item.url));
    row.appendChild(button);
  }
}

function show(state) {
  renderTabs(state.tabs);
  renderPlaces(state);
  renderBookmarks(state.bookmarks);
  document.body.classList.toggle("private", state.mode === "private");
  if (document.activeElement !== urlEl && state.url) urlEl.value = state.url;
  swapEl.disabled = state.mode === "private" || state.swapping;
  swapEl.textContent = state.swapping ? "Opening private…" : (state.mode === "private" ? "Private" : "Make private");
  swapEl.title = state.error || "";
}

document.body.addEventListener("mousedown", (event) => {
  if (event.button !== 0) return;
  if (event.target.closest("button, input, form, a")) return;
  window.frame.drag("start");
  const move = () => window.frame.drag("move");
  const up = () => {
    window.frame.drag("end");
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
});

placeEl.addEventListener("change", () => window.frame.place(placeEl.value));

document.querySelector("#nav").addEventListener("submit", (event) => {
  event.preventDefault();
  window.frame.go(urlEl.value);
});

urlEl.addEventListener("click", () => {
  const url = urlEl.value.trim();
  if (!url) return;
  window.frame.copy(url);
  urlEl.select();
});

swapEl.addEventListener("click", () => window.frame.swap());
document.querySelector("#bookmark-add").addEventListener("click", () => window.frame.bookmark("current"));
document.querySelector("#bookmark-catalog").addEventListener("click", () => window.frame.bookmark("catalog"));
document.querySelector("#tabs").addEventListener("dblclick", (event) => {
  if (event.target.closest("button")) return;
  window.frame.window("max");
});
window.frame.onState(show);
