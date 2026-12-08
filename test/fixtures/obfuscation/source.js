// A small popup script, written for the obfuscation fixtures of mv3-remote-code-check.
const STORAGE_KEY = 'settings';
const DEFAULTS = { theme: 'light', fontSize: 14, showBadge: true, blocked: [] };
const MESSAGES = {
  saved: 'Settings saved',
  failed: 'Could not save the settings',
  invalidHost: 'Enter a host name such as example.com',
  confirmClear: 'Remove every blocked host?',
};
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const SPACE = /[\s  -​]+/g;

class Store {
  constructor(area) {
    this.area = area;
    this.cache = null;
    this.listeners = new Set();
  }
  async load() {
    if (this.cache) return this.cache;
    const data = await this.area.get(STORAGE_KEY);
    this.cache = { ...DEFAULTS, ...(data[STORAGE_KEY] || {}) };
    return this.cache;
  }
  async save(patch) {
    const next = { ...(await this.load()), ...patch };
    await this.area.set({ [STORAGE_KEY]: next });
    this.cache = next;
    for (const listener of this.listeners) listener(next);
    return next;
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

function normalizeHost(input) {
  const text = String(input).replace(SPACE, '').toLowerCase();
  try {
    return new URL(text.includes('://') ? text : `https://${text}`).hostname;
  } catch {
    return '';
  }
}

function hashColor(name) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `hsl(${hash % 360}, 60%, 45%)`;
}

function render(root, settings, onRemove) {
  root.textContent = '';
  const list = document.createElement('ul');
  list.className = 'hosts';
  settings.blocked
    .slice()
    .sort((a, b) => a.localeCompare(b))
    .forEach((host) => {
      const item = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = hashColor(host);
      const label = document.createElement('span');
      label.textContent = host;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Remove';
      button.addEventListener('click', () => onRemove(host));
      item.append(dot, label, button);
      list.append(item);
    });
  root.append(list);
  document.documentElement.dataset.theme = settings.theme;
  document.documentElement.style.fontSize = `${settings.fontSize}px`;
}

function toast(text, isError = false) {
  const node = document.getElementById('toast');
  if (!node) return;
  node.textContent = text;
  node.classList.toggle('error', isError);
  node.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (node.hidden = true), 2500);
}

async function main() {
  const store = new Store(chrome.storage.sync);
  const root = document.getElementById('hosts');
  const form = document.getElementById('add');
  const input = form.querySelector('input[name="host"]');
  const remove = async (host) => {
    const settings = await store.load();
    await store.save({ blocked: settings.blocked.filter((h) => h !== host) });
  };
  store.subscribe((settings) => render(root, settings, remove));
  render(root, await store.load(), remove);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const host = normalizeHost(input.value);
    if (!HOST.test(host)) return toast(MESSAGES.invalidHost, true);
    try {
      const settings = await store.load();
      if (!settings.blocked.includes(host)) await store.save({ blocked: [...settings.blocked, host] });
      input.value = '';
      toast(MESSAGES.saved);
    } catch (error) {
      console.error(error);
      toast(MESSAGES.failed, true);
    }
  });
  document.getElementById('clear').addEventListener('click', async () => {
    if (confirm(MESSAGES.confirmClear)) await store.save({ blocked: [] });
  });
  document.getElementById('theme').addEventListener('change', (event) => store.save({ theme: event.target.value }));
  chrome.runtime.sendMessage({ type: 'popup-opened', at: Date.now() });
}

document.addEventListener('DOMContentLoaded', main);
