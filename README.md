# Local Project Emulator

A local HTML/CSS/JS project runner that works entirely in-browser — select a project folder (or individual files) and it runs immediately, no server, no upload, no install step required.

Built by **Tukaram Hankare** — Farmer, Coder & Web Developer, Solapur, Maharashtra, India.

**Live demo:** [tukaramhankare.github.io/Local-Project-Emulator](https://tukaramhankare.github.io/Local-Project-Emulator/)

## How it works

This app reads your selected files into memory, finds the entry `.html` file, and rewrites every relative reference it contains (`<link href>`, `<script src>`, `<img src>`, `srcset`, inline `<style>`, and CSS `url()`/`@import`, including nested stylesheets) to point at in-memory Blob URLs built from your actual files. The rewritten HTML is loaded into a sandboxed `<iframe>`.

There is no Service Worker, no Cache Storage, and no network request involved in running the project — which means:

- It works from **any origin**: `file://`, `http://localhost`, any port, any static host.
- There's no registration step, no activation delay, and nothing to hang waiting on.
- It works the same way every time, on every device, because it doesn't depend on browser storage APIs that behave differently across engines.

**Known limitation:** if your project's own JavaScript calls `fetch('./something.json')` or `import('./module.js')` **at runtime**, that will fail — Blob URLs can't resolve sibling relative network requests the way a real server can. Regular `<script src="app.js">` tags, stylesheets, images, and fonts referenced directly in HTML/CSS all work normally. If your project needs runtime `fetch`/dynamic `import`, it needs a real server (`python3 -m http.server`, `npx serve`, GitHub Pages, etc.) rather than this tool.

## Files

| File | Purpose |
|---|---|
| `index.html` | App shell and UI |
| `style.css` | All styling, fully responsive |
| `app.js` | File ingestion, reference rewriting, Blob runtime |
| `manifest.json` | PWA manifest (optional — lets you "Add to Home Screen") |
| `LICENSE` | Apache License 2.0 |

All files should stay in the same folder. You can open `index.html` directly by double-clicking it, or host it — both work identically.

## Using it

1. Open `index.html`.
2. Choose **Select Project Folder** (or drag the folder onto the page, or use **Select Files Instead** if your browser doesn't support folder selection).
3. The app finds your entry HTML file (prefers `index.html`, otherwise the shallowest `.html` file it finds) and runs it immediately in the viewer.

### Browser capability tiers

- **One-click resume** (Chrome, Edge, and other Chromium-based browsers, desktop and Android): folder access is remembered via the File System Access API. The toolbar's reload button re-reads the folder from disk with one permission tap — useful after you edit files.
- **Select each visit** (Safari, Firefox, and others): there's no persistent folder access API in these browsers, so you'll re-select the folder or files each time you open the page. Nothing is uploaded anywhere — files are only read into this browser tab's memory for the session.

## Notes

- Hidden files/folders (anything starting with `.`) are skipped during ingestion.
- The runtime `<iframe>` is sandboxed with `allow-scripts allow-forms allow-popups allow-modals allow-same-origin allow-pointer-lock allow-downloads` — enough for typical offline web apps, without granting the loaded project access to top-level navigation of the host page.
- Use **Clear all stored project data** at the bottom of the setup screen to remove any saved folder access.

## License

Apache License 2.0 — see `LICENSE`.
