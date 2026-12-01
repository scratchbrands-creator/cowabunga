console.log("cow-action-preload");
try {
  const { webFrame } = require("electron");
  const uuidPatch = `(() => {
    if (!self.crypto || typeof self.crypto.randomUUID !== "function" || self.crypto.__cow) return;
    const orig = self.crypto.randomUUID.bind(self.crypto);
    self.crypto.randomUUID = function () {
      const id = orig();
      const chars = id.split("");
      if (chars[19] === "8") chars[19] = "a";
      else if (chars[19] === "9") chars[19] = "b";
      return chars.join("");
    };
    self.crypto.__cow = 1;
  })();`;
  if (typeof webFrame.executeJavaScriptInIsolatedWorld === "function") {
    for (let world = 0; world < 10; world += 1) {
      try { webFrame.executeJavaScriptInIsolatedWorld(world, [{ code: uuidPatch }]); } catch (err) {}
    }
  }
} catch (err) {
  console.log("cow-uuid-err " + err);
}
try {
  const { webFrame } = require("electron");
  const code = `(() => {
    if (location.protocol !== "chrome-extension:") return;
    const chromeApi = window.chrome = window.chrome || {};
    const nop = function () {};
    const event = function () {
      return { addListener: nop, removeListener: nop, hasListener: function () { return false; }, hasListeners: function () { return false; } };
    };
    const soft = function (obj) {
      const target = obj && typeof obj === "object" ? obj : {};
      return new Proxy(target, {
        get: function (current, key) {
          if (typeof key !== "string") return current[key];
          if (current[key] != null) return current[key];
          const value = key.indexOf("on") === 0 ? event() : nop;
          try { current[key] = value; } catch (err) {}
          return current[key] == null ? value : current[key];
        }
      });
    };
    for (const name of ["browserAction", "contextMenus", "alarms", "webNavigation", "windows"]) {
      chromeApi[name] = soft(chromeApi[name]);
    }
    if (chromeApi.tabs == null) chromeApi.tabs = {};
    for (const name of ["onActivated", "onUpdated", "onRemoved", "onCreated", "onReplaced"]) {
      if (chromeApi.tabs[name] == null) {
        try { chromeApi.tabs[name] = event(); } catch (err) {}
      }
    }
    const setting = function () { return { clear: nop, get: nop, set: nop }; };
    chromeApi.privacy = chromeApi.privacy && typeof chromeApi.privacy === "object" ? chromeApi.privacy : {};
    chromeApi.privacy.network = chromeApi.privacy.network || {};
    chromeApi.privacy.network.networkPredictionEnabled = chromeApi.privacy.network.networkPredictionEnabled || setting();
    chromeApi.privacy.network.webRTCIPHandlingPolicy = chromeApi.privacy.network.webRTCIPHandlingPolicy || setting();
    chromeApi.privacy.websites = chromeApi.privacy.websites || {};
    chromeApi.privacy.websites.hyperlinkAuditingEnabled = chromeApi.privacy.websites.hyperlinkAuditingEnabled || setting();
    window.__cowPage = 1;
    console.log("cow-action-stub");
  })();`;
  webFrame.executeJavaScript(code);
} catch (err) {
  console.log("cow-action-err " + err);
}
