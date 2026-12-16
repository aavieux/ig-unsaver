// Runs in Instagram's own page context (MAIN world).
//
// Instagram no longer has a public save/unsave URL; the site sends a GraphQL
// mutation whose id (doc_id) changes over time. Rather than hard-coding it, we
// watch Instagram's own requests:
//   1. Every GraphQL POST refreshes our copy of the session tokens (fb_dtsg, lsd, ...).
//   2. When you click Instagram's own bookmark once, we learn the save/unsave
//      mutation (doc_id + variables shape) and store it in localStorage.
//   3. The grid buttons ask us (via postMessage) to replay that mutation for another post.
(() => {
  "use strict";
  if (window.__iguInjected) return;
  window.__iguInjected = true;

  const LS_TEMPLATES = "igu:mutations"; // { save: tpl, unsave: tpl }
  const TAG = "[IG Unsaver]";
  const origFetch = window.fetch.bind(window);

  let latest = null; // { url, headers, params } from the most recent GraphQL POST

  const isGraphql = (url) => /\/(api\/)?graphql(\/query)?\/?(\?|$)/.test(String(url));

  function bodyToParams(body) {
    try {
      if (typeof body === "string") return new URLSearchParams(body);
      if (body instanceof URLSearchParams) return new URLSearchParams(body);
      if (body instanceof FormData) {
        const p = new URLSearchParams();
        for (const [k, v] of body.entries()) if (typeof v === "string") p.append(k, v);
        return p;
      }
    } catch {}
    return null;
  }

  function loadTemplates() {
    try { return JSON.parse(localStorage.getItem(LS_TEMPLATES)) || {}; } catch { return {}; }
  }

  // Find the variable path holding the media id (e.g. "media_id": "3456..._123").
  function findMediaIdPath(obj, path = []) {
    if (obj && typeof obj === "object") {
      const keys = Object.keys(obj);
      // Prefer keys that look like a media id key.
      keys.sort((a, b) => Number(/media/i.test(b)) - Number(/media/i.test(a)));
      for (const k of keys) {
        const v = obj[k];
        if ((typeof v === "string" || typeof v === "number") && /^\d{10,}(_\d+)?$/.test(String(v))) {
          return [...path, k];
        }
        const sub = findMediaIdPath(v, [...path, k]);
        if (sub) return sub;
      }
    }
    return null;
  }

  function observe(url, headers, body) {
    if (!isGraphql(url)) return;
    const params = bodyToParams(body);
    if (!params) return;
    latest = { url: String(url), headers: { ...headers }, params: params.toString() };

    const name = params.get("fb_api_req_friendly_name") || headers["x-fb-friendly-name"] || "(unnamed)";
    const varsRaw = params.get("variables") || "";
    console.debug(TAG, "saw graphql", name, varsRaw.slice(0, 200));
    window.postMessage({ source: "igu-inject", type: "seen", name }, location.origin);

    // e.g. usePolarisSaveMediaMutation / usePolarisUnsaveMediaMutation / ...SaveToCollection...
    if (!/save|bookmark/i.test(name) || /query$/i.test(name) || !params.get("doc_id")) return;

    let variables;
    try { variables = JSON.parse(varsRaw || "{}"); } catch { return; }
    const mediaPath = findMediaIdPath(variables);
    if (!mediaPath) {
      console.warn(TAG, "Saw", name, "but could not find media id in variables", variables);
      window.postMessage({ source: "igu-inject", type: "seen", name: name + " (no media id!)" }, location.origin);
      return;
    }
    const action = /unsave|remove|delete/i.test(name) ? "unsave" : "save";
    const templates = loadTemplates();
    templates[action] = { name, docId: params.get("doc_id"), variables, mediaPath, url: String(url) };
    localStorage.setItem(LS_TEMPLATES, JSON.stringify(templates));
    console.info(TAG, `Learned the "${action}" request (${name}, doc_id ${params.get("doc_id")}).`);
    window.postMessage({ source: "igu-inject", type: "learned", action }, location.origin);
  }

  // ---- Hook fetch ----
  window.fetch = function (input, init = {}) {
    try {
      const url = typeof input === "string" ? input : input?.url;
      if ((init.method || input?.method || "GET").toUpperCase() === "POST") {
        const h = {};
        new Headers(init.headers || input?.headers || {}).forEach((v, k) => (h[k] = v));
        observe(url, h, init.body);
      }
    } catch {}
    return origFetch(input, init);
  };

  // ---- Hook XHR (Instagram's GraphQL client uses XHR) ----
  const XO = XMLHttpRequest.prototype.open;
  const XS = XMLHttpRequest.prototype.send;
  const XH = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__igu = { method: String(method).toUpperCase(), url, headers: {} };
    return XO.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    if (this.__igu) this.__igu.headers[String(k).toLowerCase()] = v;
    return XH.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    try {
      if (this.__igu?.method === "POST") observe(this.__igu.url, this.__igu.headers, body);
    } catch {}
    return XS.apply(this, arguments);
  };

  // ---- Replay a learned mutation for another post ----
  function setPath(obj, path, value) {
    let o = obj;
    for (let i = 0; i < path.length - 1; i++) o = o[path[i]];
    o[path[path.length - 1]] = value;
  }

  function freshToken(re) {
    for (const s of document.querySelectorAll("script")) {
      const m = s.textContent.match(re);
      if (m) return m[1];
    }
    return null;
  }

  async function mutate(mediaPk, action) {
    const tpl = loadTemplates()[action];
    if (!tpl) {
      throw new Error(`"${action}" request not learned yet`);
    }

    // Session params: from the most recent GraphQL request the page made, else page HTML.
    const params = new URLSearchParams(latest?.params || "");
    const headers = { ...(latest?.headers || {}) };
    if (!params.get("fb_dtsg")) {
      const dtsg = freshToken(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/);
      if (dtsg) params.set("fb_dtsg", dtsg);
    }
    if (!params.get("lsd")) {
      const lsd = freshToken(/"LSD",\[\],\{"token":"([^"]+)"/);
      if (lsd) { params.set("lsd", lsd); headers["x-fb-lsd"] = lsd; }
    }
    const csrf = document.cookie.match(/(?:^|; )csrftoken=([^;]*)/)?.[1];
    if (csrf) headers["x-csrftoken"] = decodeURIComponent(csrf);
    if (!params.get("fb_dtsg")) throw new Error("No session token yet — scroll a bit or reload the page and try again.");

    const vars = JSON.parse(JSON.stringify(tpl.variables));
    // Original may be "pk" or "pk_ownerId"; we only know pk, which Instagram accepts.
    setPath(vars, tpl.mediaPath, typeof path(vars, tpl.mediaPath) === "number" ? Number(mediaPk) : mediaPk);

    params.set("fb_api_req_friendly_name", tpl.name);
    params.set("doc_id", tpl.docId);
    params.set("variables", JSON.stringify(vars));
    params.set("fb_api_caller_class", "RelayModern");
    params.set("server_timestamps", "true");
    headers["content-type"] = "application/x-www-form-urlencoded";
    headers["x-fb-friendly-name"] = tpl.name;

    const res = await origFetch(tpl.url || "/graphql/query", {
      method: "POST",
      headers,
      body: params.toString(),
      credentials: "include",
      redirect: "error",
    });
    const text = (await res.text()).replace(/^for \(;;\);/, "");
    let data = null;
    try { data = JSON.parse(text); } catch {}
    console.debug(TAG, action, mediaPk, res.status, data ?? text.slice(0, 200));
    if (!res.ok || !data) throw new Error(`HTTP ${res.status}: ${text.slice(0, 150)}`);
    if (data.errors?.length) throw new Error("Instagram error: " + JSON.stringify(data.errors).slice(0, 300));
    if (data.status && data.status !== "ok") throw new Error("Instagram status: " + JSON.stringify(data).slice(0, 300));
    if (!data.data || Object.values(data.data).every((v) => v == null)) {
      throw new Error("Empty response: " + JSON.stringify(data).slice(0, 300));
    }
    return data;
  }

  function path(obj, p) {
    return p.reduce((o, k) => (o == null ? o : o[k]), obj);
  }

  window.addEventListener("message", async (e) => {
    if (e.source !== window || e.data?.source !== "igu-content" || e.data.type !== "mutate") return;
    const { id, mediaPk, action } = e.data;
    try {
      await mutate(mediaPk, action);
      window.postMessage({ source: "igu-inject", type: "result", id, ok: true }, location.origin);
    } catch (err) {
      window.postMessage({ source: "igu-inject", type: "result", id, ok: false, error: err.message }, location.origin);
    }
  });
})();
