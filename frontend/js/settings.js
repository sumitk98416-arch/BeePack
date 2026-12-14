/**
 * BeePack — Settings
 * Profile, schedule, bags & items (with RFID tag pairing), notifications and
 * the device/server connection. Same visual language as the dashboard (db-*).
 */

const SETTINGS_SECTIONS = [
  { id: 'profile', label: 'Profile', icon: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>' },
  { id: 'schedule', label: 'Schedule', icon: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>' },
  { id: 'bags', label: 'Bags & items', icon: '<path d="M6 8V6a6 6 0 0 1 12 0v2"/><rect x="4" y="8" width="16" height="14" rx="3"/><path d="M9 13h6"/>' },
  { id: 'notifications', label: 'Notifications', icon: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>' },
  { id: 'connection', label: 'Device & server', icon: '<path d="M4 10a12 12 0 0 1 16 0"/><path d="M7 14a7 7 0 0 1 10 0"/><circle cx="12" cy="18" r="1.4" fill="currentColor" stroke="none"/>' }
];

const USER_TYPES = [
  { id: 'student', label: 'Student', hint: 'College or school' },
  { id: 'employee', label: 'Employee', hint: 'Office or corporate' },
  { id: 'worker', label: 'Worker', hint: 'Field or operations' },
  { id: 'other', label: 'Other', hint: 'Travel, gym, anything' }
];

const WEEK_DAYS = [
  { code: 'mon', short: 'M', label: 'Monday' },
  { code: 'tue', short: 'T', label: 'Tuesday' },
  { code: 'wed', short: 'W', label: 'Wednesday' },
  { code: 'thu', short: 'T', label: 'Thursday' },
  { code: 'fri', short: 'F', label: 'Friday' },
  { code: 'sat', short: 'S', label: 'Saturday' },
  { code: 'sun', short: 'S', label: 'Sunday' }
];

// How alerts reach you
const NOTIFICATION_CHANNELS = [
  { key: 'pushEnabled', title: 'Phone notifications', desc: 'Alerts on your phone from the BeePack app, even when it\'s closed.' },
  { key: 'emailEnabled', title: 'Email alerts', desc: 'Send BeePack alerts to your email.' }
];

// What to be alerted about
const NOTIFICATION_OPTIONS = [
  { key: 'notifyOnMissing', title: 'Missing items', desc: 'When your bag is checked on a bag day and something is missing.' },
  { key: 'notifyOnSecurityAlert', title: 'Security alerts', desc: 'When your bag is opened while guard mode is on.' },
  { key: 'notifyOnBagEvents', title: 'Bag opened or closed', desc: 'Every time your bag is unzipped or zipped up.' },
  { key: 'notifyOnReminders', title: 'Reminders', desc: 'When a packing reminder is due.' }
];

class SettingsManager {
  constructor() {
    this.container = null;
    this.activeTab = 'profile';
    this.schedule = null;
    this.bags = [];
    this.items = [];
    this.notificationSettings = null;
  }

  static esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  async api(path, options = {}) {
    const res = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${window.authManager.token}`, ...(options.headers || {}) }
    });
    return res.json();
  }

  toast(message, tone = 'ok') {
    let el = document.getElementById('appToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'appToast';
      el.className = 'app-toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.dataset.tone = tone;
    el.classList.add('visible');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('visible'), 2400);
  }

  async loadSettingsData() {
    if (!this.container) this.container = document.getElementById('userSettingsView');
    if (!window.authManager || !window.authManager.token) return;
    try {
      const [sch, bags, items, notif, connect] = await Promise.all([
        this.api('/api/user/schedule'),
        this.api('/api/user/bags'),
        this.api('/api/user/items'),
        this.api('/api/notifications/settings'),
        this.api('/api/connect-info').catch(() => ({}))
      ]);
      // The address the phone and the bag should use (the website itself may be on localhost)
      this.phoneAddresses = connect && connect.success ? (connect.addresses || []) : [];
      if (sch.success) this.schedule = sch.schedule;
      if (bags.success) this.bags = bags.bags || [];
      if (items.success) this.items = items.items || [];
      if (notif.success) this.notificationSettings = notif.settings;
      this.render();
    } catch (err) {
      console.error('Failed to load settings data:', err);
      this.toast("Couldn't load your settings. Check your connection.", 'error');
    }
  }

  // ---- render --------------------------------------------------------------

  render() {
    if (!this.container) return;
    if (!SETTINGS_SECTIONS.some(s => s.id === this.activeTab)) this.activeTab = 'profile';
    const icon = (paths) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

    this.container.innerHTML = `
      <div class="db-page st-page">
        <header class="st-header">
          <button class="db-link st-back" id="btnSettingsBackDash">← Dashboard</button>
          <h1 class="db-greeting">Settings</h1>
        </header>
        <div class="st-layout">
          <nav class="st-nav" aria-label="Settings sections">
            ${SETTINGS_SECTIONS.map(s => `
              <button class="st-nav-btn ${this.activeTab === s.id ? 'active' : ''}" data-tab="${s.id}" ${this.activeTab === s.id ? 'aria-current="page"' : ''}>
                ${icon(s.icon)}<span>${s.label}</span>
              </button>`).join('')}
          </nav>
          <div class="st-content">${this.renderSection()}</div>
        </div>
      </div>`;

    this.bindSettingsEvents();
  }

  renderSection() {
    switch (this.activeTab) {
      case 'schedule': return this.renderSchedule();
      case 'bags': return this.renderBags();
      case 'notifications': return this.renderNotifications();
      case 'connection': return this.renderConnection();
      default: return this.renderProfile();
    }
  }

  renderProfile() {
    const e = SettingsManager.esc;
    const user = window.authManager.user || {};
    const current = user.userType || user.useCase || 'student';
    return `
      <section class="db-card st-card">
        <div class="st-card-head"><h2>Profile</h2><p>How BeePack greets you and which items it suggests.</p></div>
        <form id="formUserProfile" class="st-form">
          <label class="st-field">Name
            <input type="text" id="setUserName" class="db-input" value="${e(user.name)}" maxlength="60" required>
          </label>
          <div class="st-field">Email
            <div class="st-readonly">${e(user.email)}</div>
            <span class="st-hint">This is the email you sign in with. It can't be changed here.</span>
          </div>
          <div class="st-field">I use BeePack as a
            <div class="st-options" role="radiogroup">
              ${USER_TYPES.map(t => `
                <label class="st-option ${current === t.id ? 'selected' : ''}">
                  <input type="radio" name="setUserType" value="${t.id}" ${current === t.id ? 'checked' : ''}>
                  <strong>${t.label}</strong><span>${t.hint}</span>
                </label>`).join('')}
            </div>
          </div>
          <div class="st-actions"><button type="submit" class="btn-primary">Save changes</button></div>
        </form>
      </section>
      <section class="db-card st-card st-signout">
        <div><h3>Sign out</h3><p>Sign out of BeePack on this device.</p></div>
        <button class="btn-secondary" id="btnSettingsSignOut">Sign out</button>
      </section>`;
  }

  renderSchedule() {
    const s = this.schedule || {};
    const active = s.activeDays || ['mon', 'tue', 'wed', 'thu', 'fri'];
    return `
      <section class="db-card st-card">
        <div class="st-card-head"><h2>Schedule</h2><p>On these days BeePack checks your bag and alerts you if something's missing.</p></div>
        <form id="formUserSchedule" class="st-form">
          <div class="st-field">Bag days
            <div class="st-days" id="setDaysPicker">
              ${WEEK_DAYS.map(d => `
                <button type="button" class="st-day ${active.includes(d.code) ? 'selected' : ''}" data-day="${d.code}" aria-pressed="${active.includes(d.code)}" title="${d.label}">${d.short}</button>`).join('')}
            </div>
          </div>
          <div class="st-row">
            <label class="st-field">Leave around
              <input type="time" id="setStartTime" class="db-input" value="${s.startTime || '08:30'}">
            </label>
            <label class="st-field">Back around
              <input type="time" id="setEndTime" class="db-input" value="${s.endTime || '17:30'}">
            </label>
          </div>
          <div class="st-actions"><button type="submit" class="btn-primary">Save schedule</button></div>
        </form>
      </section>`;
  }

  renderBags() {
    const e = SettingsManager.esc;
    return `
      ${this.bags.map(bag => {
        const items = this.items.filter(i => i.bagId === bag.id);
        return `
          <section class="db-card st-card st-bag" data-bag-id="${e(bag.id)}">
            <div class="st-bag-head">
              <div>
                <h2>${e(bag.name)}</h2>
                <p>${items.length} ${items.length === 1 ? 'item' : 'items'} · ${items.filter(i => i.rfidPairedAt).length} with a tag</p>
              </div>
              <button class="st-danger-link" data-delete-bag="${e(bag.id)}">Delete bag</button>
            </div>
            ${items.length === 0 ? `<p class="db-empty">No items yet. Add the things you carry in this bag.</p>` : `
              <ul class="st-items">
                ${items.map(item => `
                  <li class="st-item">
                    <div class="st-item-main">
                      <span class="st-item-name">${e(item.name)}</span>
                      ${item.rfidPairedAt
                        ? `<span class="st-tag is-paired">✓ Tag ${e(item.rfidUid)}</span>`
                        : `<span class="st-tag">No tag paired</span>`}
                    </div>
                    <div class="st-item-actions">
                      <button class="${item.rfidPairedAt ? 'st-text-btn' : 'db-pill is-unpaired'} btn-pair-tag" data-item-id="${e(item.id)}">${item.rfidPairedAt ? 'Re-pair' : 'Pair tag'}</button>
                      <button class="st-text-btn st-danger-link" data-delete-item="${e(item.id)}">Remove</button>
                    </div>
                  </li>`).join('')}
              </ul>`}
            <form class="st-inline-form" data-add-item="${e(bag.id)}">
              <input type="text" class="db-input" name="itemName" placeholder="Add an item, e.g. Water bottle" maxlength="60" required aria-label="New item name">
              <button type="submit" class="btn-secondary">Add & pair</button>
            </form>
          </section>`;
      }).join('')}
      <section class="db-card st-card">
        <div class="st-card-head"><h2>New bag</h2><p>Track another bag, like a gym bag or travel backpack.</p></div>
        <form class="st-inline-form" id="formNewBag">
          <input type="text" class="db-input" id="newBagName" placeholder="Bag name, e.g. Gym Duffel" maxlength="40" required aria-label="New bag name">
          <button type="submit" class="btn-primary">Create bag</button>
        </form>
      </section>`;
  }

  renderNotifications() {
    const e = SettingsManager.esc;
    const user = window.authManager.user || {};
    const st = this.notificationSettings || {};
    const anyChannel = st.pushEnabled !== false || st.emailEnabled !== false;
    const phone = window.pushManager ? window.pushManager.statusText() : null;
    const row = (o, disabled) => `
      <label class="st-toggle-row ${disabled ? 'is-disabled' : ''}">
        <div><strong>${o.title}</strong><span>${o.desc}</span></div>
        <span class="switch">
          <input type="checkbox" data-notif-key="${o.key}" ${st[o.key] !== false ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
          <span class="slider"></span>
        </span>
      </label>`;
    return `
      <section class="db-card st-card">
        <div class="st-card-head"><h2>Notifications</h2><p>Emails go to <strong>${e(user.email)}</strong>. Changes save automatically.</p></div>
        <div class="st-toggles">${NOTIFICATION_CHANNELS.map(o => row(o, false)).join('')}</div>
        ${phone ? `
          <div class="st-push-status">
            <span>${e(phone)}</span>
            ${window.pushManager.canTest() ? `<button type="button" class="db-link" id="btnTestPush">Send a test notification</button>` : ''}
          </div>` : ''}
        <h3 class="st-subhead">Alert me about</h3>
        <div class="st-toggles">${NOTIFICATION_OPTIONS.map(o => row(o, !anyChannel)).join('')}</div>
      </section>`;
  }

  // Each bag's secret device key, which the ESP32 sends with every request
  renderDeviceKeys() {
    const e = SettingsManager.esc;
    const withKeys = this.bags.filter(b => b.deviceKey);
    const codes = this.linkCodes || {};
    return `
      <section class="db-card st-card">
        <div class="st-card-head"><h2>Bag devices</h2><p>Connect each bag's BeePack device (ESP32) to your account. Tap <strong>Get code</strong>. Then hold the bag's <strong>BOOT</strong> button for 5 seconds, join the <strong>BeePack-Setup</strong> Wi-Fi on your phone and type the code on the page that opens (or send <code>LINK:&lt;code&gt;</code> over USB).</p></div>
        ${withKeys.length === 0 ? `<p class="db-empty">${this.bags.length ? 'Connect the app to the BeePack server above first.' : 'Create a bag first.'}</p>` : `
          <ul class="st-keys">
            ${withKeys.map(b => {
              const code = codes[b.id] && new Date(codes[b.id].expiresAt) > new Date() ? codes[b.id] : null;
              return `
              <li class="st-key-row">
                <div class="st-key-main">
                  <span class="st-item-name">${e(b.name)}</span>
                  ${code ? `
                    <span class="st-link-code" aria-label="Device code">${e(code.code)}</span>
                    <span class="st-hint">Valid until ${e(new Date(code.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}, works once.</span>`
                  : `<span class="st-hint">${b.deviceLinkedAt ? 'A device is connected.' : 'No device connected yet.'}</span>`}
                </div>
                <div class="st-item-actions">
                  <button class="btn-secondary st-small-btn" data-link-code="${e(b.id)}">${code ? 'New code' : 'Get code'}</button>
                </div>
              </li>`;
            }).join('')}
          </ul>
          <details class="st-advanced">
            <summary>Device keys (advanced)</summary>
            <p class="st-hint">The code above gives the device this key automatically. You can also enter the key yourself (<code>KEY:&lt;key&gt;</code> over USB).</p>
            <ul class="st-keys">
              ${withKeys.map(b => `
                <li class="st-key-row">
                  <div class="st-key-main">
                    <span class="st-item-name">${e(b.name)}</span>
                    <code class="st-key" data-key="${e(b.deviceKey)}" data-shown="false">${e(b.deviceKey.slice(0, 7))}••••••••••••</code>
                  </div>
                  <div class="st-item-actions">
                    <button class="st-text-btn" data-key-show>Show</button>
                    <button class="st-text-btn" data-key-copy="${e(b.deviceKey)}">Copy</button>
                    <button class="st-text-btn st-danger-link" data-key-regen="${e(b.id)}">New key</button>
                  </div>
                </li>`).join('')}
            </ul>
            <p class="st-hint">A new key disconnects the device until it gets the new one (a new code does that).</p>
          </details>`}
      </section>`;
  }

  renderConnection() {
    const e = SettingsManager.esc;
    const lb = window.beepackLocalBackend;
    const serverUrl = lb ? lb.getServerUrl() : '';
    const inApp = !!(lb && lb.isNativeMobileApp && lb.isNativeMobileApp());

    // On the web the page is served by the BeePack server itself, so there's
    // nothing to configure; the address form only applies to the phone app.
    if (!inApp) {
      return `
      <section class="db-card st-card">
        <div class="st-card-head"><h2>Device & server</h2><p>Your bag's BeePack device sends checks to this server.</p></div>
        <div class="st-status-line"><span class="db-device-dot on"></span>Connected to <strong>${e(window.location.origin)}</strong></div>
        ${(this.phoneAddresses || []).length ? `
          <p class="st-hint">Address for the phone app and the bag's device: ${this.phoneAddresses.map(a => `<strong class="st-copyable">${e(a)}</strong>`).join(' or ')}. The phone and the bag must be on the same Wi-Fi as this computer.</p>`
          : `<p class="st-hint">To use the BeePack phone app with this server, enter this server's address in the app. The phone must be on the same network.</p>`}
      </section>
      ${this.renderDeviceKeys()}`;
    }

    return `
      <section class="db-card st-card">
        <div class="st-card-head"><h2>Device & server</h2><p>Your bag's BeePack device sends checks to the BeePack server. Point the app at the same server to see them live.</p></div>
        <div class="st-status-line">
          <span class="db-device-dot ${serverUrl ? 'on' : ''}"></span>
          ${serverUrl ? `Synced with <strong>${e(serverUrl)}</strong>` : 'On this device only (data stays on this phone)'}
        </div>
        <form id="formServerConnection" class="st-form">
          <label class="st-field">Server address
            <input type="url" id="setServerUrl" class="db-input" value="${e(serverUrl)}" placeholder="http://192.168.1.20:3000">
            <span class="st-hint">Use the same address you set on the bag's device. Leave empty to keep data on this device.</span>
          </label>
          <p class="st-hint" id="serverTestResult" role="status"></p>
          <div class="st-actions">
            <button type="button" class="btn-secondary" id="btnTestServer">Test connection</button>
            <button type="submit" class="btn-primary">Save & sign in again</button>
          </div>
        </form>
      </section>
      ${this.renderDeviceKeys()}`;
  }

  // ---- events --------------------------------------------------------------

  // Two-step delete on the same button, instead of a browser confirm() dialog
  armConfirm(btn, action) {
    if (btn.dataset.armed === 'true') {
      btn.disabled = true;
      action();
      return;
    }
    const original = btn.textContent;
    btn.dataset.armed = 'true';
    btn.textContent = 'Confirm?';
    btn.classList.add('armed');
    setTimeout(() => {
      if (!btn.isConnected) return;
      btn.dataset.armed = 'false';
      btn.textContent = original;
      btn.classList.remove('armed');
    }, 3500);
  }

  async pairItemTag(itemId) {
    if (!window.tagPairing) return;
    const item = this.items.find(i => i.id === itemId);
    const result = await window.tagPairing.pair({ itemId, itemName: item ? item.name : 'this item' });
    let saved = !!(result && result.linked);
    if (result && !result.linked) {
      const data = await this.api(`/api/user/items/${encodeURIComponent(itemId)}`, { method: 'PUT', body: JSON.stringify({ rfidUid: result.uid }) }).catch(() => ({}));
      saved = !!data.success;
      if (!saved) this.toast(data.error || 'Could not save the tag.', 'error');
    }
    if (saved) this.toast('Tag paired');
    await this.loadSettingsData();
  }

  bindSettingsEvents() {
    const c = this.container;
    const byId = (id) => document.getElementById(id);

    const back = byId('btnSettingsBackDash');
    if (back) back.addEventListener('click', () => window.appViewManager && window.appViewManager.switchView('dashboard'));

    c.querySelectorAll('.st-nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.getAttribute('data-tab');
        this.render();
      });
    });

    // Profile
    const formProfile = byId('formUserProfile');
    if (formProfile) {
      formProfile.querySelectorAll('.st-option input').forEach(input => {
        input.addEventListener('change', () => {
          formProfile.querySelectorAll('.st-option').forEach(o => o.classList.toggle('selected', o.contains(input) && input.checked));
        });
      });
      formProfile.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = byId('setUserName').value.trim();
        const typeInput = formProfile.querySelector('input[name="setUserType"]:checked');
        const data = await this.api('/api/user/profile', { method: 'PUT', body: JSON.stringify({ name, userType: typeInput ? typeInput.value : undefined }) }).catch(() => ({}));
        if (data.success) {
          window.authManager.user = data.user;
          if (window.authManager.updateNavAuthState) window.authManager.updateNavAuthState();
          this.toast('Profile saved');
        } else {
          this.toast(data.error || 'Could not save your profile.', 'error');
        }
      });
    }
    const signOut = byId('btnSettingsSignOut');
    if (signOut) signOut.addEventListener('click', () => window.authManager.logout());

    // Schedule
    const formSchedule = byId('formUserSchedule');
    if (formSchedule) {
      formSchedule.querySelectorAll('.st-day').forEach(day => {
        day.addEventListener('click', () => {
          day.classList.toggle('selected');
          day.setAttribute('aria-pressed', day.classList.contains('selected'));
        });
      });
      formSchedule.addEventListener('submit', async (e) => {
        e.preventDefault();
        const activeDays = Array.from(formSchedule.querySelectorAll('.st-day.selected')).map(d => d.getAttribute('data-day'));
        if (activeDays.length === 0) {
          this.toast('Pick at least one bag day.', 'error');
          return;
        }
        const data = await this.api('/api/user/schedule', {
          method: 'PUT',
          body: JSON.stringify({ activeDays, startTime: byId('setStartTime').value, endTime: byId('setEndTime').value })
        }).catch(() => ({}));
        if (data.success) {
          this.schedule = data.schedule;
          this.toast('Schedule saved');
        } else {
          this.toast(data.error || 'Could not save your schedule.', 'error');
        }
      });
    }

    // Bags & items
    const formNewBag = byId('formNewBag');
    if (formNewBag) {
      formNewBag.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = byId('newBagName').value.trim();
        if (!name) return;
        const data = await this.api('/api/user/bags', { method: 'POST', body: JSON.stringify({ name }) }).catch(() => ({}));
        if (data.success) {
          this.toast('Bag created');
          await this.loadSettingsData();
        } else {
          this.toast(data.error || 'Could not create the bag.', 'error');
        }
      });
    }

    c.querySelectorAll('[data-add-item]').forEach(form => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = form.itemName.value.trim();
        if (!name) return;
        const data = await this.api('/api/user/items', { method: 'POST', body: JSON.stringify({ bagId: form.getAttribute('data-add-item'), name }) }).catch(() => ({}));
        if (data.success && data.item) {
          this.items.push(data.item);
          await this.pairItemTag(data.item.id);
        } else {
          this.toast(data.error || 'Could not add the item.', 'error');
        }
      });
    });

    c.querySelectorAll('.btn-pair-tag').forEach(btn => {
      btn.addEventListener('click', () => this.pairItemTag(btn.getAttribute('data-item-id')));
    });

    c.querySelectorAll('[data-delete-item]').forEach(btn => {
      btn.addEventListener('click', () => this.armConfirm(btn, async () => {
        await this.api(`/api/user/items/${encodeURIComponent(btn.getAttribute('data-delete-item'))}`, { method: 'DELETE' }).catch(() => {});
        this.toast('Item removed');
        await this.loadSettingsData();
      }));
    });

    c.querySelectorAll('[data-delete-bag]').forEach(btn => {
      btn.addEventListener('click', () => this.armConfirm(btn, async () => {
        await this.api(`/api/user/bags/${encodeURIComponent(btn.getAttribute('data-delete-bag'))}`, { method: 'DELETE' }).catch(() => {});
        this.toast('Bag deleted');
        await this.loadSettingsData();
      }));
    });

    // Notifications (auto-save)
    c.querySelectorAll('[data-notif-key]').forEach(input => {
      input.addEventListener('change', async () => {
        const key = input.getAttribute('data-notif-key');
        const data = await this.api('/api/notifications/settings', { method: 'PUT', body: JSON.stringify({ [key]: input.checked }) }).catch(() => ({}));
        if (data.success) {
          this.notificationSettings = data.settings || { ...(this.notificationSettings || {}), [key]: input.checked };
          this.toast('Saved');
          if (key === 'emailEnabled' || key === 'pushEnabled') this.render();
        } else {
          input.checked = !input.checked;
          this.toast(data.error || "Couldn't save that change.", 'error');
        }
      });
    });

    const testPush = document.getElementById('btnTestPush');
    if (testPush) {
      testPush.addEventListener('click', async () => {
        testPush.disabled = true;
        const data = await this.api('/api/push/test', { method: 'POST' }).catch(() => ({}));
        this.toast(data.success ? 'Test notification sent. Check your phone.' : (data.error || "Couldn't send a test notification."), data.success ? 'ok' : 'error');
        testPush.disabled = false;
      });
    }

    // Device keys
    c.querySelectorAll('[data-key-show]').forEach(btn => {
      btn.addEventListener('click', () => {
        const code = btn.closest('.st-key-row').querySelector('.st-key');
        const shown = code.dataset.shown === 'true';
        const key = code.dataset.key;
        code.textContent = shown ? `${key.slice(0, 7)}••••••••••••` : key;
        code.dataset.shown = String(!shown);
        btn.textContent = shown ? 'Show' : 'Hide';
      });
    });
    c.querySelectorAll('[data-key-copy]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(btn.getAttribute('data-key-copy'));
          this.toast('Key copied');
        } catch (err) {
          this.toast("Couldn't copy. Use Show and copy it by hand.", 'error');
        }
      });
    });
    c.querySelectorAll('[data-key-regen]').forEach(btn => {
      btn.addEventListener('click', () => this.armConfirm(btn, async () => {
        const data = await this.api(`/api/user/bags/${encodeURIComponent(btn.getAttribute('data-key-regen'))}/device-key`, { method: 'POST' }).catch(() => ({}));
        this.toast(data.success ? 'New key created. Enter it on the device.' : (data.error || "Couldn't create a new key."), data.success ? 'ok' : 'error');
        await this.loadSettingsData();
      }));
    });

    // Device codes for connecting a bag's ESP32
    c.querySelectorAll('[data-link-code]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const bagId = btn.getAttribute('data-link-code');
        const data = await this.api(`/api/user/bags/${encodeURIComponent(bagId)}/link-code`, { method: 'POST' }).catch(() => ({}));
        if (data.success) {
          this.linkCodes = { ...(this.linkCodes || {}), [bagId]: { code: data.code, expiresAt: data.expiresAt } };
          this.render();
        } else {
          btn.disabled = false;
          this.toast(data.error || "Couldn't get a code. Check the connection to the server.", 'error');
        }
      });
    });

    // Device & server
    const formServer = byId('formServerConnection');
    if (formServer) {
      const input = byId('setServerUrl');
      const result = byId('serverTestResult');
      const normalize = (v) => (v || '').trim().replace(/\/+$/, '');

      byId('btnTestServer').addEventListener('click', async () => {
        const url = normalize(input.value);
        if (!url) { result.textContent = 'Enter a server address first.'; return; }
        result.textContent = 'Testing…';
        try {
          const res = await fetch(`${url}/api/health`);
          result.textContent = res.ok ? '✓ Server reachable.' : `✗ Server replied with an error (HTTP ${res.status}).`;
        } catch (err) {
          result.textContent = "✗ Couldn't reach the server. Check the address and that you're on the same Wi-Fi.";
        }
      });

      formServer.addEventListener('submit', (e) => {
        e.preventDefault();
        const url = normalize(input.value);
        if (url && !/^https?:\/\//i.test(url)) {
          result.textContent = 'The address must start with http:// or https://';
          return;
        }
        // Sessions belong to one server: sign out of this one first, then switch.
        window.authManager.logout();
        if (window.beepackLocalBackend) window.beepackLocalBackend.setServerUrl(url);
        window.authManager.serverChanged();
        window.authManager.openAuthModal();
      });
    }
  }
}

window.settingsManager = new SettingsManager();
