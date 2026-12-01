/**
 * BeePack — Sign-in & session manager
 *
 * Sign-in is with Google:
 * - Web: the Google Identity Services button returns an ID token.
 * - Android/iOS app: native Google sign-in (@capgo/capacitor-social-login).
 * The server checks the token with Google and returns a BeePack session.
 * In development the server also offers email sign-in (GET /api/auth/config
 * says which options to show).
 */

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

class AuthManager {
  // Escape text before putting it into HTML (names and emails are user input)
  static esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  static isNativeApp() {
    try {
      return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    } catch (e) {
      return false;
    }
  }

  static timeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return undefined; }
  }

  constructor() {
    this.token = localStorage.getItem('rb_session_token') || null;
    this.user = null;
    this.listeners = [];
    this.recentAccounts = this.loadRecentAccounts();
    this.authConfig = null;     // { google: { webClientId, iosClientId } | null, emailSignIn }
    this.gisReady = null;       // promise: Google Identity Services loaded + initialized
    this.nativeGoogleReady = null;
    this.busy = false;
  }

  loadRecentAccounts() {
    try {
      const stored = localStorage.getItem('rb_recent_google_accounts');
      if (stored) {
        return JSON.parse(stored);
      }
    } catch (e) {}
    return [];
  }

  saveRecentAccount(account) {
    if (!account || !account.email) return;
    this.recentAccounts = this.recentAccounts.filter(a => a.email.toLowerCase() !== account.email.toLowerCase());
    this.recentAccounts.unshift(account);
    if (this.recentAccounts.length > 5) this.recentAccounts = this.recentAccounts.slice(0, 5);
    try {
      localStorage.setItem('rb_recent_google_accounts', JSON.stringify(this.recentAccounts));
    } catch (e) {}
  }

  async init() {
    this.setupAuthModal();
    this.bindGlobalAuthButtons();
    this.loadAuthConfig(); // ready by the time someone taps "Sign in"

    if (this.token) {
      try {
        const res = await fetch('/api/auth/me', {
          headers: { 'Authorization': `Bearer ${this.token}` }
        });
        const data = await res.json();
        // Server unreachable or failing: keep the saved session for next time
        // instead of signing the user out.
        if (res.status >= 500) {
          this.serverUnavailable = true;
          this.updateNavAuthState();
          return;
        }
        if (data.success && data.user) {
          this.user = data.user;
          this.notifyChange();
          this.updateNavAuthState();

          // Auto-resume onboarding if incomplete
          if (!this.user.onboardingCompleted) {
            if (window.onboardingManager) {
              window.onboardingManager.open(this.user.onboardingStep || 2);
            }
          }
          return;
        }
      } catch (err) {
        console.warn("Session check failed:", err);
      }
      // If token invalid, clear
      this.token = null;
      localStorage.removeItem('rb_session_token');
    }

    this.updateNavAuthState();
  }

  onAuthChange(callback) {
    this.listeners.push(callback);
  }

  notifyChange() {
    this.listeners.forEach(cb => cb(this.user));
  }

  // Which sign-in options this server offers
  async loadAuthConfig() {
    if (this.authConfig) return this.authConfig;
    if (!this.authConfigLoading) {
      this.authConfigLoading = (async () => {
        try {
          const res = await fetch('/api/auth/config');
          const data = await res.json();
          if (res.ok && data && data.success) {
            this.authConfig = {
              google: data.google && data.google.webClientId ? data.google : null,
              emailSignIn: data.emailSignIn !== false
            };
          }
        } catch (e) { /* server unreachable: try again next time */ }
        this.authConfigLoading = null;
        return this.authConfig;
      })();
    }
    return this.authConfigLoading;
  }

  // ---------------------------------------------------------------------------
  // Google sign-in
  // ---------------------------------------------------------------------------

  // Web: load Google Identity Services once and initialize it with our client ID
  loadGoogleIdentityServices(clientId) {
    if (this.gisReady) return this.gisReady;
    this.gisReady = new Promise((resolve, reject) => {
      const done = () => {
        try {
          window.google.accounts.id.initialize({
            client_id: clientId,
            callback: (response) => {
              if (response && response.credential) this.signIn({ idToken: response.credential });
            },
            auto_select: false,
            cancel_on_tap_outside: true,
            ux_mode: 'popup',
            itp_support: true
          });
          resolve(window.google.accounts.id);
        } catch (e) {
          reject(e);
        }
      };
      if (window.google && window.google.accounts && window.google.accounts.id) return done();
      const script = document.createElement('script');
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.onload = done;
      script.onerror = () => reject(new Error("Couldn't load Google sign-in. Check your internet connection."));
      document.head.appendChild(script);
    });
    this.gisReady.catch(() => { this.gisReady = null; });
    return this.gisReady;
  }

  async renderGoogleButton(slot) {
    const google = this.authConfig && this.authConfig.google;
    if (!slot || !google) return;
    try {
      const gis = await this.loadGoogleIdentityServices(google.webClientId);
      if (!slot.isConnected) return;
      slot.innerHTML = '';
      const width = Math.max(220, Math.min(400, Math.floor(slot.getBoundingClientRect().width) || 320));
      gis.renderButton(slot, { type: 'standard', theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', logo_alignment: 'left', width });
    } catch (err) {
      this.showAuthError(err.message);
    }
  }

  socialLoginPlugin() {
    const cap = window.Capacitor;
    if (!cap) return null;
    if (cap.Plugins && cap.Plugins.SocialLogin) return cap.Plugins.SocialLogin;
    if (typeof cap.registerPlugin === 'function' && cap.isPluginAvailable && cap.isPluginAvailable('SocialLogin')) {
      return cap.registerPlugin('SocialLogin');
    }
    return null;
  }

  // Android / iOS app: native Google sign-in
  async signInWithGoogleNative() {
    const google = this.authConfig && this.authConfig.google;
    const plugin = this.socialLoginPlugin();
    if (!google) return;
    if (!plugin) {
      this.showAuthError("Google sign-in isn't included in this build of the app.");
      return;
    }

    this.setBusy(true, 'Opening Google…');
    try {
      if (!this.nativeGoogleReady) {
        this.nativeGoogleReady = plugin.initialize({
          google: {
            webClientId: google.webClientId,
            iOSClientId: google.iosClientId || undefined,
            iOSServerClientId: google.webClientId,
            mode: 'online'
          }
        });
        this.nativeGoogleReady.catch(() => { this.nativeGoogleReady = null; });
      }
      await this.nativeGoogleReady;

      const getToken = async () => {
        const res = await plugin.login({ provider: 'google', options: {} });
        return res && res.result && res.result.idToken;
      };

      let idToken = await getToken();
      if (!idToken) throw new Error("Google didn't return a sign-in token. Please try again.");
      let outcome = await this.signIn({ idToken }, { showErrors: false });
      if (outcome.status === 401) {
        // A remembered Google sign-in can hand back an expired token: sign in fresh once
        await plugin.logout({ provider: 'google' }).catch(() => {});
        idToken = await getToken();
        outcome = idToken ? await this.signIn({ idToken }, { showErrors: false }) : outcome;
      }
      if (!outcome.ok) this.showAuthError(outcome.error);
    } catch (err) {
      const message = (err && err.message) || String(err);
      if (!/cancel/i.test(message)) {
        console.error('Native Google sign-in failed:', err);
        this.showAuthError("Google sign-in didn't work. Please try again.");
      }
    } finally {
      this.setBusy(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Sign-in request (Google ID token, or email in development)
  // ---------------------------------------------------------------------------

  async signIn(payload, { showErrors = true, recent = null } = {}) {
    if (this.busy && showErrors) return { ok: false };
    this.setBusy(true, 'Signing in…');
    try {
      let res;
      let data = {};
      try {
        res = await fetch('/api/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, timeZone: AuthManager.timeZone() })
        });
        data = await res.json().catch(() => ({}));
      } catch (e) {
        res = { status: 0, ok: false };
      }

      if (!res.ok || !data.success || !data.token) {
        const error = res.status === 0
          ? "Can't reach the BeePack server. Check your connection and try again."
          : (data.error || 'Sign-in failed. Please try again.');
        if (showErrors) this.showAuthError(error);
        return { ok: false, status: res.status, error };
      }

      this.token = data.token;
      this.user = data.user;
      localStorage.setItem('rb_session_token', this.token);
      if (recent) this.saveRecentAccount({ email: this.user.email, name: this.user.name, avatar: this.user.profileImage });

      this.closeAuthModal();
      this.updateNavAuthState();
      this.notifyChange();

      if (data.isFirstLogin || !data.user.onboardingCompleted) {
        if (window.onboardingManager) {
          window.onboardingManager.open(data.user.onboardingStep || 2);
        }
      } else if (window.appViewManager) {
        window.appViewManager.switchView('dashboard');
      }
      return { ok: true, status: res.status, data };
    } finally {
      this.setBusy(false);
    }
  }

  // Email sign-in (only offered by the server in development)
  loginWithEmail({ email, name }) {
    return this.signIn({ email: email.trim().toLowerCase(), name: (name || '').trim() }, { recent: true });
  }

  setBusy(busy, label) {
    this.busy = busy;
    const modal = document.getElementById('authModalOverlay');
    if (!modal) return;
    modal.classList.toggle('is-busy', busy);
    const submitBtn = modal.querySelector('#btnGoogleAuthAction');
    const submitText = modal.querySelector('#btnGoogleAuthText');
    const nativeBtn = modal.querySelector('#btnGoogleNative');
    if (submitBtn) submitBtn.disabled = busy;
    if (submitText) submitText.textContent = busy ? (label || 'Signing in…') : 'Continue';
    if (nativeBtn) nativeBtn.disabled = busy;
    const status = modal.querySelector('#authStatus');
    if (status) status.textContent = busy ? (label || '') : '';
    if (busy) this.showAuthError('');
  }

  showAuthError(message) {
    const el = document.getElementById('authFormError');
    if (el) {
      el.textContent = message || '';
      el.hidden = !message;
    } else if (message) {
      alert(message);
    }
  }

  logout() {
    if (window.onboardingManager && window.onboardingManager.reset) window.onboardingManager.reset();
    if (this.token) {
      const sessionToken = this.token;
      // Stop this phone's notifications first, while the session still works
      const stopPush = window.pushManager ? window.pushManager.beforeSignOut(sessionToken) : Promise.resolve();
      Promise.resolve(stopPush).catch(() => {}).then(() => fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${sessionToken}` }
      })).catch(() => {});
    }

    // Also forget the Google account choice, so "Switch account" really switches
    try {
      if (AuthManager.isNativeApp()) {
        const plugin = this.socialLoginPlugin();
        if (plugin && this.nativeGoogleReady) plugin.logout({ provider: 'google' }).catch(() => {});
      } else if (window.google && window.google.accounts && window.google.accounts.id) {
        window.google.accounts.id.disableAutoSelect();
      }
    } catch (e) { /* ignore */ }

    this.token = null;
    this.user = null;
    localStorage.removeItem('rb_session_token');
    this.updateNavAuthState();
    this.notifyChange();

    if (window.appViewManager) {
      window.appViewManager.switchView('landing');
    }
  }

  updateNavAuthState() {
    const navActions = document.querySelector('.nav-actions');
    const existingPill = document.getElementById('navUserPill');
    const existingLoginBtn = document.getElementById('navBtnLogin');
    const navLinks = document.querySelector('.nav-links');
    const heroBtn = document.getElementById('heroBtnCta');
    const heroBadge = document.getElementById('heroUserStatusBadge');

    if (this.user) {
      if (existingLoginBtn) existingLoginBtn.remove();

      let pill = existingPill;
      if (!pill) {
        pill = document.createElement('div');
        pill.id = 'navUserPill';
        pill.className = 'nav-user-pill';
        if (navActions) navActions.prepend(pill);
      }

      const initial = (this.user.name || 'U').charAt(0).toUpperCase();
      pill.innerHTML = `
        <div class="user-avatar-btn" id="btnUserMenu" title="${AuthManager.esc(this.user.name)} (${AuthManager.esc(this.user.email)})">
          ${this.user.profileImage ? `<img src="${AuthManager.esc(this.user.profileImage)}" alt="${AuthManager.esc(this.user.name)}" class="nav-avatar-img">` : `<span class="nav-avatar-char">${initial}</span>`}
          <span class="nav-user-name">${AuthManager.esc(this.user.name.split(' ')[0])}</span>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>
        </div>
        <div class="user-dropdown-menu" id="userDropdownMenu">
          <div class="dropdown-header">
            <div class="dropdown-name">${AuthManager.esc(this.user.name)}</div>
            <div class="dropdown-email">${AuthManager.esc(this.user.email)}</div>
          </div>
          <div class="dropdown-divider"></div>
          <button class="dropdown-item" id="btnMenuDashboard">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/></svg>
            <span>My Dashboard</span>
          </button>
          <button class="dropdown-item" id="btnMenuSettings">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            <span>Bag & Schedule Settings</span>
          </button>
          <button class="dropdown-item" id="btnMenuSwitchAccount">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
            <span>Switch account</span>
          </button>
          <div class="dropdown-divider"></div>
          <button class="dropdown-item text-danger" id="btnMenuLogout">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>
            <span>Sign Out</span>
          </button>
        </div>
      `;

      const btnMenu = pill.querySelector('#btnUserMenu');
      const menu = pill.querySelector('#userDropdownMenu');
      btnMenu.addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.toggle('open');
      });

      document.addEventListener('click', () => menu.classList.remove('open'));

      pill.querySelector('#btnMenuDashboard').addEventListener('click', () => {
        if (window.appViewManager) window.appViewManager.switchView('dashboard');
      });

      pill.querySelector('#btnMenuSettings').addEventListener('click', () => {
        if (window.appViewManager) window.appViewManager.switchView('settings');
      });

      pill.querySelector('#btnMenuSwitchAccount').addEventListener('click', () => {
        menu.classList.remove('open');
        this.openAuthModal(true);
      });

      pill.querySelector('#btnMenuLogout').addEventListener('click', () => this.logout());

      // 2. Add dynamic Dashboard link to navbar if not present
      if (navLinks && !document.getElementById('navItemDashboard')) {
        const dashLi = document.createElement('li');
        dashLi.id = 'navItemDashboard';
        dashLi.innerHTML = `<a href="#dashboard" class="nav-dash-link"><span class="dash-online-dot"></span>Dashboard</a>`;
        navLinks.appendChild(dashLi);
      }

      // 3. Update Hero CTA button so it displays "Open My Dashboard" instead of asking to log in again
      if (heroBtn) {
        heroBtn.className = 'btn-primary btn-dashboard-cta';
        heroBtn.removeAttribute('data-auth-trigger');
        heroBtn.innerHTML = `
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
            <rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/>
            <rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>
          </svg>
          <span id="heroBtnCtaText">Open My Dashboard</span>
          <span class="btn-arrow">→</span>
        `;
        heroBtn.onclick = (e) => {
          e.preventDefault();
          if (window.appViewManager) window.appViewManager.switchView('dashboard');
        };
      }

      // 4. Update Hero User Status Badge
      if (heroBadge) {
        heroBadge.style.display = 'inline-flex';
        heroBadge.innerHTML = `
          <span class="hero-status-pulse"></span>
          <span class="hero-status-text">Signed in as <strong>${AuthManager.esc(this.user.name)}</strong> (${AuthManager.esc(this.user.email)})</span>
        `;
      }

    } else {
      if (existingPill) existingPill.remove();

      let loginBtn = existingLoginBtn;
      if (!loginBtn) {
        loginBtn = document.createElement('button');
        loginBtn.id = 'navBtnLogin';
        loginBtn.className = 'btn-nav-login';
        loginBtn.innerHTML = `
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/></svg>
          <span>Sign In</span>
        `;
        loginBtn.addEventListener('click', () => this.openAuthModal());
        if (navActions) navActions.prepend(loginBtn);
      }

      // Remove dynamic Dashboard link from navbar
      const navItemDashboard = document.getElementById('navItemDashboard');
      if (navItemDashboard) navItemDashboard.remove();

      // Reset Hero CTA to "Get started"
      if (heroBtn) {
        heroBtn.className = 'btn-primary btn-google-cta';
        heroBtn.setAttribute('data-auth-trigger', 'google');
        heroBtn.innerHTML = `
          <span id="heroBtnCtaText">Get started</span>
          <span class="btn-arrow">→</span>
        `;
        heroBtn.onclick = (e) => {
          e.preventDefault();
          this.openAuthModal();
        };
      }

      // Hide Hero User Status Badge
      if (heroBadge) {
        heroBadge.style.display = 'none';
        heroBadge.innerHTML = '';
      }
    }
  }


  // The phone app switched to another BeePack server: its sign-in options
  // (Google client ID, email sign-in) must be loaded again from that server
  serverChanged() {
    this.authConfig = null;
    this.authConfigLoading = null;
    this.nativeGoogleReady = null;
    this.gisReady = null;
    try { localStorage.removeItem('rb_offline_demo'); } catch (e) { /* ignore */ }
  }

  static serverUrl() {
    const lb = window.beepackLocalBackend;
    return lb && lb.getServerUrl ? lb.getServerUrl() : '';
  }

  // Phone app without a server: ask for the server first (unless the user
  // chose the offline demo, which keeps data on the phone)
  needsServerStep() {
    if (!AuthManager.isNativeApp()) return false;
    if (this.forceServerStep) return true;
    let offline = false;
    try { offline = localStorage.getItem('rb_offline_demo') === '1'; } catch (e) { /* ignore */ }
    return !AuthManager.serverUrl() && !offline;
  }

  renderServerStep(modal) {
    const esc = AuthManager.esc;
    const current = AuthManager.serverUrl();
    modal.innerHTML = `
      <div class="auth-modal-card auth-sheet" role="dialog" aria-modal="true" aria-labelledby="authModalTitle">
        <div class="sheet-handle" aria-hidden="true"></div>
        <button class="auth-modal-close" id="btnAuthClose" aria-label="Close">✕</button>
        <div class="auth-modal-header">
          <h2 class="auth-modal-title" id="authModalTitle">Connect to BeePack</h2>
          <p class="auth-modal-desc">Enter your BeePack server's address. It's shown when the server starts, and on the BeePack website under Settings → Device &amp; server.</p>
        </div>
        <div class="auth-modal-body">
          <form id="authServerForm" class="auth-form-section" novalidate>
            <div class="auth-input-group">
              <label for="authServerUrl">Server address</label>
              <div class="auth-input-wrapper">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 10a12 12 0 0 1 16 0"/><path d="M7 14a7 7 0 0 1 10 0"/><circle cx="12" cy="18" r="1.4" fill="currentColor" stroke="none"/></svg>
                <input type="url" id="authServerUrl" class="auth-input" placeholder="http://192.168.1.10:3000" value="${esc(current)}" inputmode="url" autocapitalize="off" autocomplete="url" spellcheck="false">
              </div>
            </div>
            <button type="submit" class="btn-primary auth-submit" id="btnAuthServer"><span id="btnAuthServerText">Connect</span></button>
          </form>
          <p class="auth-form-error" id="authFormError" role="alert" hidden></p>
          <button type="button" class="auth-link-btn" id="btnOfflineDemo">Try the offline demo instead</button>
        </div>
      </div>`;

    modal.querySelector('#btnAuthClose').addEventListener('click', () => this.closeAuthModal());
    modal.querySelector('#btnOfflineDemo').addEventListener('click', () => {
      try { localStorage.setItem('rb_offline_demo', '1'); } catch (e) { /* ignore */ }
      if (window.beepackLocalBackend) window.beepackLocalBackend.setServerUrl('');
      this.forceServerStep = false;
      this.authConfig = null;
      this.openAuthModal();
    });

    const form = modal.querySelector('#authServerForm');
    const input = modal.querySelector('#authServerUrl');
    const btn = modal.querySelector('#btnAuthServer');
    const btnText = modal.querySelector('#btnAuthServerText');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      let url = (input.value || '').trim().replace(/\/+$/, '');
      if (!url) return this.showAuthError("Enter the server's address.");
      if (!/^https?:\/\//i.test(url)) url = `http://${url}`; // "192.168.1.10:3000" is fine too
      btn.disabled = true;
      btnText.textContent = 'Connecting…';
      this.showAuthError('');
      try {
        const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.service !== 'beepack') throw new Error('not beepack');
        if (window.beepackLocalBackend) window.beepackLocalBackend.setServerUrl(url);
        this.serverChanged();
        this.forceServerStep = false;
        this.openAuthModal();
      } catch (err) {
        btn.disabled = false;
        btnText.textContent = 'Connect';
        this.showAuthError(`Couldn't reach BeePack at ${url}. Check the address, that the server is running, and that your phone is on the same Wi-Fi.`);
      }
    });
    if (!current) setTimeout(() => input.focus(), 150);
  }

  setupAuthModal() {
    let modal = document.getElementById('authModalOverlay');
    if (modal) return;

    modal = document.createElement('div');
    modal.id = 'authModalOverlay';
    modal.className = 'auth-modal-overlay';

    this.renderModalContent(modal);
    document.body.appendChild(modal);

    modal.addEventListener('click', (e) => {
      if (e.target === modal) this.closeAuthModal();
    });
  }

  // The sign-in sheet: Google, plus email sign-in when the server allows it
  // (development). While the options are loading, a short placeholder shows.
  renderModalContent(modal) {
    if (this.needsServerStep()) return this.renderServerStep(modal);
    const esc = AuthManager.esc;
    const config = this.authConfig;
    const google = config && config.google;
    const emailSignIn = !!(config && config.emailSignIn);
    const native = AuthManager.isNativeApp();

    const googleHtml = google ? `
      <div class="auth-google">
        ${native ? `
          <button type="button" class="btn-google-native" id="btnGoogleNative">
            <svg class="google-g" width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>
            <span>Continue with Google</span>
          </button>` : `
          <div class="gis-button-slot" id="gIdSignInDiv" aria-label="Sign in with Google"></div>`}
      </div>` : '';

    const recentHtml = emailSignIn && this.recentAccounts && this.recentAccounts.length > 0 ? `
      <div class="google-account-list">
        <div class="auth-section-label">Recent accounts</div>
        ${this.recentAccounts.map(acc => `
          <button type="button" class="google-account-card" data-email="${esc(acc.email)}" data-name="${esc(acc.name)}">
            <img src="${esc(acc.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(acc.name || acc.email)}&background=00E5FF&color=000&bold=true`)}" alt="" class="google-account-avatar">
            <div class="google-account-info">
              <div class="google-account-name"><span>${esc(acc.name)}</span></div>
              <div class="google-account-email">${esc(acc.email)}</div>
            </div>
            <span class="google-account-arrow">→</span>
          </button>
        `).join('')}
      </div>` : '';

    const emailHtml = emailSignIn ? `
      ${google ? `<div class="persona-divider"><span>Or with email · development only</span></div>` : ''}
      ${recentHtml}
      <form id="googleSignInForm" class="auth-form-section" novalidate>
        <div class="auth-input-group">
          <label for="googleAuthEmail">Email</label>
          <div class="auth-input-wrapper">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>
            <input type="email" id="googleAuthEmail" class="auth-input" placeholder="you@example.com" value="" required autocomplete="email" inputmode="email" autocapitalize="off">
          </div>
          <div class="auth-error-msg" id="googleAuthEmailError">Enter a valid email address.</div>
        </div>

        <div class="auth-input-group">
          <label for="googleAuthName">Your name <span class="auth-optional">(for new accounts)</span></label>
          <div class="auth-input-wrapper">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
            <input type="text" id="googleAuthName" class="auth-input" placeholder="Your name" value="" autocomplete="name">
          </div>
        </div>

        <button type="submit" class="${google ? 'btn-secondary' : 'btn-primary'} auth-submit" id="btnGoogleAuthAction">
          <span id="btnGoogleAuthText">Continue</span>
        </button>
      </form>` : '';

    let desc;
    let body;
    if (!config) {
      desc = 'One moment…';
      body = `<div class="auth-loading" role="status"><span class="auth-spinner" aria-hidden="true"></span>Getting sign-in ready</div>`;
    } else if (!google && !emailSignIn) {
      desc = "Sign-in isn't available yet.";
      body = `<p class="auth-unavailable">This BeePack server doesn't have Google sign-in set up yet. If you run it, add <code>GOOGLE_CLIENT_ID</code> to its settings.</p>`;
    } else {
      desc = google
        ? 'Use your Google account. New here? Your BeePack account is created automatically.'
        : "New here? Enter your email and we'll create your account.";
      body = googleHtml + emailHtml;
    }

    modal.innerHTML = `
      <div class="auth-modal-card auth-sheet" role="dialog" aria-modal="true" aria-labelledby="authModalTitle">
        <div class="sheet-handle" aria-hidden="true"></div>
        <button class="auth-modal-close" id="btnAuthClose" aria-label="Close">✕</button>

        <div class="auth-modal-header">
          <h2 class="auth-modal-title" id="authModalTitle">Sign in to BeePack</h2>
          <p class="auth-modal-desc">${esc(desc)}</p>
        </div>

        <div class="auth-modal-body">
          ${body}
          <p class="auth-form-error" id="authFormError" role="alert" hidden></p>
          <p class="auth-status" id="authStatus" aria-live="polite"></p>
          ${native ? `<p class="auth-server-line">${AuthManager.serverUrl()
            ? `Server: <strong>${esc(AuthManager.serverUrl().replace(/^https?:\/\//, ''))}</strong>`
            : 'Offline demo (data stays on this phone)'} · <button type="button" class="auth-link-btn" id="btnChangeServer">Change</button></p>` : ''}
        </div>
      </div>
    `;

    modal.querySelector('#btnAuthClose').addEventListener('click', () => this.closeAuthModal());
    const changeServer = modal.querySelector('#btnChangeServer');
    if (changeServer) {
      changeServer.addEventListener('click', () => {
        this.forceServerStep = true;
        this.renderModalContent(modal);
      });
    }

    const nativeBtn = modal.querySelector('#btnGoogleNative');
    if (nativeBtn) nativeBtn.addEventListener('click', () => this.signInWithGoogleNative());

    modal.querySelectorAll('.google-account-card').forEach(card => {
      card.addEventListener('click', () => {
        this.loginWithEmail({ email: card.getAttribute('data-email'), name: card.getAttribute('data-name') });
      });
    });

    const form = modal.querySelector('#googleSignInForm');
    if (form) {
      const emailInput = modal.querySelector('#googleAuthEmail');
      const nameInput = modal.querySelector('#googleAuthName');
      const emailError = modal.querySelector('#googleAuthEmailError');

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const email = (emailInput.value || "").trim();
        if (!email || !email.includes('@') || !email.includes('.')) {
          emailError.classList.add('visible');
          emailInput.focus();
          return;
        }
        emailError.classList.remove('visible');
        this.loginWithEmail({ email, name: nameInput.value });
      });

      emailInput.addEventListener('input', () => emailError.classList.remove('visible'));
    }
  }

  bindGlobalAuthButtons() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-auth-trigger="google"], .btn-cta-google');
      if (btn) {
        e.preventDefault();
        if (this.user) {
          if (window.appViewManager) window.appViewManager.switchView('dashboard');
        } else {
          this.openAuthModal();
        }
      }
    });
  }

  openAuthModal() {
    let modal = document.getElementById('authModalOverlay');
    if (!modal) {
      this.setupAuthModal();
      modal = document.getElementById('authModalOverlay');
    }

    // Phone app without a server: ask for it first (sign-in options come from the server)
    if (this.needsServerStep()) {
      this.renderServerStep(modal);
      modal.classList.add('open');
      return;
    }

    const show = () => {
      this.renderModalContent(modal);
      this.setBusy(false);
      const slot = modal.querySelector('#gIdSignInDiv');
      if (slot) this.renderGoogleButton(slot);
      const emailInput = modal.querySelector('#googleAuthEmail');
      // Focus the email field only when it's the only option (avoids popping the phone keyboard)
      if (emailInput && !(this.authConfig && this.authConfig.google) && !AuthManager.isNativeApp()) {
        setTimeout(() => emailInput.focus(), 100);
      }
    };

    show();
    modal.classList.add('open');

    if (!this.authConfig) {
      this.loadAuthConfig().then(() => {
        if (!modal.classList.contains('open')) return;
        if (this.authConfig) {
          show();
        } else {
          const desc = modal.querySelector('.auth-modal-desc');
          const body = modal.querySelector('.auth-modal-body');
          if (desc) desc.textContent = "Can't reach the BeePack server.";
          if (body) body.innerHTML = `<p class="auth-unavailable">Check your internet connection, then try again.</p><button type="button" class="btn-primary auth-submit" id="btnAuthRetry">Try again</button>`;
          const retry = modal.querySelector('#btnAuthRetry');
          if (retry) retry.addEventListener('click', () => this.openAuthModal());
        }
      });
    }
  }

  closeAuthModal() {
    const modal = document.getElementById('authModalOverlay');
    if (modal) modal.classList.remove('open');
    this.forceServerStep = false;
  }
}

window.authManager = new AuthManager();
document.addEventListener('DOMContentLoaded', () => {
  // Exposed so the router can wait for the session check before routing.
  window.authManager.ready = window.authManager.init();
});
