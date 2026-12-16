// Service worker.
//  - Downloads files for the content script (it can't download from Instagram's CDN itself).
//  - Toggles save state via a background tab: opens the post, lets content.js click
//    Instagram's own bookmark there, then closes the tab.

importScripts("settings.js");

const helperTasks = new Map(); // tabId -> { shortcode, save, respond, timer }
const queue = [];
let running = 0;
const MAX_PARALLEL = 2;

function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const task = queue.shift();
    running++;
    chrome.tabs.create({ url: `https://www.instagram.com/p/${task.shortcode}/`, active: false }, (tab) => {
      if (chrome.runtime.lastError || !tab) {
        finish(null, task, { ok: false, error: chrome.runtime.lastError?.message || "could not open tab" });
        return;
      }
      task.timer = setTimeout(() => finish(tab.id, task, { ok: false, error: "post tab timed out" }), 40000);
      helperTasks.set(tab.id, task);
    });
  }
}

function finish(tabId, task, result) {
  if (task.finished) return;
  task.finished = true;
  clearTimeout(task.timer);
  if (tabId != null) {
    helperTasks.delete(tabId);
    chrome.tabs.remove(tabId).catch(() => {});
  }
  task.respond(result);
  running--;
  pump();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg?.type) {
    case "igu-download": {
      if (!Array.isArray(msg.files)) return;
      // Files arrive as { url, name, postDir }; the folder comes from the user's settings.
      iguGetSettings().then((st) => {
        const base = iguCleanFolder(st.folder);
        return Promise.allSettled(
          msg.files.map((f) => {
            const filename = [base, st.perPostFolder ? iguCleanFolder(f.postDir) : "", iguCleanFolder(f.name)]
              .filter(Boolean).join("/");
            return chrome.downloads.download({ url: f.url, filename, conflictAction: "uniquify", saveAs: !!st.saveAs });
          })
        );
      }).then((results) => {
        const failed = results.filter((r) => r.status === "rejected");
        failed.forEach((r) => console.error("[IG Unsaver] download failed:", r.reason));
        sendResponse({ ok: failed.length === 0, failed: failed.length, total: results.length,
          error: failed[0]?.reason?.message });
      });
      return true;
    }

    case "igu-native": {
      queue.push({ shortcode: msg.shortcode, save: !!msg.save, respond: sendResponse });
      pump();
      return true;
    }

    case "igu-whoami": {
      const task = sender.tab && helperTasks.get(sender.tab.id);
      sendResponse(task ? { shortcode: task.shortcode, save: task.save } : null);
      return;
    }

    case "igu-native-done": {
      const tabId = sender.tab?.id;
      const task = helperTasks.get(tabId);
      if (task) finish(tabId, task, { ok: !!msg.ok, error: msg.error });
      return;
    }
  }
});

// Toolbar icon → toggle select mode in the current tab.
chrome.action.onClicked.addListener(async (tab) => {
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "igu-toggle-select" });
    if (res && !res.ok) flashBadge(tab.id, "?", "Open your Instagram Saved page first");
  } catch {
    flashBadge(tab.id, "?", "Open your Instagram Saved page first");
  }
});

function flashBadge(tabId, text, title) {
  chrome.action.setBadgeBackgroundColor({ tabId, color: "#f59e0b" });
  chrome.action.setBadgeText({ tabId, text });
  chrome.action.setTitle({ tabId, title });
  setTimeout(() => {
    chrome.action.setBadgeText({ tabId, text: "" });
    chrome.action.setTitle({ tabId, title: "IG Unsaver — toggle select mode (on your Saved page)" });
  }, 2500);
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "igu-badge" || !sender.tab) return;
  chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color: "#0095f6" });
  chrome.action.setBadgeText({ tabId: sender.tab.id, text: msg.on ? "ON" : "" });
});

// ---------- Right-click menu on the extension icon ----------

async function buildMenus() {
  await chrome.contextMenus.removeAll();
  const st = await iguGetSettings();
  chrome.contextMenus.create({ id: "igu-location", title: "Choose download location…", contexts: ["action"] });
  chrome.contextMenus.create({ id: "igu-open-folder", title: "Open Downloads folder", contexts: ["action"] });
  chrome.contextMenus.create({ id: "igu-progress", title: "Show progress panel", type: "checkbox",
    checked: st.showProgress, contexts: ["action"] });
}

chrome.runtime.onInstalled.addListener(buildMenus);
chrome.runtime.onStartup.addListener(buildMenus);

chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId === "igu-location") chrome.runtime.openOptionsPage();
  if (info.menuItemId === "igu-open-folder") chrome.downloads.showDefaultFolder();
  if (info.menuItemId === "igu-progress") iguSetSettings({ showProgress: info.checked });
});

// Keep the checkbox in sync when the setting is changed on the options page.
chrome.storage.onChanged.addListener((changes) => {
  if (changes.settings?.newValue) {
    chrome.contextMenus.update("igu-progress", { checked: !!changes.settings.newValue.showProgress }, () => void chrome.runtime.lastError);
  }
});
