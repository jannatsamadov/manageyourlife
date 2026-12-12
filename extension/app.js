// On the MYL app's own pages (#212): tells the app that the extension is installed and who is signed in to it, and
// passes the app's one-time sign-in code to the background, so Settings → Browser extension → "Connect" signs the
// extension in without a password. Only messages from this same page are taken; nothing on the page is read.
(() => {
  if (window.__mylApp) return;
  window.__mylApp = true;
  const ORIGIN = location.origin;
  const post = (data) => window.postMessage({ source: "myl-ext", ...data }, ORIGIN);
  const ask = (msg) => chrome.runtime.sendMessage(msg).catch((e) => ({ error: String(e?.message || e) }));

  const hello = async () => {
    const me = await ask({ type: "me" });
    post({ type: "hello", version: chrome.runtime.getManifest().version, email: me?.email || null });
  };

  window.addEventListener("message", async (e) => {
    if (e.source !== window || e.origin !== ORIGIN || e.data?.source !== "myl-app") return;
    if (e.data.type === "ping") hello();
    else if (e.data.type === "signin" && typeof e.data.token_hash === "string") {
      const r = await ask({ type: "signin-link", token_hash: e.data.token_hash });
      post({ type: "signed-in", email: r?.email || null, error: r?.error || null });
    } else if (e.data.type === "signout") {
      await ask({ type: "signout" });
      hello();
    }
  });
  hello();
})();
