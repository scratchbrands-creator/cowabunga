const { ipcRenderer } = require("electron");

function watch() {
  const root = document.documentElement;
  if (!root) return;
  const pending = new Set();
  const take = (node) => {
    if (!node || node.nodeType !== 1 || !node.dataset || !node.dataset.cowDigest || pending.has(node)) return;
    pending.add(node);
    let body = null;
    try { body = JSON.parse(node.textContent || ""); } catch (err) { body = null; }
    const id = node.dataset.cowDigest;
    ipcRenderer.invoke("cow-digest", body).then((result) => {
      const reply = document.createElement("div");
      reply.dataset.cowDigestReply = id;
      reply.hidden = true;
      reply.textContent = JSON.stringify(result || { ok: false, error: "The local model did not answer." });
      root.appendChild(reply);
    }).catch(() => {});
  };
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) take(node);
    }
  }).observe(root, { childList: true, subtree: true });
}

if (document.documentElement) watch();
else document.addEventListener("DOMContentLoaded", watch);
