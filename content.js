(() => {
  "use strict";

  const IG_APP_ID = "936619743392459"; // Instagram web app id, sent by instagram.com itself
  const POST_LINK_SELECTOR = 'a[href*="/p/"], a[href*="/reel/"], a[href*="/tv/"]';

  // shortcode -> true (saved) / false (unsaved). Survives Instagram re-rendering
  // the grid while scrolling; cleared on page reload, at which point unsaved
  // posts simply aren't in the Saved list anymore.
  const state = new Map();

  const ICON_FILLED =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20 22a1 1 0 0 1-.69-.27L12 14.82l-7.31 6.91A1 1 0 0 1 3 21V3a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1Z"/></svg>';
  const ICON_OUTLINE =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" points="20 21 12 13.44 4 21 4 3 20 3 20 21"/></svg>';

  const ICON_DOWNLOAD =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 3v12m0 0-5-5m5 5 5-5M4 17v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>';
  const ICON_CHECK =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

  const isSavedPage = () => /^\/[^/]+\/saved(\/|$)/.test(location.pathname);

  function shortcodeFromHref(href) {
    const m = href.match(/\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : null;
  }

  // Instagram shortcodes are the numeric media id written in a base64 alphabet.
  // Private-account shortcodes carry an extra suffix; the first 11 chars hold the id.
  function shortcodeToMediaId(shortcode) {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const code = shortcode.length > 11 ? shortcode.slice(0, 11) : shortcode;
    let id = 0n;
    for (const ch of code) {
      const v = alphabet.indexOf(ch);
      if (v < 0) throw new Error("Bad shortcode: " + shortcode);
      id = id * 64n + BigInt(v);
    }
    return id.toString();
  }

  function getCookie(name) {
    const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : "";
  }

  function igHeaders() {
    const headers = {
      "X-CSRFToken": getCookie("csrftoken"),
      "X-IG-App-ID": IG_APP_ID,
      "X-Requested-With": "XMLHttpRequest",
    };
    const claim = sessionStorage.getItem("www-claim-v2");
    if (claim) headers["X-IG-WWW-Claim"] = claim;
    return headers;
  }

  // ---------- Download ----------

  async function fetchMediaItem(shortcode) {
    const mediaId = shortcodeToMediaId(shortcode);
    const urls = [
      `/api/v1/media/${mediaId}/info/`,
      `/p/${shortcode}/?__a=1&__d=dis`,
    ];
    let lastErr;
    for (const url of urls) {
      try {
        const res = await fetch(url, { headers: igHeaders(), credentials: "include" });
        if (!res.ok) { lastErr = new Error(`${url}: HTTP ${res.status}`); continue; }
        const data = await res.json();
        const item = data.items?.[0];
        if (item) return item;
        lastErr = new Error(`${url}: no items in response`);
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr;
  }

  // Pick the best-quality URL for one media node (photo or video).
  function bestUrl(node) {
    if (node.video_versions?.length) {
      const v = [...node.video_versions].sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
      return { url: v.url, isVideo: true };
    }
    const cands = node.image_versions2?.candidates || [];
    if (!cands.length) return null;
    const img = [...cands].sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
    return { url: img.url, isVideo: false };
  }

  function extFor(url, isVideo) {
    try {
      const m = new URL(url).pathname.match(/\.([a-z0-9]{2,5})$/i);
      if (m) return m[1].toLowerCase();
    } catch {}
    return isVideo ? "mp4" : "jpg";
  }

  async function downloadPost(shortcode, step = () => {}) {
    step("Fetching post info…");
    const item = await fetchMediaItem(shortcode);
    const nodes = item.carousel_media?.length ? item.carousel_media : [item];
    const user = (item.user?.username || "instagram").replace(/[^\w.-]/g, "_");
    const files = [];
    nodes.forEach((node, i) => {
      const best = bestUrl(node);
      if (!best) return;
      const suffix = nodes.length > 1 ? `_${i + 1}` : "";
      files.push({
        url: best.url,
        name: `${user}_${shortcode}${suffix}.${extFor(best.url, best.isVideo)}`,
        postDir: `${user}_${shortcode}`,
      });
    });
    if (!files.length) throw new Error("No downloadable media found for " + shortcode);

    const kinds = nodes.map((n) => (n.video_versions?.length ? "video" : "photo"));
    const v = kinds.filter((k) => k === "video").length, ph = kinds.length - v;
    step(`Downloading ${[ph && `${ph} photo${ph > 1 ? "s" : ""}`, v && `${v} video${v > 1 ? "s" : ""}`].filter(Boolean).join(" + ")} from @${user}…`);
    const res = await chrome.runtime.sendMessage({ type: "igu-download", files });
    if (!res?.ok) throw new Error(`Downloads failed: ${res?.failed ?? "?"}/${res?.total ?? files.length}` + (res?.error ? ` (${res.error})` : ""));
    return `${files.length} file${files.length > 1 ? "s" : ""} from @${user}`;
  }

  // ---------- Save / unsave ----------

  async function setSaved(shortcode, save, step = () => {}) {
    const mediaPk = shortcodeToMediaId(shortcode);
    const action = save ? "save" : "unsave";
    step(save ? "Saving…" : "Unsaving…");

    // Fast path: replay Instagram's own save/unsave request (learned automatically
    // by inject.js the first time Instagram's bookmark is clicked, e.g. by the slow path).
    try {
      await callInject({ type: "mutate", mediaPk, action });
      const actual = await readSavedState(shortcode);
      if (actual !== undefined && actual !== save) {
        throw new Error(`replied ok but ${shortcode} is still ${actual ? "saved" : "unsaved"}`);
      }
      return;
    } catch (fastErr) {
      console.info("[IG Unsaver] fast path unavailable, using post tab:", fastErr.message);
      step(`${save ? "Saving" : "Unsaving"} via post tab (a few seconds)…`);
      // Slow path: open the post in a background tab and click Instagram's own bookmark there.
      const res = await chrome.runtime.sendMessage({ type: "igu-native", shortcode, save });
      if (!res?.ok) throw new Error(res?.error || "post tab did not respond");
    }
  }

  // ---------- Helper tab: runs when background.js opened this tab to toggle a post ----------

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitFor(fn, timeoutMs) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(200);
    }
    return null;
  }

  // Instagram's bookmark svg: aria-label "Save"/"Remove", or recognised by its shape
  // (outline polygon = not saved, filled path = saved).
  function nativeState(svg) {
    const label = (svg.getAttribute("aria-label") || svg.querySelector("title")?.textContent || "").trim();
    if (/^remove$/i.test(label)) return true;
    if (/^save$/i.test(label)) return false;
    if (svg.querySelector('path[d^="M20 22a"]')) return true;
    if (svg.querySelector('polygon[points^="20 21 12 13.44"]')) return false;
    return null;
  }

  function findNativeBookmark() {
    for (const svg of document.querySelectorAll("svg")) {
      if (svg.closest(".igu-actions")) continue;
      const s = nativeState(svg);
      if (s === null) continue;
      const el = svg.closest('[role="button"], button') || svg.parentElement;
      return { svg, el, saved: s };
    }
    return null;
  }

  async function runHelper({ save }) {
    const done = (ok, error) => chrome.runtime.sendMessage({ type: "igu-native-done", ok, error });
    try {
      const b = await waitFor(findNativeBookmark, 20000);
      if (!b) return done(false, "Could not find Instagram's bookmark button on the post page");
      if (b.saved !== save) {
        b.el.click();
        const flipped = await waitFor(() => findNativeBookmark()?.saved === save, 10000);
        if (!flipped) return done(false, "Clicked Instagram's bookmark but it did not change");
        await sleep(1500); // let Instagram's request finish before the tab is closed
      }
      done(true);
    } catch (e) {
      done(false, e.message);
    }
  }

  chrome.runtime.sendMessage({ type: "igu-whoami" }).then((task) => {
    if (task) runHelper(task);
  }).catch(() => {});

  let reqSeq = 0;
  const pending = new Map();
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.data?.source !== "igu-inject") return;
    if (e.data.type === "result" && pending.has(e.data.id)) {
      const { resolve, reject } = pending.get(e.data.id);
      pending.delete(e.data.id);
      e.data.ok ? resolve() : reject(new Error(e.data.error));
    } else if (e.data.type === "learned") {
      // A setup-error button can be retried now.
      document.querySelectorAll(".igu-btn.igu-error").forEach((b) => b.classList.remove("igu-error"));
    }
  });

  function callInject(msg) {
    const id = ++reqSeq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      window.postMessage({ source: "igu-content", id, ...msg }, location.origin);
      setTimeout(() => {
        if (pending.delete(id)) reject(new Error("No response from page script — reload the page."));
      }, 20000);
    });
  }

  // true/false from Instagram's own media info; undefined if it can't be determined.
  async function readSavedState(shortcode) {
    try {
      const item = await fetchMediaItem(shortcode);
      return typeof item.has_viewer_saved === "boolean" ? item.has_viewer_saved : undefined;
    } catch {
      return undefined;
    }
  }

  function render(btn, tile, saved) {
    btn.innerHTML = saved ? ICON_FILLED : ICON_OUTLINE;
    btn.title = saved ? "Unsave" : "Save again";
    btn.setAttribute("aria-label", btn.title);
    btn.setAttribute("aria-pressed", String(saved));
    btn.classList.toggle("igu-off", !saved);
    tile.classList.toggle("igu-unsaved-tile", !saved);
  }

  // Swallow every pointer event so Instagram never sees the click and opens the post.
  function swallow(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  function attach(link) {
    const shortcode = shortcodeFromHref(link.getAttribute("href") || "");
    if (!shortcode) return;
    const tile = link.parentElement;
    if (!tile) return;

    const existing = tile.querySelector(":scope > .igu-actions");
    if (existing && existing.dataset.shortcode === shortcode) return;
    if (existing) existing.remove(); // tile was recycled for another post

    if (getComputedStyle(tile).position === "static") tile.style.position = "relative";
    if (!state.has(shortcode)) state.set(shortcode, true);

    const actions = document.createElement("div");
    actions.className = "igu-actions";
    actions.dataset.shortcode = shortcode;
    // Keep Instagram from seeing any pointer events on our buttons (so the post never opens).
    for (const evt of ["pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend"]) {
      actions.addEventListener(evt, (e) => { e.stopPropagation(); e.stopImmediatePropagation(); }, true);
    }

    // Download button
    const dl = document.createElement("button");
    dl.type = "button";
    dl.className = "igu-btn";
    dl.innerHTML = ICON_DOWNLOAD;
    dl.title = "Download";
    dl.setAttribute("aria-label", "Download");
    dl.addEventListener("click", async (e) => {
      swallow(e);
      dl.classList.add("igu-busy");
      dl.classList.remove("igu-error", "igu-done");
      try {
        await runJob("Download", [shortcode], (code, step) => downloadPost(code, step), { throwOnError: true });
        dl.classList.add("igu-done");
        dl.innerHTML = ICON_CHECK;
        dl.title = "Downloaded — click to download again";
        setTimeout(() => {
          dl.classList.remove("igu-done");
          dl.innerHTML = ICON_DOWNLOAD;
        }, 1500);
      } catch (err) {
        console.error("[IG Unsaver]", err);
        dl.classList.add("igu-error");
        dl.title = "Download failed — click to retry";
      } finally {
        dl.classList.remove("igu-busy");
      }
    }, true);

    // Save / unsave button
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "igu-btn igu-save";
    render(btn, tile, state.get(shortcode));

    btn.addEventListener("click", async (e) => {
      swallow(e);
      const next = !state.get(shortcode);
      btn.classList.add("igu-busy");
      btn.classList.remove("igu-error");
      try {
        await runJob(next ? "Save again" : "Unsave", [shortcode], async (code, step) => {
          await setSaved(code, next, step);
          state.set(code, next);
          return next ? "Saved again" : "Unsaved";
        }, { throwOnError: true });
      } catch (err) {
        console.error("[IG Unsaver]", err);
        btn.classList.add("igu-error");
        btn.title = "Failed — click to retry\n" + err.message;
      } finally {
        btn.classList.remove("igu-busy");
        if (!btn.classList.contains("igu-error")) render(btn, tile, state.get(shortcode));
      }
    }, true);

    actions.append(dl, btn);
    tile.appendChild(actions);

    // Selection checkbox (visible only in select mode)
    tile.querySelector(":scope > .igu-check")?.remove();
    const check = document.createElement("div");
    check.className = "igu-check";
    check.innerHTML = ICON_CHECK;
    tile.appendChild(check);
    tile.dataset.iguShortcode = shortcode;
    tile.classList.toggle("igu-selected", selected.has(shortcode));
  }

  // ---------- Select mode + bulk actions ----------

  const selected = new Set();
  let selectMode = false;
  let bulkRunning = false;
  let bulkStatus = "";

  function tileFor(shortcode) {
    return document.querySelector(`[data-igu-shortcode="${CSS.escape(shortcode)}"]`);
  }

  function refreshTile(shortcode) {
    const tile = tileFor(shortcode);
    if (!tile) return;
    const btn = tile.querySelector(":scope > .igu-actions .igu-save");
    if (btn) { btn.classList.remove("igu-error"); render(btn, tile, state.get(shortcode)); }
    tile.classList.toggle("igu-selected", selected.has(shortcode));
  }

  function setSelectMode(on) {
    selectMode = on;
    chrome.runtime.sendMessage({ type: "igu-badge", on }).catch(() => {});
    document.documentElement.classList.toggle("igu-selecting", on);
    if (!on) {
      const codes = [...selected];
      selected.clear();
      codes.forEach(refreshTile);
    }
    updateToolbar();
  }

  function toggleSelected(shortcode) {
    selected.has(shortcode) ? selected.delete(shortcode) : selected.add(shortcode);
    bulkStatus = "";
    refreshTile(shortcode);
    updateToolbar();
  }

  // In select mode, clicking a post selects it instead of opening it.
  // Capture phase on window runs before Instagram's own handlers.
  for (const evt of ["click", "pointerdown", "pointerup", "mousedown", "mouseup"]) {
    window.addEventListener(evt, (e) => {
      if (!selectMode || !isSavedPage()) return;
      if (e.target.closest?.(".igu-actions, .igu-toolbar")) return;
      const tile = e.target.closest?.("[data-igu-shortcode]");
      if (!tile) return;
      swallow(e);
      if (evt === "click") toggleSelected(tile.dataset.iguShortcode);
    }, true);
  }

  async function runBulk(kind) {
    if (bulkRunning || !selected.size) return;
    bulkRunning = true;
    bulkStatus = "";
    updateToolbar();
    const title = { download: "Download", unsave: "Unsave", both: "Download + Unsave" }[kind];

    const total = selected.size;
    let n = 0;
    const job = await runJob(title, [...selected], async (code, step) => {
      const notes = [];
      if (kind === "download" || kind === "both") notes.push(await downloadPost(code, step));
      if (kind === "unsave" || kind === "both") {
        if (state.get(code) === false) notes.push("was already unsaved");
        else { await setSaved(code, false, step); state.set(code, false); notes.push("unsaved"); }
      }
      return notes.join(", ");
    }, {
      onItemStart: () => { bulkStatus = `${title}: ${++n}/${total}…`; updateToolbar(); },
      onItemEnd: (code, ok) => {
        if (ok) selected.delete(code); // done → deselect; failures stay selected for retry
        tileFor(code)?.classList.toggle("igu-failed", !ok);
        refreshTile(code);
      },
    });

    bulkRunning = false;
    const failed = job.items.filter((i) => i.status === "error").length;
    const stopped = job.items.filter((i) => i.status === "stopped").length;
    bulkStatus = `Done: ${job.items.length - failed - stopped} ok` +
      (failed ? `, ${failed} failed (still selected)` : "") + (stopped ? `, ${stopped} stopped` : "");
    updateToolbar();
  }

  // Toggled by clicking the extension's toolbar icon (see background.js).
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "igu-toggle-select") return;
    if (!isSavedPage()) { sendResponse({ ok: false, reason: "not-saved-page" }); return; }
    if (!bulkRunning) setSelectMode(!selectMode);
    sendResponse({ ok: true, on: selectMode });
  });

  function selectAllVisible() {
    document.querySelectorAll("[data-igu-shortcode]").forEach((t) => {
      const code = t.dataset.iguShortcode;
      if (state.get(code) !== false) { selected.add(code); refreshTile(code); }
    });
    bulkStatus = "";
    updateToolbar();
  }

  function clearSelection() {
    const codes = [...selected];
    selected.clear();
    codes.forEach(refreshTile);
    bulkStatus = "";
    updateToolbar();
  }

  function makeBtn(text, cls, onClick, disabled) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.className = "igu-tb-btn " + (cls || "");
    b.disabled = !!disabled;
    b.addEventListener("click", (e) => { swallow(e); onClick(); });
    return b;
  }

  function updateToolbar() {
    let bar = document.querySelector(".igu-toolbar");
    if (!isSavedPage() || (!selectMode && !bar)) {
      bar?.remove();
      if (selectMode) setSelectMode(false);
      return;
    }
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "igu-toolbar";
      document.body.appendChild(bar);
    }
    // Rebuild only when something changed
    const key = [selectMode, selected.size, bulkRunning, bulkStatus].join("|");
    if (bar.dataset.key === key) return;
    bar.dataset.key = key;
    bar.replaceChildren();

    if (!selectMode) {
      bar.remove(); // hidden until toggled from the extension icon
      return;
    }
    const n = selected.size;
    const info = document.createElement("span");
    info.className = "igu-tb-info";
    info.textContent = bulkStatus || (n ? `${n} selected` : "Click posts to select");
    bar.append(
      info,
      makeBtn("Select all visible", "", selectAllVisible, bulkRunning),
      makeBtn("Clear", "", clearSelection, bulkRunning || !n),
      makeBtn("Download", "igu-tb-primary", () => runBulk("download"), bulkRunning || !n),
      makeBtn("Unsave", "igu-tb-danger", () => runBulk("unsave"), bulkRunning || !n),
      makeBtn("Download + Unsave", "igu-tb-danger", () => runBulk("both"), bulkRunning || !n),
      makeBtn("Done", "", () => setSelectMode(false), bulkRunning),
    );
  }

  // ---------- Jobs + progress panel (right side) ----------

  const jobs = [];
  let jobSeq = 0;
  let showProgress = true;
  let panelMinimized = false; // user chose the circle
  let panelForced = false;    // user expanded it although it overlaps the grid
  let hideTimer = null;

  iguGetSettings().then((st) => { showProgress = st.showProgress; });
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.settings?.newValue) { showProgress = ch.settings.newValue.showProgress; renderPanel(); }
  });

  function thumbFor(code) {
    return tileFor(code)?.querySelector("img")?.src || "";
  }

  // Runs `work(code, step)` for each shortcode in order, tracking progress in the panel.
  async function runJob(title, codes, work, opts = {}) {
    const job = {
      id: ++jobSeq, title, cancelled: false, done: 0, startedAt: Date.now(), finishedAt: null,
      items: codes.map((code) => ({ code, thumb: thumbFor(code), status: "queued", step: "Waiting", note: "" })),
    };
    jobs.unshift(job);
    clearTimeout(hideTimer);
    renderPanel();
    let firstError = null;

    for (const item of job.items) {
      if (job.cancelled) { item.status = "stopped"; item.step = "Stopped"; continue; }
      item.status = "running";
      opts.onItemStart?.(item.code);
      const step = (text) => { item.step = text; renderPanel(); };
      tileFor(item.code)?.classList.add("igu-working");
      renderPanel();
      let ok = false;
      try {
        item.note = (await work(item.code, step)) || "";
        item.status = "ok";
        item.step = item.note || "Done";
        ok = true;
      } catch (err) {
        console.error("[IG Unsaver]", title, item.code, err);
        item.status = "error";
        item.step = err.message.split("\n")[0].slice(0, 160);
        firstError ??= err;
      } finally {
        tileFor(item.code)?.classList.remove("igu-working");
        job.done++;
        opts.onItemEnd?.(item.code, ok);
        renderPanel();
      }
    }

    job.finishedAt = Date.now();
    renderPanel();
    scheduleAutoHide();
    if (opts.throwOnError && firstError) throw firstError;
    return job;
  }

  function scheduleAutoHide() {
    clearTimeout(hideTimer);
    if (jobs.some((j) => !j.finishedAt)) return;
    hideTimer = setTimeout(() => {
      const panel = document.querySelector(".igu-panel");
      if (panel?.matches(":hover")) return scheduleAutoHide(); // don't vanish under the cursor
      jobs.length = 0;
      renderPanel();
    }, 6000);
  }

  // Same artwork as icons/icon.svg, inlined (Instagram's page can't load extension files).
  const LOGO_SVG =
    '<svg viewBox="0 0 128 128" width="18" height="18" aria-hidden="true"><defs><linearGradient id="igu-lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7c3aed"/><stop offset="1" stop-color="#e0245e"/></linearGradient></defs><rect width="128" height="128" rx="29.4" fill="url(#igu-lg)"/><path fill="#fff" fill-rule="evenodd" d="M46.1 25.6h41.0a6.4 6.4 0 0 1 6.4 6.4V105L64 83.2 39.7 105V32a6.4 6.4 0 0 1 6.4-6.4ZM49.9 48.6v10.3h28.2V48.6Z"/></svg>';

  const STATUS_ICON = { queued: "•", running: "", ok: "✓", error: "!", stopped: "–" };

  let panelFrame = 0;
  function renderPanel() {
    if (panelFrame) return;
    panelFrame = requestAnimationFrame(() => { panelFrame = 0; drawPanel(); });
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // Empty area to the right of the post grid: { left, width } or null if too narrow.
  const PANEL_MIN = 260, PANEL_MAX = 360, GAP = 20;
  let lastGridRight = 0;
  function freeSpace() {
    let right = 0;
    for (const t of document.querySelectorAll("[data-igu-shortcode]")) {
      const r = t.getBoundingClientRect();
      if (r.width && r.bottom > 0 && r.top < innerHeight) right = Math.max(right, r.right);
    }
    if (right) lastGridRight = right;
    else right = lastGridRight;
    if (!right) return null;
    const avail = document.documentElement.clientWidth - right - GAP * 2;
    if (avail < PANEL_MIN) return null;
    const width = Math.min(PANEL_MAX, avail);
    // centre the panel in the free column
    return { left: Math.round(right + GAP + (avail - width) / 2), width: Math.round(width) };
  }

  function activeJob() {
    return jobs.find((j) => !j.finishedAt) || jobs[0];
  }

  function drawBubble() {
    document.querySelector(".igu-panel")?.remove();
    let bub = document.querySelector(".igu-bubble");
    if (!bub) {
      bub = el("button", "igu-bubble");
      bub.type = "button";
      for (const evt of ["pointerdown", "mousedown"]) bub.addEventListener(evt, (e) => e.stopPropagation());
      bub.addEventListener("click", (e) => { e.stopPropagation(); panelMinimized = false; panelForced = true; drawPanel(); });
      document.body.appendChild(bub);
    }
    const job = activeJob();
    const running = jobs.some((j) => !j.finishedAt);
    const failed = jobs.some((j) => j.items.some((i) => i.status === "error"));
    const frac = job.done / job.items.length;
    const C = 2 * Math.PI * 24;
    bub.classList.toggle("igu-bubble-done", !running);
    bub.title = running ? `${job.title}: ${job.done}/${job.items.length} (click to expand)` : "All tasks finished (click to expand)";
    bub.innerHTML =
      `<svg class="igu-ring" viewBox="0 0 56 56" aria-hidden="true">` +
      `<circle cx="28" cy="28" r="24" fill="none" stroke="#3f3f46" stroke-width="4"/>` +
      `<circle cx="28" cy="28" r="24" fill="none" stroke="${failed ? "#f59e0b" : "url(#igu-rg)"}" stroke-width="4" stroke-linecap="round"` +
      ` stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}" transform="rotate(-90 28 28)"/>` +
      `<defs><linearGradient id="igu-rg"><stop offset="0" stop-color="#7c3aed"/><stop offset="1" stop-color="#e0245e"/></linearGradient></defs></svg>` +
      `<span class="igu-bubble-logo">${running ? LOGO_SVG : "✓"}</span>` +
      (running ? `<span class="igu-bubble-count">${job.done}/${job.items.length}</span>` : "");
  }

  function drawPanel() {
    if (!showProgress || !jobs.length) {
      document.querySelector(".igu-panel")?.remove();
      document.querySelector(".igu-bubble")?.remove();
      return;
    }
    const space = freeSpace();
    // Not enough empty space next to the grid → start as a circle rather than cover posts.
    if (panelMinimized || (!space && !panelForced)) return drawBubble();
    document.querySelector(".igu-bubble")?.remove();

    let panel = document.querySelector(".igu-panel");
    if (!panel) {
      panel = el("div", "igu-panel");
      for (const evt of ["click", "pointerdown", "mousedown"]) panel.addEventListener(evt, (e) => e.stopPropagation());
      panel.addEventListener("mouseleave", () => scheduleAutoHide());
      document.body.appendChild(panel);
    }
    if (space) {
      panel.style.left = space.left + "px";
      panel.style.right = "auto";
      panel.style.width = space.width + "px";
    } else {
      panel.style.left = "auto";
      panel.style.right = "16px";
      panel.style.width = "320px";
    }
    const scrollTop = panel.querySelector(".igu-p-body")?.scrollTop || 0;
    panel.replaceChildren();

    const running = jobs.filter((j) => !j.finishedAt);
    const head = el("div", "igu-p-head");
    const titleText = running.length
      ? `${running[0].title}: ${running[0].done}/${running[0].items.length}`
      : "All tasks finished";
    const logo = el("span", "igu-p-logo");
    logo.innerHTML = LOGO_SVG;
    head.append(logo, el("span", "igu-p-title", titleText));
    const minimize = el("button", "igu-p-icon", "–");
    minimize.title = "Minimize to a circle (tasks keep running)";
    minimize.onclick = () => { panelMinimized = true; panelForced = false; drawPanel(); };
    const close = el("button", "igu-p-icon", "×");
    close.title = running.length ? "Minimize (tasks keep running)" : "Close";
    close.onclick = () => {
      if (running.length) { panelMinimized = true; panelForced = false; }
      else jobs.length = 0;
      drawPanel();
    };
    head.append(minimize, close);
    panel.append(head);

    // Overall bar for the active job (visible even when collapsed)
    const active = running[0] || jobs[0];
    const pct = Math.round((active.done / active.items.length) * 100);
    const bar = el("div", "igu-p-bar");
    const fill = el("div", "igu-p-fill");
    fill.style.width = pct + "%";
    if (active.items.some((i) => i.status === "error")) fill.classList.add("igu-p-fill-warn");
    bar.append(fill);
    panel.append(bar);

    const body = el("div", "igu-p-body");
    for (const job of jobs) {
      const failed = job.items.filter((i) => i.status === "error").length;
      const okCount = job.items.filter((i) => i.status === "ok").length;
      const jh = el("div", "igu-p-job");
      const meta = job.finishedAt
        ? `${okCount} done` + (failed ? ` · ${failed} failed` : "") +
          (job.cancelled ? " · stopped" : "") + ` · ${Math.max(1, Math.round((job.finishedAt - job.startedAt) / 1000))}s`
        : `${job.done}/${job.items.length}` + (failed ? ` · ${failed} failed` : "");
      jh.append(el("span", "igu-p-jtitle", job.title), el("span", "igu-p-jmeta", meta));
      if (!job.finishedAt && job.items.length > 1) {
        const stop = el("button", "igu-p-stop", job.cancelled ? "Stopping…" : "Stop");
        stop.disabled = job.cancelled;
        stop.title = "Finish the current post, then stop";
        stop.onclick = () => { job.cancelled = true; drawPanel(); };
        jh.append(stop);
      }
      body.append(jh);

      for (const item of job.items) {
        const row = el("div", `igu-p-item igu-s-${item.status}`);
        const th = el("div", "igu-p-thumb");
        if (item.thumb) th.style.backgroundImage = `url("${item.thumb}")`;
        const txt = el("div", "igu-p-text");
        txt.append(el("div", "igu-p-code", item.code), el("div", "igu-p-step", item.step));
        const st = el("div", "igu-p-status", STATUS_ICON[item.status]);
        row.append(th, txt, st);
        row.title = `${item.code}: ${item.step}`;
        body.append(row);
      }
    }
    panel.append(body);
    body.scrollTop = scrollTop;

    // Keep the running item in view during long jobs
    const cur = body.querySelector(".igu-s-running");
    if (cur && !panel.matches(":hover")) {
      const top = cur.offsetTop - body.offsetTop;
      if (top < body.scrollTop || top + cur.offsetHeight > body.scrollTop + body.clientHeight) {
        body.scrollTop = top - body.clientHeight / 2;
      }
    }
  }

  window.addEventListener("resize", () => renderPanel());

  function scan() {
    if (!isSavedPage()) return;
    // Only grid tiles: links that contain an image/video thumbnail.
    document.querySelectorAll(POST_LINK_SELECTOR).forEach((a) => {
      if (a.querySelector("img, video")) attach(a);
    });
  }

  console.info(`[IG Unsaver] v${chrome.runtime.getManifest().version} loaded`);

  let scheduled = false;
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scan();
      updateToolbar();
    });
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scan();
  updateToolbar();
})();
