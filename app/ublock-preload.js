(function () {
  const runtime = (window.chrome && window.chrome.runtime) || (window.browser && window.browser.runtime);
  if (!runtime || typeof runtime.connect !== "function" || runtime.__cow) return;
  runtime.__cow = true;
  const connect = runtime.connect.bind(runtime);
  runtime.connect = function () {
    const port = connect.apply(runtime, arguments);
    if (!port || !port.onMessage || typeof port.onMessage.addListener !== "function") return port;
    const add = port.onMessage.addListener.bind(port.onMessage);
    port.onMessage.addListener = function (listener) {
      return add(function (details) {
        try {
          const msg = details && details.msg;
          console.log("cow-msg " + JSON.stringify({
            top: details && Object.keys(details),
            msgId: details && details.msgId,
            kind: msg === null ? "null" : typeof msg,
            msgKeys: msg && typeof msg === "object" ? Object.keys(msg).slice(0, 24) : undefined,
            pageHostname: msg && msg.pageHostname,
            cname: msg && msg.cnameMap,
          }));
          repair(details);
        } catch (err) { console.log("cow-repair " + err); }
        return listener.apply(this, arguments);
      });
    };
    return port;
  };

  function repair(details) {
    const msg = details && details.msg;
    if (!msg || typeof msg !== "object") return;
    if (Array.isArray(msg.cnameMap)) {
      msg.cnameMap = msg.cnameMap.filter((pair) => {
        return Array.isArray(pair) && typeof pair[0] === "string" && pair[0] && typeof pair[1] === "string" && pair[1];
      });
    }
    if (msg.hostnameDict && typeof msg.hostnameDict === "object") {
      for (const key of Object.keys(msg.hostnameDict)) {
        const entry = msg.hostnameDict[key];
        if (!entry || typeof entry !== "object") {
          msg.hostnameDict[key] = { domain: key, counts: emptyCounts() };
          continue;
        }
        if (typeof entry.domain !== "string" || !entry.domain) entry.domain = key;
        if (!entry.counts) entry.counts = emptyCounts();
      }
    }
    if (msg.pageHostname) {
      console.log("cow-data " + JSON.stringify({
        pageHostname: msg.pageHostname,
        pageURL: msg.pageURL,
        cname: msg.cnameMap,
        hosts: Object.keys(msg.hostnameDict || {}).slice(0, 12),
      }));
    }
  }

  function emptyCounts() {
    return {
      blocked: { any: 0, frame: 0, script: 0 },
      allowed: { any: 0, frame: 0, script: 0 },
    };
  }
})();
