(function () {
  console.log("cow-preload");
  function install() {
    const runtime = (window.chrome && window.chrome.runtime) || (window.browser && window.browser.runtime);
    if (!runtime || typeof runtime.connect !== "function" || runtime.__cow) return !!runtime && runtime.__cow;
    runtime.__cow = true;
    const connect = runtime.connect.bind(runtime);
    runtime.connect = function () {
      const port = connect.apply(runtime, arguments);
      if (!port || !port.onMessage || typeof port.onMessage.addListener !== "function") {
        console.log("cow-noport");
        return port;
      }
      port.onMessage.addListener(function (details) {
        try { repair(details); } catch (err) { console.log("cow-repair " + err); }
      });
      if (port.onDisconnect && port.onDisconnect.addListener) {
        port.onDisconnect.addListener(function () {
          const err = runtime.lastError && runtime.lastError.message;
          console.log("cow-disconnect " + (err || ""));
        });
      }
      console.log("cow-port");
      return port;
    };
    console.log("cow-hooked");
    try {
      runtime.sendMessage({ cow: 1, ping: true }, function (response) {
        const err = runtime.lastError && runtime.lastError.message;
        console.log("cow-send " + (err || "ok") + " " + JSON.stringify(response));
      });
    } catch (err) {
      console.log("cow-send-throw " + err);
    }
    return true;
  }

  function emptyCounts() {
    return {
      blocked: { any: 0, frame: 0, script: 0 },
      allowed: { any: 0, frame: 0, script: 0 },
    };
  }

  function repair(details) {
    const msg = details && details.msg;
    console.log("cow-msg " + JSON.stringify({
      top: details && typeof details === "object" ? Object.keys(details) : typeof details,
      msgId: details && details.msgId,
      kind: msg === null ? "null" : typeof msg,
      pageHostname: msg && msg.pageHostname,
      pageURL: msg && msg.pageURL,
      cname: msg && msg.cnameMap,
      hosts: msg && msg.hostnameDict && Object.keys(msg.hostnameDict).slice(0, 8),
    }));
    if (!details || typeof details !== "object") return;
    if (details.msgId !== undefined && details.msg === undefined) details.msg = null;
    if (!msg || typeof msg !== "object") return;
    if (Array.isArray(msg.cnameMap)) {
      msg.cnameMap = msg.cnameMap.filter((pair) => Array.isArray(pair) && typeof pair[0] === "string" && pair[0] && typeof pair[1] === "string" && pair[1]);
    }
    const dict = msg.hostnameDict;
    if (!dict || typeof dict !== "object") return;
    for (const key of Object.keys(dict)) {
      const entry = dict[key];
      if (!entry || typeof entry !== "object") {
        dict[key] = { domain: key, counts: emptyCounts() };
        continue;
      }
      if (typeof entry.domain !== "string" || !entry.domain) entry.domain = key;
      if (!entry.counts) entry.counts = emptyCounts();
    }
  }

  if (install()) return;
  let current = window.chrome;
  try {
    Object.defineProperty(window, "chrome", {
      configurable: true,
      enumerable: true,
      get: function () { return current; },
      set: function (value) { current = value; install(); },
    });
  } catch (err) {}
  queueMicrotask(install);
})();

(function () {
  const style = document.createElement("style");
  style.textContent = "html#uBO-popup-panel{width:100%!important;height:100%!important;min-height:100%!important;display:flex!important;align-items:center!important;justify-content:center!important}html#uBO-popup-panel body{margin:0 auto!important;height:auto!important;width:max-content!important;max-width:100%!important;flex:0 0 auto!important}html#uBO-popup-panel #panes{flex-direction:column!important;align-items:center!important;width:max-content!important;max-width:100%!important}html#uBO-popup-panel #main{margin-left:auto!important;margin-right:auto!important}";
  function mount() {
    (document.head || document.documentElement).appendChild(style);
  }
  if (document.head) mount();
  else document.addEventListener("DOMContentLoaded", mount);

  document.addEventListener("click", (event) => {
    const link = event.target && event.target.closest && event.target.closest("a[href]");
    if (!link) return;
    const href = link.getAttribute("href") || "";
    if (!href || href.startsWith("#")) return;
    let url = "";
    try { url = new URL(href, location.href).toString(); } catch (err) { return; }
    if (!url.startsWith("chrome-extension:")) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    try { require("electron").ipcRenderer.send("popup-open", url); } catch (err) {}
  }, true);

  function hook() {
    const messaging = window.vAPI && window.vAPI.messaging;
    if (!messaging || typeof messaging.send !== "function" || messaging.__cowScope) return !!(messaging && messaging.__cowScope);
    const send = messaging.send.bind(messaging);
    messaging.send = function (channel, message) {
      if (message && message.what === "toggleTrustedStatus") {
        message.scope = "page";
        window.__cowSwitch = { scope: message.scope, url: message.url || "" };
      }
      return send(channel, message);
    };
    messaging.__cowScope = true;
    return true;
  }
  const timer = setInterval(() => { if (hook()) clearInterval(timer); }, 50);
  setTimeout(() => clearInterval(timer), 8000);

  function centerPanel() {
    const root = document.documentElement;
    if (!root) return;
    if (root.classList.contains("portrait") && !root.classList.contains("desktop")) return;
    root.classList.add("portrait");
    root.classList.remove("desktop");
  }
  function reportFit() {
    centerPanel();
    const panes = document.querySelector("#panes") || document.querySelector("#main");
    if (!panes) return;
    const rect = panes.getBoundingClientRect();
    const w = Math.max(rect.width, panes.scrollWidth);
    const h = Math.max(rect.height, panes.scrollHeight);
    if (w < 40 || h < 40) return;
    try {
      require("electron").ipcRenderer.send("popup-fit", { w: Math.ceil(w), h: Math.ceil(h) });
    } catch (err) {}
  }
  const watch = new MutationObserver(reportFit);
  function armFit() {
    if (!document.body) return;
    watch.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    reportFit();
    let ticks = 0;
    const pulse = setInterval(() => {
      ticks += 1;
      reportFit();
      if (ticks > 12) clearInterval(pulse);
    }, 200);
  }
  if (document.body) armFit();
  else document.addEventListener("DOMContentLoaded", armFit);
})();
