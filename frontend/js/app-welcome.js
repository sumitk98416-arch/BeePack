/**
 * BeePack — App welcome screen
 *
 * On phones (the Capacitor app, or a narrow browser window) the signed-out
 * home screen is an app-style welcome instead of the marketing website:
 * brand bar, the bag illustration, three swipeable cards and full-width
 * "Get started" / "I already have an account" buttons.
 * Desktop browsers keep the full website. Preview on desktop with ?app=1.
 */

const APP_SHELL_QUERY = '(max-width: 600px)';
const AUTO_ADVANCE_MS = 5000;

class AppWelcome {
  constructor() {
    this.enabled = false;
    this.el = null;
    this.timer = null;
    this.userSwiped = false;
  }

  static isNativeApp() {
    try {
      return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    } catch (e) {
      return false;
    }
  }

  static wantsAppShell() {
    if (AppWelcome.isNativeApp()) return true;
    const param = new URLSearchParams(window.location.search).get('app');
    if (param !== null) return param !== '0';
    return window.matchMedia(APP_SHELL_QUERY).matches;
  }

  init() {
    this.el = document.getElementById('appWelcome');
    if (!this.el) return;
    this.slides = document.getElementById('appWelcomeSlides');
    this.dots = Array.from(document.querySelectorAll('#appWelcomeDots .aw-dot'));

    this.buildVisual();
    this.bindEvents();
    this.apply(AppWelcome.wantsAppShell());

    // Follow the breakpoint when a browser window is resized
    const mq = window.matchMedia(APP_SHELL_QUERY);
    const onChange = () => this.apply(AppWelcome.wantsAppShell());
    if (mq.addEventListener) mq.addEventListener('change', onChange); else mq.addListener(onChange);
  }

  apply(enabled) {
    this.enabled = enabled;
    document.body.classList.toggle('app-shell', enabled);
    document.documentElement.classList.toggle('app-shell', enabled);
    // Re-show the current view so the welcome/landing swap takes effect
    const vm = window.appViewManager;
    if (vm && vm.currentView === 'landing') vm.showLandingSurface();
    else if (!vm) this.setVisible(enabled);
  }

  setVisible(visible) {
    if (!this.el) return;
    this.el.hidden = !visible;
    if (visible) this.startAutoAdvance(); else this.stopAutoAdvance();
  }

  // Reuse the hero's bag illustration (without ids, which must stay unique)
  buildVisual() {
    const target = document.getElementById('appWelcomeVisual');
    const source = document.getElementById('heroVisualWrapper');
    if (!target || !source || target.childElementCount) return;
    const clone = source.cloneNode(true);
    clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    clone.classList.add('aw-hero');
    target.appendChild(clone);
  }

  bindEvents() {
    this.el.querySelectorAll('[data-auth-open]').forEach((btn) => {
      btn.addEventListener('click', () => window.authManager && window.authManager.openAuthModal());
    });

    if (!this.slides) return;
    let ticking = false;
    this.slides.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const index = Math.round(this.slides.scrollLeft / Math.max(1, this.slides.clientWidth));
        this.dots.forEach((d, i) => d.classList.toggle('active', i === index));
      });
    }, { passive: true });
    const stop = () => { this.userSwiped = true; this.stopAutoAdvance(); };
    this.slides.addEventListener('touchstart', stop, { passive: true });
    this.slides.addEventListener('wheel', stop, { passive: true });
    this.dots.forEach((dot, i) => dot.addEventListener('click', () => { stop(); this.goTo(i); }));
  }

  goTo(index) {
    if (!this.slides) return;
    this.slides.scrollTo({ left: index * this.slides.clientWidth, behavior: 'smooth' });
  }

  startAutoAdvance() {
    this.stopAutoAdvance();
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (this.userSwiped || reduce || !this.slides) return;
    this.timer = setInterval(() => {
      if (this.el.hidden || document.hidden) return;
      const index = Math.round(this.slides.scrollLeft / Math.max(1, this.slides.clientWidth));
      this.goTo((index + 1) % this.dots.length);
    }, AUTO_ADVANCE_MS);
  }

  stopAutoAdvance() {
    clearInterval(this.timer);
    this.timer = null;
  }
}

window.appWelcome = new AppWelcome();
document.addEventListener('DOMContentLoaded', () => window.appWelcome.init());
