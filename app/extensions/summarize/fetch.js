async function askModel(message) {
  const init = {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-House-Local": "summarize" },
    body: JSON.stringify({
      model: message.model,
      prompt: message.prompt,
      stream: false,
      keep_alive: -1,
      options: { temperature: 0.2, num_predict: message.numPredict },
    }),
  };
  let response;
  try {
    response = await fetch(message.url, Object.assign({ targetAddressSpace: "local" }, init));
  } catch (err) {
    response = await fetch(message.url, init);
  }
  if (!response.ok) return { ok: false, error: "The local model did not answer." };
  const data = await response.json();
  const text = String(data.response || data.thinking || "").trim();
  if (!text) return { ok: false, error: "The local model returned an empty summary." };
  return { ok: true, text };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.summarizeFetch || sender.id !== chrome.runtime.id) return false;
  if (message.type === "ping") {
    sendResponse({ pong: true });
    return false;
  }
  askModel(message).then(sendResponse).catch(() => sendResponse({ ok: false, error: "The local model did not answer." }));
  return true;
});
