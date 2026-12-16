// Stand-in for the extension APIs and Instagram's endpoints, so the real
// content.js / options.js can run on a local demo page for the README screenshots.
// No network access, no Instagram account: every response is fake.
(() => {
  const scene = new URLSearchParams(location.search).get("scene");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Fake post owners and media per shortcode (filled in by saved.html).
  window.IGU_DEMO = { posts: {}, scene };

  // Per-shortcode download behaviour for the progress scene.
  const downloadPlan = (code) => (window.IGU_DEMO.posts[code] || {}).plan || "ok";

  const listeners = [];
  let settings = { showProgress: scene === "progress" || !scene };

  window.chrome = {
    runtime: {
      getManifest: () => ({ version: "1.1.1", version_name: "1.1.1" }),
      onMessage: { addListener: (fn) => listeners.push(fn) },
      async sendMessage(msg) {
        switch (msg?.type) {
          case "igu-whoami": return null;
          case "igu-badge": return { ok: true };
          case "igu-native": await sleep(400); return { ok: true };
          case "igu-download": {
            const code = msg.files[0].name.split("_").slice(1).join("_").replace(/(_\d+)?\.\w+$/, "");
            const plan = downloadPlan(code);
            await sleep(500);
            if (plan === "hang") await new Promise(() => {});
            if (plan === "fail") return { ok: false, failed: 1, total: msg.files.length, error: "NETWORK_FAILED" };
            return { ok: true };
          }
        }
        return { ok: true };
      },
    },
    storage: {
      sync: {
        get: async () => ({ settings }),
        set: async (v) => { settings = { ...settings, ...v.settings }; },
      },
      onChanged: { addListener() {} },
    },
    downloads: { showDefaultFolder() {} },
    tabs: { create() {} },
  };

  // Lets scenes.js trigger the toolbar-icon click (select mode).
  window.IGU_DEMO.sendToContent = (msg) =>
    listeners.forEach((fn) => fn(msg, {}, () => {}));

  // inject.js stand-in: answer save/unsave requests as successful.
  window.addEventListener("message", (e) => {
    if (e.data?.source !== "igu-content") return;
    setTimeout(() => window.postMessage({ source: "igu-inject", type: "result", id: e.data.id, ok: true }, location.origin), 300);
  });

  // Instagram media-info endpoint stand-in.
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opts) => {
    const u = String(url);
    if (!u.startsWith("/api/v1/media/") && !u.includes("__a=1")) return realFetch(url, opts);
    await sleep(150);
    const code = Object.keys(window.IGU_DEMO.posts).find((c) => window.IGU_DEMO.posts[c].mediaId === u.split("/")[4]);
    const p = window.IGU_DEMO.posts[code] || { user: "demo", photos: 1, videos: 0 };
    const node = (video) => ({
      image_versions2: { candidates: [{ url: `https://example.invalid/${code}.jpg`, width: 1080, height: 1350 }] },
      ...(video ? { video_versions: [{ url: `https://example.invalid/${code}.mp4`, width: 1080, height: 1920 }] } : {}),
    });
    const nodes = [...Array(p.photos).fill(false), ...Array(p.videos).fill(true)].map(node);
    const item = { user: { username: p.user }, ...(nodes.length > 1 ? { carousel_media: nodes } : nodes[0]) };
    return new Response(JSON.stringify({ items: [item] }), { headers: { "content-type": "application/json" } });
  };
})();
