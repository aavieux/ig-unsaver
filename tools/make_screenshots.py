"""Render the README screenshots (1280x800) with no dependencies.

Serves the repo on localhost, loads the real content.js / content.css / options
page on a staged demo "Saved" page (tools/screenshots/), with chrome.* and
Instagram's endpoints stubbed by tools/screenshots/shim.js, and captures each
scene with headless Chrome. Nothing touches Instagram or a real account.

    python3 tools/make_screenshots.py [out_dir]     # default: docs/screenshots

Set CHROME=/path/to/chrome if Chrome isn't in the default macOS location.
"""
import functools, http.server, os, subprocess, sys, tempfile, threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO = os.path.join(ROOT, "tools", "screenshots")
CHROME = os.environ.get("CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
SAVED_PATH = "/demo.user/saved/all-posts/"  # content.js only runs on /<user>/saved/ pages

SHOTS = [
    ("1-unsave.png", SAVED_PATH + "?scene=grid", 6000),
    ("2-select-mode.png", SAVED_PATH + "?scene=select", 6000),
    ("3-bulk-progress.png", SAVED_PATH + "?scene=progress", 6000),
    ("4-settings.png", "/options-demo.html", 2000),
]


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send_text(self, body, ctype="text/html; charset=utf-8"):
        data = body.encode()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == SAVED_PATH:
            with open(os.path.join(DEMO, "saved.html"), encoding="utf-8") as f:
                return self.send_text(f.read())
        if path == "/options-demo.html":
            with open(os.path.join(ROOT, "options.html"), encoding="utf-8") as f:
                html = f.read()
            stub = '<script src="/tools/screenshots/shim.js"></script>\n<script src="settings.js"></script>'
            return self.send_text(html.replace('<script src="settings.js"></script>', stub, 1))
        return super().do_GET()


def main():
    out = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "docs", "screenshots"))
    os.makedirs(out, exist_ok=True)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=ROOT))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        with tempfile.TemporaryDirectory() as profile:
            for name, path, budget in SHOTS:
                dest = os.path.join(out, name)
                subprocess.run([
                    CHROME, "--headless=new", f"--user-data-dir={profile}", "--no-first-run",
                    "--hide-scrollbars", "--force-device-scale-factor=1", "--window-size=1280,800",
                    "--force-color-profile=srgb", "--blink-settings=preferredColorScheme=1",
                    f"--virtual-time-budget={budget}", f"--screenshot={dest}", base + path,
                ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
                print("wrote", os.path.relpath(dest, ROOT))
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
