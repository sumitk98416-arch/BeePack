/**
 * BeePack — Dashboard
 * Shows the real state of the user's bag: what the last check found, each
 * item's status, the bag device's connection, reminders and recent activity.
 * Everything comes from the user's own data; there are no simulators here.
 */

const esc = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function timeAgo(iso) {
  if (!iso) return '';
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 45) return 'just now';
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  if (diff < 172800) return 'yesterday';
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

const ICONS = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  tag: '<path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><circle cx="7.5" cy="7.5" r="1.2" fill="currentColor" stroke="none"/>',
  lockOpen: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  scan: '<path d="M4 10a12 12 0 0 1 16 0"/><path d="M7 14a7 7 0 0 1 10 0"/><circle cx="12" cy="18" r="1.4" fill="currentColor" stroke="none"/>',
  settings: '<path d="M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.3a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.1a2 2 0 0 1 1 1.7v.5a2 2 0 0 1-1 1.7l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.3a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.3a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.7v-.5a2 2 0 0 1 1-1.7l.2-.1a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.3a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  siren: '<path d="M7 18v-6a5 5 0 1 1 10 0v6"/><path d="M5 21a1 1 0 0 1-1-1v-1a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1z"/><path d="M21 12h1M18.5 4.5 18 5M2 12h1M12 2v1M4.9 4.9l.7.7"/>'
};
const icon = (name, size = 18) => `<svg class="db-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

const ACTIVITY_META = {
  BAG_OPENED: { icon: 'lockOpen', tone: 'warn' },
  BAG_CLOSED: { icon: 'lock', tone: 'ok' },
  ITEM_ADDED: { icon: 'plus', tone: 'info' },
  ITEM_RETURNED: { icon: 'check', tone: 'ok' },
  ITEM_REMOVED: { icon: 'minus', tone: 'warn' },
  REMINDER_CREATED: { icon: 'bell', tone: 'info' },
  REMINDER_FIRED: { icon: 'bell', tone: 'warn' },
  SECURITY_ALERT: { icon: 'siren', tone: 'danger' },
  GUARD_ON: { icon: 'shield', tone: 'info' },
  GUARD_OFF: { icon: 'shield', tone: 'info' }
};

const AUTO_REFRESH_MS = 30000;

class DashboardManager {
  constructor() {
    this.container = null;
    this.currentBag = null;
    this.bags = [];
    this.items = [];
    this.scans = [];
    this.schedule = null;
    this.isTodayActive = true;
    this.reminders = [];
    this.activities = [];
    this.loaded = false;
  }

  init() {
    this.container = document.getElementById('userDashboardView');
  }

  async api(path, options = {}) {
    const res = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${window.authManager.token}`, ...(options.headers || {}) }
    });
    return res.json();
  }

  async loadDashboardData() {
    if (!this.container) this.container = document.getElementById('userDashboardView');
    if (!window.authManager || !window.authManager.token) return;
    if (!this.loaded) this.renderLoading();

    try {
      const [sch, bags, scans, rems, acts] = await Promise.all([
        this.api('/api/user/schedule'),
        this.api('/api/user/bags'),
        this.api('/api/user/scans'),
        this.api('/api/reminders'),
        this.api('/api/activity?limit=20')
      ]);

      if (sch.success) {
        this.schedule = sch.schedule;
        this.isTodayActive = sch.isTodayActive !== false;
      }
      if (bags.success) {
        this.bags = bags.bags || [];
        const keep = this.currentBag && this.bags.find(b => b.id === this.currentBag.id);
        this.currentBag = keep || this.bags.find(b => b.isDefault) || this.bags[0] || null;
      }
      this.scans = scans.success ? (scans.scans || []) : [];
      this.reminders = rems.success ? (rems.reminders || []) : [];
      this.activities = acts.success ? (acts.activities || []) : [];

      this.items = [];
      if (this.currentBag) {
        const items = await this.api(`/api/user/items?bagId=${encodeURIComponent(this.currentBag.id)}`);
        if (items.success) this.items = items.items || [];
      }

      this.loaded = true;
      this.render();
      this.startAutoRefresh();
    } catch (err) {
      console.error('Dashboard data load error:', err);
      this.renderError();
    }
  }

  renderLoading() {
    if (!this.container) return;
    this.container.innerHTML = `
      <div class="db-page">
        <div class="db-skeleton db-skeleton-title"></div>
        <div class="db-skeleton db-skeleton-card"></div>
        <div class="db-grid"><div class="db-skeleton db-skeleton-card tall"></div><div class="db-skeleton db-skeleton-card tall"></div></div>
      </div>`;
  }

  renderError() {
    if (!this.container) return;
    this.container.innerHTML = `
      <div class="db-page">
        <div class="db-card db-empty-state">
          <h2>Couldn't load your dashboard</h2>
          <p>Check your connection and try again.</p>
          <button class="btn-primary" id="dbRetry">${icon('refresh', 16)}<span>Try again</span></button>
        </div>
      </div>`;
    const retry = document.getElementById('dbRetry');
    if (retry) retry.addEventListener('click', () => this.loadDashboardData());
  }

  // ---- derived state -------------------------------------------------------

  bagScans() {
    if (!this.currentBag) return [];
    return this.scans.filter(s => s.bagId === this.currentBag.id);
  }

  bagState() {
    const paired = this.items.filter(i => i.rfidPairedAt);
    const unpaired = this.items.filter(i => !i.rfidPairedAt);
    const lastScan = this.bagScans()[0] || null;
    const seen = new Set(((lastScan && lastScan.scannedUids) || []).map(u => String(u).toUpperCase()));
    const statusOf = (item) => {
      if (!item.rfidPairedAt) return 'unpaired';
      if (!lastScan) return 'unchecked';
      return seen.has(String(item.rfidUid || '').toUpperCase()) ? 'present' : 'missing';
    };
    const missing = paired.filter(i => statusOf(i) === 'missing');
    const present = paired.filter(i => statusOf(i) === 'present');

    let state;
    if (this.items.length === 0) state = 'empty';
    else if (paired.length === 0) state = 'setup';
    else if (!lastScan) state = 'waiting';
    else state = missing.length ? 'missing' : 'ok';

    return { state, paired, unpaired, missing, present, lastScan, statusOf };
  }

  deviceInfo() {
    const hwScans = this.bagScans().filter(s => /hardware|esp32/i.test(s.source || ''));
    const bagEvent = this.activities.find(a => a.type === 'BAG_OPENED' || a.type === 'BAG_CLOSED') || null;
    const times = [hwScans[0] && hwScans[0].timestamp, bagEvent && bagEvent.timestamp].filter(Boolean).map(t => new Date(t).getTime());
    const lastSeen = times.length ? new Date(Math.max(...times)).toISOString() : null;
    const online = lastSeen && (Date.now() - new Date(lastSeen).getTime()) < 15 * 60 * 1000;
    const battery = hwScans[0] && typeof hwScans[0].batteryLevel === 'number' ? hwScans[0].batteryLevel : null;
    const bag = this.currentBag || {};
    const isOpen = typeof bag.isOpen === 'boolean' ? bag.isOpen : (bagEvent ? bagEvent.type === 'BAG_OPENED' : null);
    // A security alert stays shown until the bag is closed again or guard mode is switched off
    const alert = this.activities.find(a => a.type === 'SECURITY_ALERT') || null;
    const after = (a, b) => a && b && new Date(a.timestamp) > new Date(b.timestamp);
    const cleared = this.activities.find(a => (a.type === 'BAG_CLOSED' || a.type === 'GUARD_OFF') && after(a, alert));
    const securityAlert = alert && !cleared && isOpen ? alert : null;
    return { lastSeen, online, battery, bagEvent, isOpen, guardMode: !!bag.guardMode, securityAlert };
  }

  scheduleText() {
    const s = this.schedule;
    if (!s) return '';
    if (!this.isTodayActive) return 'Day off today';
    return s.startTime ? `Bag day · leaving around ${s.startTime}` : 'Bag day';
  }

  // ---- render --------------------------------------------------------------

  render() {
    if (!this.container) return;
    const user = window.authManager.user || { name: '' };
    const firstName = (user.name || '').split(' ')[0] || 'there';
    const now = new Date();
    const hour = now.getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const dateText = now.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    const scheduleText = this.scheduleText();

    this.container.innerHTML = `
      <div class="db-page">
        <header class="db-header">
          <div>
            <h1 class="db-greeting">${greeting}, ${esc(firstName)}</h1>
            <p class="db-sub">${esc(dateText)}${scheduleText ? ` <span class="db-dot">·</span> <span class="${this.isTodayActive ? 'db-sub-accent' : ''}">${esc(scheduleText)}</span>` : ''}</p>
          </div>
          ${this.bags.length ? `
            <div class="db-bag-picker">
              <select id="dashBagSelector" class="db-select" aria-label="Choose bag">
                ${this.bags.map(b => `<option value="${esc(b.id)}" ${this.currentBag && b.id === this.currentBag.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}
              </select>
              <button class="db-icon-btn" id="btnDashSettings" title="Bag settings" aria-label="Bag settings">${icon('settings', 18)}</button>
            </div>` : ''}
        </header>

        ${this.bags.length === 0 ? this.renderNoBag() : `
          ${this.renderStatus()}
          <div class="db-grid">
            <div class="db-col">${this.renderItems()}</div>
            <div class="db-col">
              ${this.renderDevice()}
              ${this.renderReminders()}
              ${this.renderActivity()}
            </div>
          </div>`}
      </div>
      ${this.renderReminderModal()}
    `;

    this.bindEvents();
  }

  renderNoBag() {
    return `
      <div class="db-card db-empty-state">
        <h2>Set up your first bag</h2>
        <p>Add a bag and the things you carry in it, then pair their tags.</p>
        <button class="btn-primary" data-go-settings="bags">Set up a bag</button>
      </div>`;
  }

  renderStatus() {
    const { state, paired, unpaired, missing, present, lastScan } = this.bagState();
    const device = this.deviceInfo();
    const total = paired.length;
    const pct = total ? Math.round((present.length / total) * 100) : 0;
    const C = 2 * Math.PI * 34;

    const copy = {
      empty: { title: 'Add the things you carry', text: 'BeePack checks for them every time you close your bag.', action: '<button class="btn-primary" data-go-settings="bags">Add items</button>' },
      setup: { title: 'Pair your tags to start', text: `Stick a tag on each item, then pair it. ${unpaired.length} ${unpaired.length === 1 ? 'item needs' : 'items need'} a tag.`, action: '<button class="btn-primary" data-go-settings="bags">Pair tags</button>' },
      waiting: { title: 'Waiting for the first check', text: "Close your bag's zipper or press its scan button. BeePack will check everything inside.", action: '' },
      ok: { title: 'All packed', text: `All ${total} ${total === 1 ? 'item is' : 'items are'} in your bag.`, action: '' },
      missing: { title: `${missing.length} ${missing.length === 1 ? 'item' : 'items'} missing`, text: 'These weren\'t in your bag at the last check:', action: '' }
    }[state];

    const meta = [];
    if (lastScan) meta.push(`Checked ${timeAgo(lastScan.timestamp)}`);
    if (device.bagEvent) meta.push(`Zipper ${device.bagEvent.type === 'BAG_OPENED' ? 'opened' : 'closed'} ${timeAgo(device.bagEvent.timestamp)}`);
    if (unpaired.length && state !== 'setup' && state !== 'empty') meta.push(`${unpaired.length} ${unpaired.length === 1 ? 'item' : 'items'} without a tag`);

    const ring = (state === 'ok' || state === 'missing') ? `
      <div class="db-ring" aria-label="${present.length} of ${total} items in bag">
        <svg viewBox="0 0 80 80"><circle class="db-ring-track" cx="40" cy="40" r="34"/><circle class="db-ring-value" cx="40" cy="40" r="34" stroke-dasharray="${(C * pct) / 100} ${C}"/></svg>
        <div class="db-ring-label"><strong>${present.length}</strong><span>of ${total}</span></div>
      </div>` : `<div class="db-status-icon">${icon(state === 'waiting' ? 'scan' : 'tag', 30)}</div>`;

    return `
      <section class="db-card db-status is-${state}" aria-live="polite">
        ${ring}
        <div class="db-status-body">
          <h2 class="db-status-title">${copy.title}</h2>
          <p class="db-status-text">${copy.text}</p>
          ${state === 'missing' ? `<div class="db-chips">${missing.map(i => `<span class="db-chip is-missing">${esc(i.name)}</span>`).join('')}</div>` : ''}
          ${meta.length ? `<p class="db-status-meta">${meta.map(esc).join(' <span class="db-dot">·</span> ')}</p>` : ''}
        </div>
        ${copy.action ? `<div class="db-status-actions">${copy.action}</div>` : ''}
        <button class="db-icon-btn db-status-refresh" id="btnDashRefresh" title="Refresh" aria-label="Refresh">${icon('refresh', 18)}</button>
      </section>`;
  }

  renderItems() {
    const { statusOf } = this.bagState();
    const label = { present: 'In bag', missing: 'Missing', unchecked: 'Not checked yet', unpaired: 'Tag not paired' };
    const order = { missing: 0, unpaired: 1, unchecked: 2, present: 3 };
    const items = [...this.items].sort((a, b) => order[statusOf(a)] - order[statusOf(b)] || a.name.localeCompare(b.name));

    return `
      <section class="db-card">
        <div class="db-card-head">
          <h3>In this bag <span class="db-count">${this.items.length}</span></h3>
          <button class="db-link" data-go-settings="bags">Manage</button>
        </div>
        ${items.length === 0 ? `<p class="db-empty">No items yet. Add the things you carry in this bag.</p>` : `
          <ul class="db-items">
            ${items.map(item => {
              const st = statusOf(item);
              return `
                <li class="db-item is-${st}">
                  <span class="db-item-dot" aria-hidden="true"></span>
                  <div class="db-item-main">
                    <span class="db-item-name">${esc(item.name)}</span>
                    ${item.category ? `<span class="db-item-cat">${esc(item.category)}</span>` : ''}
                  </div>
                  ${st === 'unpaired'
                    ? `<button class="db-pill is-unpaired" data-go-settings="bags">Pair tag</button>`
                    : `<span class="db-pill is-${st}">${label[st]}</span>`}
                </li>`;
            }).join('')}
          </ul>`}
      </section>`;
  }

  renderDevice() {
    const d = this.deviceInfo();
    const status = !d.lastSeen ? 'never' : d.online ? 'online' : 'idle';
    const title = { never: 'Not connected yet', online: 'Connected', idle: 'Connected' }[status];
    const bagState = d.isOpen === null ? null : d.isOpen ? 'Open' : 'Closed';
    return `
      <section class="db-card db-device is-${status}${d.securityAlert ? ' has-alert' : ''}">
        <div class="db-card-head">
          <h3>Your bag</h3>
          <span class="db-device-state"><span class="db-device-dot"></span>${title}</span>
        </div>
        ${d.securityAlert ? `
          <div class="db-alert" role="alert">
            ${icon('siren', 18)}
            <div><strong>Opened while guard mode was on</strong><span>${esc(timeAgo(d.securityAlert.timestamp))}. If this wasn't you, check your bag.</span></div>
          </div>` : ''}
        ${status === 'never' ? `
          <p class="db-empty">Your bag hasn't checked in yet. Connect its BeePack device to see live checks here.</p>
          <button class="db-link" data-go-settings="connection">Set up device</button>` : `
          <dl class="db-stats">
            ${bagState ? `<div><dt>Bag</dt><dd class="db-bag-state is-${bagState.toLowerCase()}">${bagState}</dd></div>` : ''}
            <div><dt>Last seen</dt><dd>${esc(timeAgo(d.lastSeen))}</dd></div>
            ${d.battery !== null ? `<div><dt>Battery</dt><dd>${esc(d.battery)}%</dd></div>` : ''}
          </dl>`}
        ${this.currentBag ? `
          <label class="db-guard">
            <span class="db-guard-text">
              <span class="db-guard-title">${icon('shield', 16)} Guard mode</span>
              <span class="db-guard-desc">${d.guardMode ? "You'll get an alert if the bag is opened." : 'Turn on to get an alert if your bag is opened.'}</span>
            </span>
            <span class="switch"><input type="checkbox" id="chkGuardMode" ${d.guardMode ? 'checked' : ''} aria-label="Guard mode"><span class="slider"></span></span>
          </label>` : ''}
      </section>`;
  }

  renderReminders() {
    const itemName = (id) => (this.items.find(i => i.id === id || i.itemId === id) || {}).name;
    const upcoming = this.reminders
      .filter(r => (r.status || 'PENDING') === 'PENDING')
      .sort((a, b) => new Date(a.reminderTime) - new Date(b.reminderTime));

    return `
      <section class="db-card">
        <div class="db-card-head">
          <h3>Reminders</h3>
          <button class="db-link" id="btnOpenReminderModal" ${this.items.length ? '' : 'disabled'}>${icon('plus', 14)} Add</button>
        </div>
        ${upcoming.length === 0 ? `<p class="db-empty">No upcoming reminders.</p>` : `
          <ul class="db-list">
            ${upcoming.slice(0, 5).map(r => `
              <li class="db-list-row">
                <span class="db-list-icon">${icon('bell', 16)}</span>
                <div class="db-list-main">
                  <span class="db-list-title">${esc(r.message || `Pack ${itemName(r.itemId) || 'your item'}`)}</span>
                  <span class="db-list-sub">${esc(new Date(r.reminderTime).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}${itemName(r.itemId) ? ` · ${esc(itemName(r.itemId))}` : ''}</span>
                </div>
                <button class="db-icon-btn small" data-delete-reminder="${esc(r.reminderId || r.id)}" title="Delete reminder" aria-label="Delete reminder">${icon('trash', 15)}</button>
              </li>`).join('')}
          </ul>`}
      </section>`;
  }

  renderActivity() {
    const items = this.activities.slice(0, 6);
    return `
      <section class="db-card">
        <div class="db-card-head"><h3>Recent activity</h3></div>
        ${items.length === 0 ? `<p class="db-empty">Nothing yet. Bag checks and zipper events will show up here.</p>` : `
          <ul class="db-list">
            ${items.map(a => {
              const m = ACTIVITY_META[a.type] || { icon: 'scan', tone: 'info' };
              return `
                <li class="db-list-row">
                  <span class="db-list-icon tone-${m.tone}">${icon(m.icon, 16)}</span>
                  <div class="db-list-main">
                    <span class="db-list-title">${esc(a.details || a.type)}</span>
                    <span class="db-list-sub">${esc(timeAgo(a.timestamp))}</span>
                  </div>
                </li>`;
            }).join('')}
          </ul>`}
      </section>`;
  }

  renderReminderModal() {
    const defaultTime = (() => { const d = new Date(Date.now() + 3600000); return `${String(d.getHours()).padStart(2, '0')}:00`; })();
    return `
      <div id="addReminderModalOverlay" class="auth-modal-overlay">
        <div class="auth-modal-card db-modal" role="dialog" aria-modal="true" aria-labelledby="dbReminderTitle">
          <button class="auth-modal-close" id="btnCloseReminderModal" aria-label="Close">✕</button>
          <h2 class="auth-modal-title" id="dbReminderTitle">New reminder</h2>
          <p class="auth-modal-desc">BeePack will email you at this time, today or tomorrow if it has already passed.</p>
          <form id="formAddReminder" class="db-form">
            <label>Item
              <select id="reminderItemSelect" class="db-select">
                ${this.items.map(i => `<option value="${esc(i.id)}">${esc(i.name)}</option>`).join('')}
              </select>
            </label>
            <label>Time
              <input type="time" id="reminderTimeInput" class="db-input" value="${defaultTime}" required>
            </label>
            <label>Note <span class="db-optional">(optional)</span>
              <input type="text" id="reminderMessageInput" class="db-input" maxlength="120" placeholder="e.g. Charger for the lab">
            </label>
            <button type="submit" class="btn-primary db-form-submit">Save reminder</button>
          </form>
        </div>
      </div>`;
  }

  // ---- events --------------------------------------------------------------

  goToSettings(tab) {
    if (window.settingsManager && tab) window.settingsManager.activeTab = tab;
    if (window.appViewManager) window.appViewManager.switchView('settings');
  }

  async toggleGuard(input) {
    if (!this.currentBag) return;
    const wanted = input.checked;
    input.disabled = true;
    try {
      const res = await this.api(`/api/user/bags/${encodeURIComponent(this.currentBag.id)}/guard`, { method: 'POST', body: JSON.stringify({ guardMode: wanted }) });
      if (!res.success) throw new Error(res.error || 'Could not change guard mode.');
      Object.assign(this.currentBag, res.bag);
      if (window.settingsManager) window.settingsManager.toast(wanted ? "Guard mode is on. You'll be alerted if the bag is opened." : 'Guard mode is off.');
      this.loadDashboardData();
    } catch (err) {
      input.checked = !wanted;
      input.disabled = false;
      if (window.settingsManager) window.settingsManager.toast(err.message, 'error');
    }
  }

  // Keep the bag status live while the dashboard is on screen
  startAutoRefresh() {
    if (this.refreshTimer) return;
    this.refreshTimer = setInterval(() => {
      const visible = this.container && this.container.style.display !== 'none' && document.visibilityState === 'visible';
      const typing = document.querySelector('#addReminderModalOverlay.open');
      if (visible && !typing && window.authManager && window.authManager.token) this.loadDashboardData();
    }, AUTO_REFRESH_MS);
  }

  bindEvents() {
    const c = this.container;

    const selector = document.getElementById('dashBagSelector');
    if (selector) {
      selector.addEventListener('change', (e) => {
        this.currentBag = this.bags.find(b => b.id === e.target.value) || this.currentBag;
        this.loadDashboardData();
      });
    }

    const btnSettings = document.getElementById('btnDashSettings');
    if (btnSettings) btnSettings.addEventListener('click', () => this.goToSettings('bags'));

    c.querySelectorAll('[data-go-settings]').forEach(el => {
      el.addEventListener('click', () => this.goToSettings(el.getAttribute('data-go-settings')));
    });

    const refresh = document.getElementById('btnDashRefresh');
    if (refresh) refresh.addEventListener('click', () => this.loadDashboardData());

    const guard = document.getElementById('chkGuardMode');
    if (guard) guard.addEventListener('change', () => this.toggleGuard(guard));

    c.querySelectorAll('[data-delete-reminder]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await this.api(`/api/reminders/${encodeURIComponent(btn.getAttribute('data-delete-reminder'))}`, { method: 'DELETE' }).catch(() => {});
        this.loadDashboardData();
      });
    });

    const modal = document.getElementById('addReminderModalOverlay');
    const openBtn = document.getElementById('btnOpenReminderModal');
    const closeBtn = document.getElementById('btnCloseReminderModal');
    if (openBtn && modal) openBtn.addEventListener('click', () => modal.classList.add('open'));
    if (closeBtn && modal) closeBtn.addEventListener('click', () => modal.classList.remove('open'));
    if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('open'); });

    const form = document.getElementById('formAddReminder');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const [h, m] = document.getElementById('reminderTimeInput').value.split(':');
        const due = new Date();
        due.setHours(parseInt(h, 10), parseInt(m, 10), 0, 0);
        // A time that has already passed today means tomorrow, not "send now"
        if (due <= new Date()) due.setDate(due.getDate() + 1);
        const data = await this.api('/api/reminders', {
          method: 'POST',
          body: JSON.stringify({
            itemId: document.getElementById('reminderItemSelect').value,
            reminderTime: due.toISOString(),
            message: document.getElementById('reminderMessageInput').value.trim()
          })
        }).catch(() => ({}));
        if (data.success) {
          modal.classList.remove('open');
          this.loadDashboardData();
        } else {
          alert(data.error || 'Could not save the reminder.');
        }
      });
    }
  }
}

window.dashboardManager = new DashboardManager();
document.addEventListener('DOMContentLoaded', () => {
  window.dashboardManager.init();
});
