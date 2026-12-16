// Shared settings (used by background.js, content.js and options.js).
// Loaded as a classic script / importScripts, so it defines globals.

const IGU_DEFAULTS = {
  folder: "instagram",   // subfolder inside Chrome's Downloads folder ("" = Downloads itself)
  perPostFolder: false,  // put each post's files in their own <user>_<shortcode>/ folder
  saveAs: false,         // show Chrome's Save As dialog for every file
  showProgress: true,    // show the progress panel on the right while tasks run
};

async function iguGetSettings() {
  const { settings } = await chrome.storage.sync.get("settings");
  return { ...IGU_DEFAULTS, ...(settings || {}) };
}

async function iguSetSettings(patch) {
  const next = { ...(await iguGetSettings()), ...patch };
  await chrome.storage.sync.set({ settings: next });
  return next;
}

// Chrome only allows paths relative to the Downloads folder: no absolute paths,
// no "..", no characters that are illegal on Windows/macOS.
function iguCleanFolder(folder) {
  return String(folder || "")
    .split(/[\\/]+/)
    .map((p) => p.trim().replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, ""))
    .filter((p) => p && p !== "." && p !== "..")
    .join("/");
}
