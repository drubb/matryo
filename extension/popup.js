import { extractMetaFromActiveDom, parseOpenGraphHtml } from './lib/metadata.js';
import {
  deriveEmbedUrl,
  extractVimeoId,
  extractYouTubeEmbedUrl,
  hostnameOf,
  safeHttpUrl,
  stripQueryParams,
} from './lib/url.js';

const DEFAULT_SERVER_URL = 'http://localhost:5173';
const STORAGE_KEYS = {
  serverUrl: 'matryoServerUrl',
  apiToken: 'matryoApiToken',
  lastSaveTarget: 'matryoLastSaveTarget',
  lastRefreshTarget: 'matryoLastRefreshTarget',
};

let serverUrl = DEFAULT_SERVER_URL;
let apiToken = '';
let boardTree = [];
let saveTarget = null; // { kind: 'column' | 'board' | 'collection', id, title }
let refreshTarget = null; // { kind: 'board' | 'collection', id, title }
let rawTabMeta = null;
let previewRequestId = 0;
let currentMeta = {
  url: '',
  title: '',
  description: '',
  previewImage: null,
  siteName: null,
  embedUrl: null,
};
let stopRequested = false;

const $ = (id) => document.getElementById(id);

function showStatus(message, tone = 'success') {
  const el = $('status-banner');
  el.textContent = message;
  el.className = `status-banner ${tone}`;
}

function clearStatus() {
  const el = $('status-banner');
  el.className = 'status-banner hidden';
}

function normalizeServerUrl(raw) {
  return String(raw || DEFAULT_SERVER_URL)
    .trim()
    .replace(/\/+$/, '');
}

async function matryoApi(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (apiToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${apiToken}`);
  }
  const res = await fetch(`${serverUrl}${path}`, {
    ...options,
    headers,
    credentials: apiToken ? 'omit' : 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    const err = new Error(
      apiToken
        ? 'Auth bearer token rejected. Check or regenerate it in Matryo Settings.'
        : 'Please sign in to Matryo first.',
    );
    err.status = 401;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function filterTree(nodes, rawQuery, includeColumns) {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return nodes;

  const walk = (node) => {
    const matchSelf = node.title.toLowerCase().includes(q);
    const columns = [];
    for (const col of node.columns || []) {
      const colMatch = includeColumns && col.title.toLowerCase().includes(q);
      const boards = [];
      for (const child of col.boards || []) {
        const hit = walk(child);
        if (hit) boards.push(hit);
      }
      if (colMatch || boards.length > 0) {
        columns.push({ ...col, boards });
      }
    }
    const children = [];
    for (const child of node.children || []) {
      const hit = walk(child);
      if (hit) children.push(hit);
    }
    if (matchSelf || columns.length > 0 || children.length > 0) {
      return { ...node, columns, children };
    }
    return null;
  };

  return nodes.map(walk).filter(Boolean);
}

function renderTree(containerId, nodes, options) {
  const { includeColumns, selected, onSelect, filterText } = options;
  const container = $(containerId);
  container.textContent = '';

  const filtered = filterTree(nodes, filterText || '', includeColumns);
  if (filtered.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.style.padding = '10px';
    empty.style.textAlign = 'center';
    empty.textContent = 'No matching boards or collections.';
    container.appendChild(empty);
    return;
  }

  const appendRow = ({ kind, id, title, depth, icon, disabled }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'treeitem');
    const isSelected = selected && selected.kind === kind && selected.id === id;
    btn.className = `tree-row${kind === 'column' ? ' is-column' : ''}${isSelected ? ' selected' : ''}`;
    btn.style.paddingLeft = `${depth * 14 + 8}px`;
    btn.disabled = disabled;
    if (disabled) btn.title = 'You can only view this board';

    const badge = document.createElement('span');
    badge.className = 'tree-badge';
    badge.textContent = icon;
    btn.appendChild(badge);

    const label = document.createElement('span');
    label.className = 'tree-label';
    label.textContent = title;
    btn.appendChild(label);

    btn.addEventListener('click', () => onSelect({ kind, id, title }));
    container.appendChild(btn);
  };

  const walk = (node, depth) => {
    const kind = node.type === 'collection' ? 'collection' : 'board';
    const icon = node.id === 'root' ? '🏠' : kind === 'collection' ? '▦' : '◫';
    // Servers without shared boards do not send these fields.
    const disabled = node.access === 'viewer';
    const owner = depth === 0 && node.owner && (node.owner.displayName || node.owner.username);
    const title = owner ? `${node.title} (${owner})` : node.title;
    appendRow({ kind, id: node.id, title, depth, icon, disabled });

    for (const col of node.columns || []) {
      if (includeColumns) {
        appendRow({
          kind: 'column',
          id: col.id,
          title: col.title,
          depth: depth + 1,
          icon: '▤',
          disabled,
        });
      }
      for (const child of col.boards || []) {
        walk(child, includeColumns ? depth + 2 : depth + 1);
      }
    }

    for (const child of node.children || []) {
      walk(child, depth + 1);
    }
  };

  const firstShared = filtered.find((root) => root.owner);
  for (const root of filtered) {
    if (root === firstShared) {
      const heading = document.createElement('div');
      heading.className = 'tree-heading';
      heading.setAttribute('role', 'presentation');
      heading.textContent = 'Shared with me';
      container.appendChild(heading);
    }
    walk(root, 0);
  }
}

function findFirstColumnInNode(nodes, containerId) {
  for (const n of nodes) {
    if (n.id === containerId) {
      return n.columns?.[0]?.id || null;
    }
    for (const col of n.columns || []) {
      const hit = findFirstColumnInNode(col.boards || [], containerId);
      if (hit) return hit;
    }
    const childHit = findFirstColumnInNode(n.children || [], containerId);
    if (childHit) return childHit;
  }
  return null;
}

function refreshTreeViews() {
  renderTree('save-tree', boardTree, {
    includeColumns: true,
    selected: saveTarget,
    filterText: $('save-tree-filter').value,
    onSelect: async (target) => {
      saveTarget = target;
      await chrome.storage.local.set({ [STORAGE_KEYS.lastSaveTarget]: target });
      $('save-link-btn').disabled = !currentMeta.url;
      refreshTreeViews();
    },
  });

  renderTree('refresh-tree', boardTree, {
    includeColumns: false,
    selected: refreshTarget,
    filterText: $('refresh-tree-filter').value,
    onSelect: async (target) => {
      refreshTarget = target;
      await chrome.storage.local.set({ [STORAGE_KEYS.lastRefreshTarget]: target });
      $('start-refresh-btn').disabled = false;
      refreshTreeViews();
    },
  });
}

function effectiveSaveUrl() {
  if (!currentMeta.url) return '';
  return $('strip-query-checkbox').checked ? stripQueryParams(currentMeta.url) : currentMeta.url;
}

function updateDisplayedUrl() {
  if (!currentMeta.url) return;
  $('link-url-display').textContent = effectiveSaveUrl();
  void checkDuplicateLink();
}

function hideDuplicateHint() {
  $('saved-badge').classList.add('hidden');
}

async function checkDuplicateLink() {
  const url = effectiveSaveUrl();
  if (!url) {
    hideDuplicateHint();
    return;
  }
  try {
    const data = await matryoApi(`/api/entries/find-link?url=${encodeURIComponent(url)}`);
    const matches = data?.matches || [];
    $('saved-badge').classList.toggle('hidden', matches.length === 0);
  } catch {
    hideDuplicateHint();
  }
}

function applyPreviewToUi(meta) {
  $('link-title').value = meta.title || '';
  $('link-description').value = meta.description || '';
  const img = $('preview-img');
  if (meta.previewImage) {
    img.src = meta.previewImage;
    img.classList.remove('hidden');
  } else {
    img.removeAttribute('src');
    img.classList.add('hidden');
  }
}

async function handleStripQueryToggle() {
  if (!rawTabMeta?.url) return;
  const targetUrl = effectiveSaveUrl();
  const reqId = ++previewRequestId;

  clearStatus();
  updateDisplayedUrl();
  $('link-url-display').textContent = `${targetUrl} (refreshing…)`;

  try {
    const fresh = await fetchMetadataViaBrowser(targetUrl);
    if (reqId !== previewRequestId) return;
    if (fresh) {
      currentMeta = {
        ...rawTabMeta,
        title: fresh.title || rawTabMeta.title,
        description: fresh.description ?? '',
        previewImage: fresh.previewImage ?? null,
        siteName: fresh.siteName ?? rawTabMeta.siteName,
        embedUrl: fresh.embedUrl ?? null,
      };
      applyPreviewToUi(currentMeta);
    } else if (targetUrl === rawTabMeta.url) {
      currentMeta = { ...rawTabMeta };
      applyPreviewToUi(currentMeta);
    } else {
      showStatus('Could not refresh preview; kept current metadata.', 'error');
    }
  } catch {
    if (reqId !== previewRequestId) return;
    if (targetUrl === rawTabMeta.url) {
      currentMeta = { ...rawTabMeta };
      applyPreviewToUi(currentMeta);
    } else {
      showStatus('Could not refresh preview; kept current metadata.', 'error');
    }
  } finally {
    if (reqId === previewRequestId) {
      $('link-url-display').textContent = effectiveSaveUrl();
    }
  }
}

async function captureActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  // When opened in a full extension tab, leave URL empty/manual
  if (!tab || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    $('link-url-display').textContent = tab?.url
      ? `Cannot save internal page: ${tab.url}`
      : 'Open a web page tab to capture its link.';
    $('save-link-btn').disabled = true;
    return;
  }

  let meta = {
    url: tab.url,
    title: (tab.title || hostnameOf(tab.url)).slice(0, 200),
    description: '',
    previewImage: null,
    siteName: hostnameOf(tab.url),
  };

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractMetaFromActiveDom,
    });
    const extracted = results?.[0]?.result;
    if (extracted && extracted.url) {
      meta = extracted;
    }
  } catch {
    // Fall back to tab title/url if scripting is disallowed
  }

  const vimeoId = extractVimeoId(meta.url);
  const embedUrl =
    extractYouTubeEmbedUrl(meta.url) ||
    (vimeoId ? `https://player.vimeo.com/video/${vimeoId}` : null);

  rawTabMeta = { ...meta, embedUrl };
  currentMeta = { ...rawTabMeta };
  applyPreviewToUi(currentMeta);
  updateDisplayedUrl();
  $('save-link-btn').disabled = !saveTarget;
}

async function handleSaveLink() {
  if (!currentMeta.url || !saveTarget) return;
  clearStatus();
  const btn = $('save-link-btn');
  btn.disabled = true;
  btn.textContent = 'Saving…';

  try {
    let columnId = null;
    if (saveTarget.kind === 'column') {
      columnId = saveTarget.id;
    } else {
      columnId = findFirstColumnInNode(boardTree, saveTarget.id);
      if (!columnId) {
        const detail = await matryoApi(`/api/boards/${encodeURIComponent(saveTarget.id)}`);
        columnId = detail?.columns?.[0]?.id || null;
      }
    }
    if (!columnId) {
      throw new Error('Selected board has no columns to save into.');
    }

    const finalUrl = effectiveSaveUrl();
    const title = $('link-title').value.trim() || hostnameOf(finalUrl);
    const description = $('link-description').value;
    await matryoApi(`/api/columns/${encodeURIComponent(columnId)}/entries`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'link',
        title,
        description,
        url: finalUrl,
        previewImage: currentMeta.previewImage,
        siteName: currentMeta.siteName,
        embedUrl: currentMeta.embedUrl,
      }),
    });

    showStatus(`Saved “${title}” to ${saveTarget.title}.`, 'success');
    await checkDuplicateLink();
  } catch (err) {
    showStatus(err.message || 'Failed to save link.', 'error');
  } finally {
    btn.textContent = 'Save Link';
    btn.disabled = !currentMeta.url || !saveTarget;
  }
}

async function waitForTabComplete(tabId, timeoutMs = 12000) {
  const existing = await chrome.tabs.get(tabId).catch(() => null);
  if (existing?.status === 'complete') return;

  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    }, timeoutMs);

    const onUpdated = (id, changeInfo) => {
      if (id === tabId && changeInfo.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function fetchMetadataViaBrowser(url) {
  // 1) YouTube oEmbed
  const ytEmbed = extractYouTubeEmbedUrl(url);
  if (ytEmbed) {
    try {
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
        { signal: AbortSignal.timeout(7000) },
      );
      if (res.ok) {
        const d = await res.json();
        return {
          title: (typeof d.title === 'string' && d.title.trim()
            ? d.title.trim()
            : 'YouTube Video'
          ).slice(0, 200),
          description: typeof d.author_name === 'string' ? d.author_name.trim() : '',
          previewImage: safeHttpUrl(d.thumbnail_url),
          siteName: 'YouTube',
          embedUrl: ytEmbed,
        };
      }
    } catch {
      // fall through
    }
  }

  // 2) Vimeo oEmbed
  const vimeoId = extractVimeoId(url);
  if (vimeoId) {
    try {
      const res = await fetch(`https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url)}`, {
        signal: AbortSignal.timeout(7000),
      });
      if (res.ok) {
        const d = await res.json();
        return {
          title: (typeof d.title === 'string' && d.title.trim()
            ? d.title.trim()
            : 'Vimeo Video'
          ).slice(0, 200),
          description: (typeof d.description === 'string' ? d.description.trim() : '').slice(
            0,
            10000,
          ),
          previewImage: safeHttpUrl(d.thumbnail_url),
          siteName: 'Vimeo',
          embedUrl: `https://player.vimeo.com/video/${vimeoId}`,
        };
      }
    } catch {
      // fall through
    }
  }

  // 3) Direct browser-context fetch (includes your Chrome cookies + bypasses CORS via host_permissions)
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      credentials: 'include',
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
        const html = await res.text();
        const parsed = parseOpenGraphHtml(res.url || url, html);
        if (parsed.previewImage || parsed.description) {
          return parsed;
        }
      }
    }
  } catch {
    // fall through to background tab
  }

  // 4) Temporary background tab for JS-rendered / protected pages
  let tabId = null;
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab.id;
    await waitForTabComplete(tabId, 12000);
    // Give client-side meta tags a brief moment to settle
    await new Promise((r) => setTimeout(r, 600));
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: extractMetaFromActiveDom,
    });
    const extracted = results?.[0]?.result;
    if (extracted && (extracted.previewImage || extracted.description || extracted.title)) {
      return {
        title: extracted.title,
        description: extracted.description,
        previewImage: extracted.previewImage,
        siteName: extracted.siteName,
        embedUrl: deriveEmbedUrl(url),
      };
    }
  } finally {
    if (tabId !== null) {
      await chrome.tabs.remove(tabId).catch(() => {});
    }
  }

  return null;
}

/** Returns only the fields that the fetched metadata really changes. */
function refreshedFields(entry, meta, overwriteText) {
  const patch = {};
  for (const field of ['title', 'description']) {
    const mayReplace = overwriteText || !entry[field]?.trim();
    if (mayReplace && meta[field] && meta[field] !== entry[field]) patch[field] = meta[field];
  }
  for (const field of ['previewImage', 'siteName', 'embedUrl']) {
    if (meta[field] && meta[field] !== entry[field]) patch[field] = meta[field];
  }
  return patch;
}

async function handleRefreshSelected() {
  if (!refreshTarget) return;
  clearStatus();
  stopRequested = false;

  const startBtn = $('start-refresh-btn');
  const stopBtn = $('stop-refresh-btn');
  const progressBox = $('refresh-progress');
  const progressBar = $('progress-bar');
  const progressText = $('progress-text');

  startBtn.disabled = true;
  stopBtn.classList.remove('hidden');
  progressBox.classList.remove('hidden');
  progressBar.style.width = '0%';

  try {
    const detail = await matryoApi(`/api/boards/${encodeURIComponent(refreshTarget.id)}`);
    const onlyMissing = $('only-missing-checkbox').checked;
    const overwriteText = $('overwrite-text-checkbox').checked;
    const links = [];
    for (const col of detail.columns || []) {
      for (const entry of col.entries || []) {
        if (entry.type !== 'link' || !entry.url) continue;
        if (onlyMissing && entry.previewImage && entry.description) continue;
        links.push(entry);
      }
    }

    if (links.length === 0) {
      progressText.textContent = 'Nothing to refresh.';
      showStatus('All matching links already have preview data.', 'success');
      return;
    }

    let updated = 0;
    let skipped = 0;

    for (let i = 0; i < links.length; i++) {
      if (stopRequested) {
        showStatus(
          `Stopped after ${i} of ${links.length} (${updated} updated, ${skipped} skipped).`,
          'success',
        );
        return;
      }

      const entry = links[i];
      progressBar.style.width = `${Math.round((i / links.length) * 100)}%`;
      progressText.textContent = `(${i + 1}/${links.length}) ${entry.title || entry.url}`;

      try {
        const meta = await fetchMetadataViaBrowser(entry.url);
        if (meta && (meta.previewImage || meta.description || meta.title)) {
          const patch = refreshedFields(entry, meta, overwriteText);
          if (Object.keys(patch).length === 0) {
            skipped++;
            continue;
          }
          // The batch can run for minutes. The revision makes the server refuse the update if the
          // link was edited since the list was loaded.
          await matryoApi(`/api/entries/${encodeURIComponent(entry.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ ...patch, expectedRevision: entry.revision }),
          });
          updated++;
        } else {
          skipped++;
        }
      } catch {
        skipped++;
      }
    }

    progressBar.style.width = '100%';
    progressText.textContent = `Done: ${updated} updated, ${skipped} skipped.`;
    showStatus(
      `Refreshed ${updated} link${updated === 1 ? '' : 's'} (${skipped} skipped).`,
      'success',
    );
  } catch (err) {
    showStatus(err.message || 'Refresh failed.', 'error');
  } finally {
    startBtn.disabled = !refreshTarget;
    stopBtn.classList.add('hidden');
  }
}

async function loadWorkspace() {
  clearStatus();
  try {
    const data = await matryoApi('/api/boards/tree');
    boardTree = data.tree || [];
    $('auth-notice').classList.add('hidden');
    $('app-content').classList.remove('hidden');
    refreshTreeViews();
    void checkDuplicateLink();
  } catch (err) {
    $('app-content').classList.add('hidden');
    $('auth-notice').classList.remove('hidden');
    $('auth-notice-text').textContent =
      err.status === 401
        ? apiToken
          ? `Your bearer token was rejected by ${serverUrl}. Update it in ⚙ settings or sign in.`
          : `Sign in to Matryo at ${serverUrl} (or paste a bearer token in ⚙ settings), then reopen this extension.`
        : `Could not reach Matryo at ${serverUrl}: ${err.message}`;
  }
}

function switchTab(tab) {
  const isSave = tab === 'save';
  $('tab-save').classList.toggle('active', isSave);
  $('tab-save').setAttribute('aria-selected', String(isSave));
  $('tab-refresh').classList.toggle('active', !isSave);
  $('tab-refresh').setAttribute('aria-selected', String(!isSave));
  $('panel-save').classList.toggle('hidden', !isSave);
  $('panel-refresh').classList.toggle('hidden', isSave);
}

function showVersion() {
  // Prereleases carry their full name in version_name, since Chrome only allows numbers in version.
  const { version, version_name: versionName } = chrome.runtime.getManifest();
  $('extension-version').textContent = `Version ${versionName ?? version}`;
}

async function init() {
  showVersion();
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.serverUrl,
    STORAGE_KEYS.apiToken,
    STORAGE_KEYS.lastSaveTarget,
    STORAGE_KEYS.lastRefreshTarget,
  ]);
  serverUrl = normalizeServerUrl(stored[STORAGE_KEYS.serverUrl]);
  apiToken = String(stored[STORAGE_KEYS.apiToken] || '').trim();
  saveTarget = stored[STORAGE_KEYS.lastSaveTarget] || null;
  refreshTarget = stored[STORAGE_KEYS.lastRefreshTarget] || null;
  $('server-url-input').value = serverUrl;
  $('api-token-input').value = apiToken;
  $('start-refresh-btn').disabled = !refreshTarget;

  $('toggle-settings-btn').addEventListener('click', () => {
    $('settings-panel').classList.toggle('hidden');
  });

  $('save-server-btn').addEventListener('click', async () => {
    serverUrl = normalizeServerUrl($('server-url-input').value);
    apiToken = $('api-token-input').value.trim();
    $('server-url-input').value = serverUrl;
    $('api-token-input').value = apiToken;
    await chrome.storage.local.set({
      [STORAGE_KEYS.serverUrl]: serverUrl,
      [STORAGE_KEYS.apiToken]: apiToken,
    });
    $('settings-panel').classList.add('hidden');
    await loadWorkspace();
  });

  $('open-login-btn').addEventListener('click', async () => {
    await chrome.tabs.create({ url: `${serverUrl}/login` });
  });

  $('tab-save').addEventListener('click', () => switchTab('save'));
  $('tab-refresh').addEventListener('click', () => switchTab('refresh'));

  $('save-tree-filter').addEventListener('input', refreshTreeViews);
  $('refresh-tree-filter').addEventListener('input', refreshTreeViews);
  $('strip-query-checkbox').addEventListener('change', handleStripQueryToggle);

  $('save-link-btn').addEventListener('click', handleSaveLink);
  $('start-refresh-btn').addEventListener('click', handleRefreshSelected);
  $('stop-refresh-btn').addEventListener('click', () => {
    stopRequested = true;
  });

  await Promise.all([loadWorkspace(), captureActiveTab()]);
}

init();
