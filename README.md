# IG Unsaver

<img src="icons/icon128.png" width="64" alt="">

**Version 1.1** · by Aleksandar Garkov

A Chrome extension that adds a bookmark toggle to every post on your Instagram **Saved** page.

- **Filled bookmark** means the post is saved. Click it to unsave it. The icon empties and the thumbnail dims.
- **Empty bookmark** means you unsaved it. Click it again to save it again.
- **Download button** (arrow, left of the bookmark): saves the post's photos and videos in full resolution, including every slide of a carousel. Files go to `Downloads/instagram/<username>_<shortcode>[_N].<ext>`.
- The post doesn't open when you click either button.
- **Select mode:** click the **IG Unsaver icon** in Chrome's toolbar, or press **⌥⇧S**, while on your Saved page. The icon shows an **ON** badge, and a toolbar appears at the bottom. Clicking a post now selects it instead of opening it. The toolbar then offers:
  - **Download**: downloads the selected posts.
  - **Unsave**: unsaves them.
  - **Download + Unsave**: downloads each post, then unsaves it only if its download succeeded.
  - **Select all visible** and **Clear** to change the selection.

  Posts that worked get deselected. Posts that failed stay selected with an orange outline, so you can retry them.
- When you refresh the page, the posts you unsaved are gone from the list.
- **Progress panel** (right side): opens while any task runs. It shows each post's thumbnail and current step (for example "Fetching post info…", "Downloading 3 photos from @user…", "Unsaving via post tab…"), plus an overall progress bar and a failed count. **Stop** finishes the current post and skips the rest. The panel hides by itself a few seconds after everything finishes.
- **Right-click the extension icon** for these options:
  - **Choose download location…** opens the settings page. There you can pick a folder inside Downloads, put each post in its own folder, or have Chrome ask where to save each file.
  - **Open Downloads folder**
  - **Show progress panel** turns the panel on or off.

  Chrome only lets extensions save inside the Downloads folder. To use a different base folder, change Chrome's own Downloads location.

## Screenshots

| Unsave in one click | Select many at once |
|---|---|
| ![Bookmark and download buttons on each saved post; unsaved posts dim and their button turns red](docs/screenshots/1-unsave.png) | ![Select mode: chosen posts outlined in blue, bulk toolbar at the bottom](docs/screenshots/2-select-mode.png) |
| **Bulk jobs with live progress** | **Settings** |
| ![Progress panel listing each post's step during Download + Unsave, with one failed post outlined in orange](docs/screenshots/3-bulk-progress.png) | ![Settings page: download folder, per-post folders, Save As, progress panel](docs/screenshots/4-settings.png) |

The screenshots use placeholder images on a staged page, not a real account.

## Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this folder.
4. Go to `instagram.com/<your-username>/saved/all-posts/` (or open any collection).

## How save/unsave works

Instagram has no fixed unsave URL; it sends an internal request whose ID changes over time. So:

1. **First click (slow, about 3–5 s):** the extension opens the post in a background tab and clicks Instagram's own bookmark there. It checks that the icon flipped, then closes the tab.
2. While that happens, `inject.js` saves a copy of the request Instagram sent, in `localStorage`.
3. **Later clicks (fast):** the extension sends that same request for the new post directly. If that fails, for example because Instagram changed the request, it goes back to the background tab.

## How it works

`content.js` runs on instagram.com. It finds the post thumbnails on `/…/saved/…` pages and adds a button to each one. `inject.js` runs inside Instagram's page and watches Instagram's own GraphQL requests. It stores the save/unsave request in `localStorage` and keeps the latest session tokens. When you click a grid button, it sends that same request for the post you clicked, using the post's id taken from its shortcode. Afterward it asks Instagram for the post's saved state to confirm the change.

For downloads, it asks for the post's details (`GET /api/v1/media/<media_id>/info/`) and picks the largest version of each photo or video. It sends those links to `background.js`, which saves them with Chrome's `chrome.downloads` API. A page can't download files from Instagram's image servers directly, so this step needs the extension.

If a request fails, the button turns red. Check the DevTools console for `[IG Unsaver]` errors.

## Icon

The icon source is `icons/icon.svg`. The PNG sizes in `icons/` are produced by a dependency-free script:

```sh
python3 tools/make_icons.py icons
```

## Screenshots (regenerating)

`docs/screenshots/` is rendered by headless Chrome from a staged demo page (`tools/screenshots/`) that runs the real `content.js`, `content.css` and options page with stubbed `chrome.*` APIs and fake post data, so nothing touches Instagram:

```sh
python3 tools/make_screenshots.py
```
