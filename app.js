/* ==========================================================================
   Local Project Emulator — app.js (Blob-URL runtime)
   Author: Tukaram Hankare (Farmer, Coder & Web Developer, Solapur, India)
   License: Apache License 2.0
   ==========================================================================
   Architecture summary
   ---------------------------------------------------------------------------
   1. A project folder is read (File System Access API, folder <input>,
      drag-and-drop, or plain multi-file <input>) into memory as a map of
      relative path -> File.
   2. The entry HTML file is parsed with DOMParser. Every relative
      href/src/url() reference (link, script, img, source, audio, video,
      embed, srcset, inline <style>, and CSS url()/@import — recursively) is
      rewritten to point at an in-memory Blob URL built from the matching
      local file, with the correct MIME type.
   3. The rewritten HTML is itself turned into a Blob URL and loaded into a
      sandboxed <iframe>. No network request, Service Worker, or Cache
      Storage is involved, so this works identically on file://, http://,
      https://, any port, and any modern browser — no origin or timing
      dependencies at all.
   4. Where the File System Access API is available (Chromium engines), the
      directory handle is persisted in IndexedDB so the project can be
      re-read from disk with one permission click instead of a full re-pick.
   Known limitation: runtime fetch()/import() of sibling local files from
   inside the project's own JavaScript is not supported (Blob URLs can't
   resolve relative network requests the way a real server can). Static
   HTML/CSS/JS/images/fonts and <script src> all work normally.
   ========================================================================== */

(() => {
  'use strict';

  /* ---------------------------------------------------------------------
     Constants
     --------------------------------------------------------------------- */

  const KV_DB = 'emulator-kv';
  const KV_STORE = 'kv';
  const LS_PROJECT_NAME = 'emulator_projectName';
  const LS_ENTRY_PATH = 'emulator_entryPath';
  const LS_TIER = 'emulator_tier';
  const LS_FILE_COUNT = 'emulator_fileCount';
  const LS_SAVED_AT = 'emulator_savedAt';

  const MIME_TYPES = {
    html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
    json: 'application/json; charset=utf-8',
    xml: 'application/xml; charset=utf-8',
    svg: 'image/svg+xml',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', ico: 'image/x-icon', bmp: 'image/bmp', avif: 'image/avif',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
    mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg',
    mp3: 'audio/mpeg', wav: 'audio/wav', oga: 'audio/ogg',
    txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8',
    pdf: 'application/pdf',
    wasm: 'application/wasm',
    csv: 'text/csv; charset=utf-8',
    map: 'application/json; charset=utf-8'
  };

  function mimeFor(path) {
    const ext = path.split('.').pop().toLowerCase();
    return MIME_TYPES[ext] || 'application/octet-stream';
  }

  /* ---------------------------------------------------------------------
     Tiny IndexedDB key-value wrapper (stores the directory handle only)
     --------------------------------------------------------------------- */

  function openKv() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(KV_DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(KV_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function kvSet(key, value) {
    const db = await openKv();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(KV_STORE, 'readwrite');
      tx.objectStore(KV_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function kvGet(key) {
    const db = await openKv();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(KV_STORE, 'readonly');
      const req = tx.objectStore(KV_STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function kvDelete(key) {
    const db = await openKv();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(KV_STORE, 'readwrite');
      tx.objectStore(KV_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /* ---------------------------------------------------------------------
     UI references + small helpers
     --------------------------------------------------------------------- */

  const $ = (id) => document.getElementById(id);

  const el = {
    tierBadge: $('tierBadge'),
    consoleBody: $('consoleBody'),
    panelIdle: $('panelIdle'),
    panelResume: $('panelResume'),
    panelLoading: $('panelLoading'),
    panelError: $('panelError'),
    dropzone: $('dropzone'),
    pickFolderBtn: $('pickFolderBtn'),
    pickFilesBtn: $('pickFilesBtn'),
    folderInput: $('folderInput'),
    filesInput: $('filesInput'),
    capNote: $('capNote'),
    resumeName: $('resumeName'),
    resumeMeta: $('resumeMeta'),
    resumeBtn: $('resumeBtn'),
    newProjectBtn: $('newProjectBtn'),
    loadingLabel: $('loadingLabel'),
    progressFill: $('progressFill'),
    progressCount: $('progressCount'),
    errorMessage: $('errorMessage'),
    errorRetryBtn: $('errorRetryBtn'),
    clearDataBtn: $('clearDataBtn'),
    setupScreen: $('setupScreen'),
    viewerScreen: $('viewerScreen'),
    viewerFrame: $('viewerFrame'),
    fullscreenBtn: $('fullscreenBtn'),
    reloadBtn: $('reloadBtn'),
    switchBtn: $('switchBtn')
  };

  function log(msg, type) {
    const p = document.createElement('p');
    p.className = 'console-line' + (type ? ' ' + type : '');
    p.textContent = '> ' + msg;
    el.consoleBody.appendChild(p);
    el.consoleBody.scrollTop = el.consoleBody.scrollHeight;
  }

  function showPanel(name) {
    ['panelIdle', 'panelResume', 'panelLoading', 'panelError'].forEach((p) => {
      el[p].classList.toggle('hidden', p !== name);
    });
  }

  function setProgress(done, total, label) {
    el.loadingLabel.textContent = label || 'Preparing files';
    const pct = total ? Math.round((done / total) * 100) : 0;
    el.progressFill.style.width = pct + '%';
    el.progressCount.textContent = total ? `${done} / ${total} files` : '';
  }

  /* ---------------------------------------------------------------------
     Capability detection — the blob runtime itself needs only Blob,
     URL.createObjectURL, and DOMParser, which every relevant browser has.
     Only the *convenience* features (persistent folder access) vary.
     --------------------------------------------------------------------- */

  const CAPS = {
    dirPicker: 'showDirectoryPicker' in window,
    dragEntries: !!(window.DataTransferItem && DataTransferItem.prototype.webkitGetAsEntry),
    blobRuntime: !!(window.Blob && window.URL && URL.createObjectURL && window.DOMParser)
  };

  const TIER = CAPS.dirPicker ? 1 : 2;

  function paintCapabilityBadge() {
    el.tierBadge.dataset.tier = String(TIER);
    if (TIER === 1) {
      el.tierBadge.textContent = 'One-click resume';
      el.capNote.textContent = 'This browser can remember folder access — set up once, and future visits offer a one-click "Resume Project" that re-reads your latest files from disk.';
    } else {
      el.tierBadge.textContent = 'Select each visit';
      el.capNote.textContent = 'This browser re-selects the project each time you open this page — nothing is uploaded anywhere, files are only read into memory for this session.';
    }
    el.capNote.textContent += ' Note: scripts that fetch() or import() other local files at runtime aren\u2019t supported here — use <script src> tags in your HTML instead.';
  }

  /* ---------------------------------------------------------------------
     Directory / file collection helpers
     Each returns an array of { path, file } with forward-slash relative paths
     --------------------------------------------------------------------- */

  async function collectFromDirectoryHandle(dirHandle, base = '') {
    const out = [];
    for await (const [name, handle] of dirHandle.entries()) {
      if (name.startsWith('.')) continue; // skip hidden/system entries
      const relPath = base ? `${base}/${name}` : name;
      if (handle.kind === 'file') {
        const file = await handle.getFile();
        out.push({ path: relPath, file });
      } else if (handle.kind === 'directory') {
        const nested = await collectFromDirectoryHandle(handle, relPath);
        out.push(...nested);
      }
    }
    return out;
  }

  function collectFromFileList(fileList, stripTopFolder) {
    const out = [];
    for (const file of Array.from(fileList)) {
      let relPath = file.webkitRelativePath || file.name;
      if (stripTopFolder && relPath.includes('/')) {
        relPath = relPath.split('/').slice(1).join('/');
      }
      if (relPath.split('/').some((seg) => seg.startsWith('.'))) continue;
      out.push({ path: relPath, file });
    }
    return out;
  }

  function readDirEntryRecursive(entry, base = '') {
    return new Promise((resolve, reject) => {
      if (entry.isFile) {
        entry.file(
          (file) => resolve([{ path: base ? `${base}/${entry.name}` : entry.name, file }]),
          reject
        );
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const all = [];
        const readBatch = () => {
          reader.readEntries(async (entries) => {
            if (!entries.length) {
              try {
                const nestedResults = await Promise.all(
                  all.map((child) => readDirEntryRecursive(child, base ? `${base}/${entry.name}` : entry.name))
                );
                resolve(nestedResults.flat());
              } catch (e) { reject(e); }
              return;
            }
            all.push(...entries);
            readBatch();
          }, reject);
        };
        readBatch();
      } else {
        resolve([]);
      }
    });
  }

  async function collectFromDataTransfer(items) {
    const entries = Array.from(items)
      .map((item) => (item.webkitGetAsEntry ? item.webkitGetAsEntry() : null))
      .filter(Boolean)
      .filter((e) => !e.name.startsWith('.'));
    const results = await Promise.all(entries.map((entry) => readDirEntryRecursive(entry, '')));
    return results.flat();
  }

  function findEntryPath(fileEntries) {
    const htmlFiles = fileEntries.filter((f) => /\.html?$/i.test(f.path));
    if (!htmlFiles.length) return null;
    const root = htmlFiles.find((f) => f.path.toLowerCase() === 'index.html');
    if (root) return root.path;
    const shallow = htmlFiles.filter((f) => !f.path.includes('/'));
    if (shallow.length) return shallow.sort((a, b) => a.path.length - b.path.length)[0].path;
    return htmlFiles.sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0].path;
  }

  /* ---------------------------------------------------------------------
     Path resolution helpers
     --------------------------------------------------------------------- */

  function isExternalRef(ref) {
    return /^([a-z][a-z0-9+.-]*:)?\/\//i.test(ref) ||
      /^(data|blob|mailto|tel|javascript|about):/i.test(ref) ||
      ref.startsWith('#');
  }

  function stripQueryHash(ref) {
    return ref.split('#')[0].split('?')[0];
  }

  function resolvePath(basePath, ref) {
    if (ref.startsWith('/')) return ref.replace(/^\/+/, '');
    const baseDir = basePath.includes('/') ? basePath.slice(0, basePath.lastIndexOf('/')) : '';
    const combined = (baseDir ? baseDir + '/' : '') + ref;
    const stack = [];
    for (const part of combined.split('/')) {
      if (part === '' || part === '.') continue;
      if (part === '..') stack.pop();
      else stack.push(part);
    }
    return stack.join('/');
  }

  /* ---------------------------------------------------------------------
     Blob runtime builder — the core of the emulator
     --------------------------------------------------------------------- */

  let activeBlobUrls = [];

  function revokeAllBlobs() {
    activeBlobUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch (_) { /* ignore */ } });
    activeBlobUrls = [];
  }

  function registerBlob(url) {
    activeBlobUrls.push(url);
    return url;
  }

  async function getAssetBlobUrl(path, pathMap, cache) {
    if (cache.has(path)) return cache.get(path);
    const file = pathMap.get(path);
    if (!file) { cache.set(path, null); return null; }
    const blob = new Blob([file], { type: mimeFor(path) });
    const url = registerBlob(URL.createObjectURL(blob));
    cache.set(path, url);
    return url;
  }

  async function getCssBlobUrl(path, pathMap, cache, visited) {
    const key = 'css:' + path;
    if (cache.has(key)) return cache.get(key);
    if (visited.has(path)) return null; // cyclical @import guard
    visited.add(path);
    const file = pathMap.get(path);
    if (!file) { cache.set(key, null); return null; }
    let text = await file.text();
    text = await rewriteCssText(text, path, pathMap, cache, visited);
    const blob = new Blob([text], { type: 'text/css; charset=utf-8' });
    const url = registerBlob(URL.createObjectURL(blob));
    cache.set(key, url);
    return url;
  }

  async function rewriteCssText(text, basePath, pathMap, cache, visited) {
    const importRegex = /@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)[^;]*;/g;
    for (const m of [...text.matchAll(importRegex)]) {
      const ref = m[2] || m[4];
      if (!ref || isExternalRef(ref)) continue;
      const resolved = resolvePath(basePath, stripQueryHash(ref));
      const url = await getCssBlobUrl(resolved, pathMap, cache, visited);
      if (url) text = text.replace(m[0], `@import url("${url}");`);
    }

    const urlRegex = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
    for (const m of [...text.matchAll(urlRegex)]) {
      const ref = m[2];
      if (!ref || isExternalRef(ref)) continue;
      const resolved = resolvePath(basePath, stripQueryHash(ref));
      const url = await getAssetBlobUrl(resolved, pathMap, cache);
      if (url) text = text.replace(m[0], `url("${url}")`);
    }
    return text;
  }

  const REWRITE_TARGETS = [
    ['link[href]', 'href'],
    ['script[src]', 'src'],
    ['img[src]', 'src'],
    ['source[src]', 'src'],
    ['audio[src]', 'src'],
    ['video[src]', 'src'],
    ['embed[src]', 'src'],
    ['input[type="image"][src]', 'src']
  ];

  async function buildRuntimeBlob(fileEntries, entryPath) {
    const pathMap = new Map(fileEntries.map((f) => [f.path, f.file]));
    const cache = new Map();
    const entryFile = pathMap.get(entryPath);
    if (!entryFile) throw new Error('Entry file disappeared during setup.');

    const html = await entryFile.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');

    for (const [selector, attr] of REWRITE_TARGETS) {
      const nodes = doc.querySelectorAll(selector);
      for (const node of nodes) {
        const ref = node.getAttribute(attr);
        if (!ref || isExternalRef(ref)) continue;
        const resolved = resolvePath(entryPath, stripQueryHash(ref));
        const rel = (node.getAttribute('rel') || '').toLowerCase();
        const looksLikeCss = (node.tagName === 'LINK' && rel.split(/\s+/).includes('stylesheet')) || /\.css$/i.test(resolved);
        const url = looksLikeCss
          ? await getCssBlobUrl(resolved, pathMap, cache, new Set())
          : await getAssetBlobUrl(resolved, pathMap, cache);
        if (url) node.setAttribute(attr, url);
      }
    }

    const srcsetNodes = doc.querySelectorAll('img[srcset], source[srcset]');
    for (const node of srcsetNodes) {
      const val = node.getAttribute('srcset');
      if (!val) continue;
      const parts = await Promise.all(
        val.split(',').map(async (entry) => {
          const trimmed = entry.trim();
          const [refRaw, descriptor] = trimmed.split(/\s+/, 2);
          if (!refRaw || isExternalRef(refRaw)) return trimmed;
          const resolved = resolvePath(entryPath, stripQueryHash(refRaw));
          const url = await getAssetBlobUrl(resolved, pathMap, cache);
          return url ? (descriptor ? `${url} ${descriptor}` : url) : trimmed;
        })
      );
      node.setAttribute('srcset', parts.join(', '));
    }

    const styleNodes = doc.querySelectorAll('style');
    for (const node of styleNodes) {
      node.textContent = await rewriteCssText(node.textContent, entryPath, pathMap, cache, new Set());
    }

    const finalHtml = '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
    const blob = new Blob([finalHtml], { type: 'text/html; charset=utf-8' });
    return registerBlob(URL.createObjectURL(blob));
  }

  /* ---------------------------------------------------------------------
     Launch / setup screen toggling
     --------------------------------------------------------------------- */

  function launchViewer(blobUrl) {
    el.viewerFrame.src = blobUrl;
    el.viewerScreen.classList.remove('hidden');
    el.viewerScreen.classList.add('js-active');
    el.setupScreen.classList.add('hidden');
    [el.fullscreenBtn, el.reloadBtn, el.switchBtn].forEach((b) => (b.hidden = false));
  }

  function backToSetup() {
    el.viewerScreen.classList.add('hidden');
    el.viewerScreen.classList.remove('js-active');
    el.setupScreen.classList.remove('hidden');
    el.viewerFrame.removeAttribute('src');
    [el.fullscreenBtn, el.reloadBtn, el.switchBtn].forEach((b) => (b.hidden = true));
  }

  /* ---------------------------------------------------------------------
     High-level flows
     --------------------------------------------------------------------- */

  function showError(message) {
    el.errorMessage.textContent = message;
    showPanel('panelError');
    log(message, 'err');
  }

  async function runIngest(fileEntries, projectName, { persistHandle } = {}) {
    if (!fileEntries.length) {
      showError('No files were found in that selection. Make sure the folder actually contains your project files.');
      return;
    }
    const entryPath = findEntryPath(fileEntries);
    if (!entryPath) {
      showError('No .html file was found in the selected folder. The emulator needs at least one HTML file to run.');
      return;
    }

    showPanel('panelLoading');
    setProgress(0, fileEntries.length, 'Reading files');
    log(`Found ${fileEntries.length} file(s). Entry point: ${entryPath}`, 'accent');

    try {
      revokeAllBlobs();
      setProgress(Math.max(1, Math.floor(fileEntries.length / 2)), fileEntries.length, 'Linking project files');
      const runtimeUrl = await buildRuntimeBlob(fileEntries, entryPath);
      setProgress(fileEntries.length, fileEntries.length, 'Ready');
      log('Project linked and ready to run.', 'ok');

      if (persistHandle) {
        try {
          await kvSet('dirHandle', persistHandle);
          log('Folder access saved — future visits can resume with one click.', 'ok');
        } catch (e) {
          log('Could not persist folder handle (non-fatal): ' + e.message, 'warn');
        }
      }

      localStorage.setItem(LS_PROJECT_NAME, projectName);
      localStorage.setItem(LS_ENTRY_PATH, entryPath);
      localStorage.setItem(LS_FILE_COUNT, String(fileEntries.length));
      localStorage.setItem(LS_SAVED_AT, String(Date.now()));
      localStorage.setItem(LS_TIER, String(TIER));

      launchViewer(runtimeUrl);
    } catch (err) {
      showError('Setup failed: ' + err.message);
    }
  }

  /* ----- pick via File System Access API (Tier 1) ----- */

  async function pickFolderNative() {
    try {
      const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
      log(`Reading folder "${dirHandle.name}"…`);
      const files = await collectFromDirectoryHandle(dirHandle);
      await runIngest(files, dirHandle.name, { persistHandle: dirHandle });
    } catch (err) {
      if (err.name === 'AbortError') return; // user cancelled — no-op
      showError('Could not read the selected folder: ' + err.message);
    }
  }

  /* ----- pick via <input webkitdirectory> / plain file input (Tier 2) ----- */

  function pickFolderInputFallback() {
    el.folderInput.value = '';
    el.folderInput.click();
  }

  function pickFilesFallback() {
    el.filesInput.value = '';
    el.filesInput.click();
  }

  /* ---------------------------------------------------------------------
     Resume flow — only meaningful where a directory handle can be saved
     --------------------------------------------------------------------- */

  async function checkForResumableProject() {
    if (TIER !== 1) return false;
    try {
      const handle = await kvGet('dirHandle');
      if (!handle) return false;
      const projectName = localStorage.getItem(LS_PROJECT_NAME) || handle.name;
      const fileCount = localStorage.getItem(LS_FILE_COUNT) || '?';
      const savedAt = Number(localStorage.getItem(LS_SAVED_AT) || 0);
      const when = savedAt ? new Date(savedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
      el.resumeName.textContent = projectName;
      el.resumeMeta.textContent = `${fileCount} files · saved access${when ? ' · ' + when : ''}`;
      showPanel('panelResume');
      log(`Previous project detected: ${projectName}.`, 'accent');
      return true;
    } catch (_) {
      return false;
    }
  }

  async function resumeProject() {
    const handle = await kvGet('dirHandle');
    if (!handle) { showPanel('panelIdle'); return; }
    try {
      let perm = await handle.queryPermission({ mode: 'read' });
      if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'read' });
      if (perm !== 'granted') {
        showError('Permission to read the folder was not granted.');
        return;
      }
      showPanel('panelLoading');
      log('Re-reading project from disk…');
      const files = await collectFromDirectoryHandle(handle);
      await runIngest(files, handle.name, { persistHandle: handle });
    } catch (err) {
      showError('Could not resume project: ' + err.message);
    }
  }

  /* ---------------------------------------------------------------------
     Reload-from-source (Tier 1 re-reads via saved handle; Tier 2 re-prompts)
     --------------------------------------------------------------------- */

  async function reloadFromSource() {
    if (TIER === 1) {
      const handle = await kvGet('dirHandle');
      if (handle) {
        try {
          let perm = await handle.queryPermission({ mode: 'read' });
          if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'read' });
          if (perm !== 'granted') {
            showError('Permission to re-read the folder was not granted.');
            return;
          }
          backToSetup();
          showPanel('panelLoading');
          log('Re-reading project from disk…');
          const files = await collectFromDirectoryHandle(handle);
          await runIngest(files, handle.name, { persistHandle: handle });
          return;
        } catch (err) {
          showError('Could not re-read folder: ' + err.message);
          return;
        }
      }
    }
    backToSetup();
    showPanel('panelIdle');
  }

  /* ---------------------------------------------------------------------
     Clear all data
     --------------------------------------------------------------------- */

  async function clearAllData() {
    const sure = confirm('This removes saved folder access and project info from this device. Continue?');
    if (!sure) return;
    try {
      revokeAllBlobs();
      await kvDelete('dirHandle');
      [LS_PROJECT_NAME, LS_ENTRY_PATH, LS_TIER, LS_FILE_COUNT, LS_SAVED_AT].forEach((k) => localStorage.removeItem(k));
      location.reload();
    } catch (err) {
      alert('Could not fully clear data: ' + err.message);
    }
  }

  /* ---------------------------------------------------------------------
     Event wiring
     --------------------------------------------------------------------- */

  function wireEvents() {
    el.pickFolderBtn.addEventListener('click', () => {
      if (CAPS.dirPicker) pickFolderNative();
      else pickFolderInputFallback();
    });

    el.pickFilesBtn.addEventListener('click', pickFilesFallback);

    el.folderInput.addEventListener('change', (e) => {
      const files = collectFromFileList(e.target.files, true);
      const projectName = (e.target.files[0] && e.target.files[0].webkitRelativePath.split('/')[0]) || 'Project';
      runIngest(files, projectName, {});
    });

    el.filesInput.addEventListener('change', (e) => {
      const files = collectFromFileList(e.target.files, false);
      runIngest(files, 'Project', {});
    });

    ['dragenter', 'dragover'].forEach((evt) =>
      el.dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        el.dropzone.classList.add('drag-over');
      })
    );
    ['dragleave', 'dragend'].forEach((evt) =>
      el.dropzone.addEventListener(evt, () => el.dropzone.classList.remove('drag-over'))
    );
    el.dropzone.addEventListener('drop', async (e) => {
      e.preventDefault();
      el.dropzone.classList.remove('drag-over');
      if (!CAPS.dragEntries || !e.dataTransfer.items.length) {
        showError('Drag-and-drop of folders is not supported in this browser. Use the buttons below instead.');
        return;
      }
      showPanel('panelLoading');
      setProgress(0, 0, 'Reading dropped folder');
      try {
        const files = await collectFromDataTransfer(e.dataTransfer.items);
        const firstEntry = e.dataTransfer.items[0].webkitGetAsEntry();
        const projectName = (firstEntry && firstEntry.name) || 'Project';
        await runIngest(files, projectName, {});
      } catch (err) {
        showError('Could not read dropped folder: ' + err.message);
      }
    });
    el.dropzone.addEventListener('click', () => el.pickFolderBtn.click());
    el.dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.pickFolderBtn.click(); }
    });

    el.resumeBtn.addEventListener('click', resumeProject);
    el.newProjectBtn.addEventListener('click', () => showPanel('panelIdle'));
    el.errorRetryBtn.addEventListener('click', () => showPanel('panelIdle'));
    el.clearDataBtn.addEventListener('click', clearAllData);

    el.switchBtn.addEventListener('click', () => {
      backToSetup();
      showPanel('panelIdle');
    });
    el.reloadBtn.addEventListener('click', reloadFromSource);
    el.fullscreenBtn.addEventListener('click', () => {
      const container = el.viewerScreen;
      if (!document.fullscreenElement) {
        (container.requestFullscreen || container.webkitRequestFullscreen || function () {}).call(container);
      } else {
        (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
      }
    });
  }

  /* ---------------------------------------------------------------------
     Boot
     --------------------------------------------------------------------- */

  async function boot() {
    paintCapabilityBadge();
    wireEvents();

    if (!CAPS.blobRuntime) {
      showError('This browser is missing basic features (Blob / DOMParser) this emulator needs. Please use a recent Chrome, Edge, Firefox, or Safari.');
      return;
    }

    const resumable = await checkForResumableProject();
    if (!resumable) showPanel('panelIdle');
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
