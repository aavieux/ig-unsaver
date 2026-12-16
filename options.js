const $ = (id) => document.getElementById(id);

function preview(s) {
  const folder = iguCleanFolder(s.folder);
  const parts = ["Downloads", folder, s.perPostFolder ? "username_ABC123" : "", "username_ABC123_1.jpg"].filter(Boolean);
  $("preview").textContent = s.saveAs ? "(you choose for every file)" : parts.join("/");
}

let savedTimer;
async function save(patch) {
  const s = await iguSetSettings(patch);
  preview(s);
  $("saved").classList.add("show");
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => $("saved").classList.remove("show"), 1200);
}

(async () => {
  const m = chrome.runtime.getManifest();
  $("ver").textContent = `Version ${m.version_name || m.version}`;

  const s = await iguGetSettings();
  $("folder").value = s.folder;
  $("perPostFolder").checked = s.perPostFolder;
  $("saveAs").checked = s.saveAs;
  $("showProgress").checked = s.showProgress;
  preview(s);

  $("folder").addEventListener("input", () => preview({ ...s, folder: $("folder").value, perPostFolder: $("perPostFolder").checked, saveAs: $("saveAs").checked }));
  $("folder").addEventListener("change", () => {
    $("folder").value = iguCleanFolder($("folder").value);
    save({ folder: $("folder").value });
  });
  document.querySelectorAll("[data-preset]").forEach((b) =>
    b.addEventListener("click", () => {
      $("folder").value = b.dataset.preset;
      save({ folder: b.dataset.preset });
    })
  );
  for (const id of ["perPostFolder", "saveAs", "showProgress"]) {
    $(id).addEventListener("change", () => save({ [id]: $(id).checked }));
  }
  $("openFolder").addEventListener("click", () => chrome.downloads.showDefaultFolder());
  $("chromeSettings").addEventListener("click", () => chrome.tabs.create({ url: "chrome://settings/downloads" }));
})();
