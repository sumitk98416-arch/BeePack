/**
 * BeePack — Phone notifications (Android / iPhone app)
 *
 * After sign-in, the app asks for permission to send notifications, registers
 * the phone with Firebase and gives its push token to the BeePack server.
 * Alerts (missing items, bag opened in guard mode, reminders) then arrive even
 * when the app is closed. Signing out stops them on this phone.
 *
 * Turned on by BEEPACK_CONFIG.pushNotifications in js/config.js, once Firebase
 * is set up for the app (android/app/google-services.json, see the README):
 * without that file, registering would crash the Android app.
 */
class PushManager {
  constructor() {
    this.state = 'off';          // web | not-configured | server-off | unsupported | denied | registering | on | error
    this.serverEnabled = false;  // the server has a Firebase key
    this.token = null;
    this.listening = false;
    try { this.token = localStorage.getItem('rb_push_token'); } catch (e) { /* ignore */ }
  }

  static isNativeApp() {
    try { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); } catch (e) { return false; }
  }

  plugin() {
    const cap = window.Capacitor;
    if (!cap) return null;
    if (cap.Plugins && cap.Plugins.PushNotifications) return cap.Plugins.PushNotifications;
    if (typeof cap.registerPlugin === 'function' && cap.isPluginAvailable && cap.isPluginAvailable('PushNotifications')) {
      return cap.registerPlugin('PushNotifications');
    }
    return null;
  }

  init() {
    if (!window.authManager) return;
    window.authManager.onAuthChange((user) => { if (user) this.enable(); });
  }

  setState(state) {
    this.state = state;
    // Settings shows this phone's status
    if (window.settingsManager && window.appViewManager && window.appViewManager.currentView === 'settings' && window.settingsManager.render) {
      window.settingsManager.render();
    }
  }

  async loadServerConfig() {
    try {
      const data = await (await fetch('/api/push/config')).json();
      this.serverEnabled = !!(data && data.enabled);
    } catch (e) {
      this.serverEnabled = false;
    }
  }

  async enable() {
    await this.loadServerConfig();
    if (!PushManager.isNativeApp()) return this.setState('web');
    const config = window.BEEPACK_CONFIG || {};
    if (!config.pushNotifications) return this.setState('not-configured');
    if (!this.serverEnabled) return this.setState('server-off');
    const plugin = this.plugin();
    if (!plugin) return this.setState('unsupported');

    try {
      this.listen(plugin);
      if (window.Capacitor.getPlatform && window.Capacitor.getPlatform() === 'android' && plugin.createChannel) {
        // Android notification channels: security alerts are the loudest
        await plugin.createChannel({ id: 'beepack_alerts', name: 'Bag alerts', description: 'Missing items, reminders and bag events', importance: 4, visibility: 1, vibration: true }).catch(() => {});
        await plugin.createChannel({ id: 'beepack_security', name: 'Security alerts', description: 'Your bag was opened while guard mode was on', importance: 5, visibility: 1, vibration: true }).catch(() => {});
      }

      let permission = await plugin.checkPermissions();
      if (permission.receive === 'prompt' || permission.receive === 'prompt-with-rationale') {
        permission = await plugin.requestPermissions();
      }
      if (permission.receive !== 'granted') return this.setState('denied');

      this.setState('registering');
      await plugin.register(); // the token arrives in the 'registration' listener
    } catch (err) {
      console.warn('Phone notifications could not be set up:', err);
      this.setState('error');
    }
  }

  listen(plugin) {
    if (this.listening) return;
    this.listening = true;

    plugin.addListener('registration', (t) => this.saveToken(t.value));
    plugin.addListener('registrationError', (err) => {
      console.warn('Push registration failed:', err);
      this.setState('error');
    });

    // Arrives while the app is open: show it inside the app and refresh the dashboard
    plugin.addListener('pushNotificationReceived', (notification) => {
      const data = notification.data || {};
      const text = [notification.title, notification.body].filter(Boolean).join(': ');
      if (window.settingsManager && text) window.settingsManager.toast(text, data.type === 'SECURITY_ALERT' || data.type === 'MISSING_ITEM' ? 'error' : 'ok');
      if (window.dashboardManager && window.appViewManager && window.appViewManager.currentView === 'dashboard') {
        window.dashboardManager.loadDashboardData();
      }
    });

    // The user tapped a notification: open the dashboard
    plugin.addListener('pushNotificationActionPerformed', () => {
      if (window.appViewManager && window.authManager && window.authManager.user) {
        window.appViewManager.switchView('dashboard');
      }
    });
  }

  async saveToken(token) {
    if (!token || !window.authManager || !window.authManager.token) return;
    try {
      const platform = (window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform()) || 'unknown';
      const res = await fetch('/api/push/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${window.authManager.token}` },
        body: JSON.stringify({ token, platform })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.token = token;
      try { localStorage.setItem('rb_push_token', token); } catch (e) { /* ignore */ }
      this.setState('on');
    } catch (err) {
      console.warn('Could not save the push token:', err);
      this.setState('error');
    }
  }

  // Called by sign-out (while the session still works): this phone stops getting that account's alerts
  async beforeSignOut(sessionToken) {
    if (!this.token || !sessionToken) return;
    try {
      await fetch('/api/push/unregister', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({ token: this.token })
      });
    } catch (e) { /* offline: the token moves to the next account that signs in here */ }
    if (this.state === 'on') this.state = 'off';
  }

  canTest() {
    return this.serverEnabled;
  }

  statusText() {
    return {
      web: this.serverEnabled ? 'Phone notifications work in the BeePack app on your phone.' : null,
      'not-configured': "Notifications aren't set up in this build of the app yet.",
      'server-off': "The BeePack server doesn't have phone notifications set up yet.",
      unsupported: "This version of the app can't receive notifications.",
      denied: 'Notifications are blocked for BeePack. Allow them in your phone\'s settings, then reopen the app.',
      registering: 'Setting up notifications on this phone…',
      on: 'This phone gets BeePack notifications.',
      error: "Couldn't set up notifications on this phone. Reopen the app to try again.",
      off: null
    }[this.state] || null;
  }
}

window.pushManager = new PushManager();
document.addEventListener('DOMContentLoaded', () => window.pushManager.init());
