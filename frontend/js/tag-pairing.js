/**
 * Remembering Bag — RFID Tag Pairing Dialog
 *
 * Links a physical RFID tag to an item. The app opens a 60s pairing window on
 * the server (POST /api/rfid/capture); the user holds the tag against the bag's
 * RC522 reader and presses the bag's scan button; the server captures the one
 * unpaired tag in that scan. A manual UID field is the fallback (e.g. on-device
 * mode, where ESP32 scans can't reach the app).
 *
 * Usage:
 *   const result = await window.tagPairing.pair({ itemId, itemName, ignoreUids });
 *   // -> { uid, linked, source: 'reader' | 'manual' } or null if cancelled.
 *   // linked === true means the server already saved the UID on itemId.
 */

class TagPairingDialog {
  constructor() {
    this.overlay = null;
    this.pollTimer = null;
    this.tickTimer = null;
    this.resolve = null;
    this.itemId = null;
    this.expiresAt = 0;
  }

  authHeaders(json = false) {
    const headers = { 'Authorization': `Bearer ${window.authManager ? window.authManager.token : ''}` };
    if (json) headers['Content-Type'] = 'application/json';
    return headers;
  }

  pair({ itemId = null, itemName = 'this item', ignoreUids = [] } = {}) {
    if (this.resolve) this.finish(null);
    this.itemId = itemId;
    this.ignoreUids = ignoreUids;
    this.render(itemName);
    this.overlay.classList.add('open');
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.startCapture();
    });
  }

  render(itemName) {
    if (!this.overlay) {
      this.overlay = document.createElement('div');
      this.overlay.id = 'tagPairingOverlay';
      this.overlay.className = 'auth-modal-overlay';
      document.body.appendChild(this.overlay);
    }

    this.overlay.innerHTML = `
      <div class="auth-modal-card tag-pairing-card" role="dialog" aria-modal="true" aria-labelledby="tagPairingTitle">
        <button class="auth-modal-close" id="btnTagPairClose" aria-label="Cancel pairing">✕</button>
        <h2 class="auth-modal-title" id="tagPairingTitle"></h2>
        <ol class="tag-pairing-steps">
          <li>Hold the tag flat against the bag's RFID reader.</li>
          <li>Press the scan button on the bag (BOOT button on the ESP32).</li>
        </ol>

        <div class="tag-pairing-status" id="tagPairStatus" aria-live="polite">
          <span class="tag-pairing-dot"></span>
          <span id="tagPairStatusText">Opening pairing window…</span>
          <span class="tag-pairing-countdown" id="tagPairCountdown"></span>
        </div>

        <div class="tag-pairing-actions">
          <button type="button" class="btn-primary" id="btnTagPairRetry" hidden>Try again</button>
          <button type="button" class="btn-secondary" id="btnTagPairCancel">Cancel</button>
        </div>

        <details class="tag-pairing-manual" id="tagPairManual">
          <summary>Enter the tag UID by hand</summary>
          <div class="auth-input-group">
            <label for="tagPairUidInput">Tag UID (hex, from the Serial Monitor or uid_scanner_test)</label>
            <input type="text" id="tagPairUidInput" class="auth-input tag-pairing-input" placeholder="e.g. 04A23B9F" autocomplete="off" spellcheck="false">
            <div class="auth-error-msg" id="tagPairUidError"></div>
          </div>
          <button type="button" class="btn-secondary" id="btnTagPairManualSave">Use this UID</button>
        </details>
      </div>
    `;

    this.overlay.querySelector('#tagPairingTitle').textContent = `Pair a tag with ${itemName}`;
    this.overlay.querySelector('#btnTagPairClose').addEventListener('click', () => this.cancel());
    this.overlay.querySelector('#btnTagPairCancel').addEventListener('click', () => this.cancel());
    this.overlay.querySelector('#btnTagPairRetry').addEventListener('click', () => this.startCapture());
    this.overlay.querySelector('#btnTagPairManualSave').addEventListener('click', () => this.saveManual());
    this.overlay.querySelector('#tagPairUidInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.saveManual();
    });
  }

  setStatus(text, state = 'waiting') {
    if (!this.overlay) return;
    this.overlay.querySelector('#tagPairStatusText').textContent = text;
    this.overlay.querySelector('#tagPairStatus').dataset.state = state;
    this.overlay.querySelector('#btnTagPairRetry').hidden = !(state === 'expired' || state === 'error');
    if (state !== 'waiting') this.overlay.querySelector('#tagPairCountdown').textContent = '';
  }

  async startCapture() {
    this.stopTimers();
    this.setStatus('Opening pairing window…');
    try {
      const res = await fetch('/api/rfid/capture', {
        method: 'POST',
        headers: this.authHeaders(true),
        body: JSON.stringify({ itemId: this.itemId, ignoreUids: this.ignoreUids })
      });
      const data = await res.json();
      if (!data.success) {
        this.setStatus(data.error || 'Could not start pairing.', 'error');
        if (data.code === 'SERVER_REQUIRED') {
          this.overlay.querySelector('#btnTagPairRetry').hidden = true;
          this.overlay.querySelector('#tagPairManual').open = true;
        }
        return;
      }
      this.expiresAt = data.capture.expiresAt;
      this.setStatus(data.capture.message, 'waiting');
      this.tickTimer = setInterval(() => this.updateCountdown(), 1000);
      this.updateCountdown();
      this.pollTimer = setInterval(() => this.poll(), 1500);
    } catch (err) {
      this.setStatus('Could not reach the server. Check your connection and try again.', 'error');
    }
  }

  updateCountdown() {
    if (!this.overlay) return;
    const secs = Math.max(0, Math.ceil((this.expiresAt - Date.now()) / 1000));
    this.overlay.querySelector('#tagPairCountdown').textContent = `${secs}s`;
  }

  async poll() {
    try {
      const res = await fetch('/api/rfid/capture', { headers: this.authHeaders() });
      const data = await res.json();
      const capture = data.capture || {};
      if (!this.resolve) return; // closed while the request was in flight

      if (capture.status === 'captured') {
        this.stopTimers();
        this.setStatus(`Paired tag ${capture.uid}`, 'captured');
        setTimeout(() => this.finish({ uid: capture.uid, linked: !!capture.linked, source: 'reader' }), 900);
      } else if (capture.status === 'expired') {
        this.stopTimers();
        this.setStatus('No tag was scanned in time. Try again, or enter the UID by hand.', 'expired');
      } else if (capture.status === 'waiting') {
        this.setStatus(capture.message, 'waiting');
      } else {
        this.stopTimers();
        this.setStatus('The pairing window was closed. Try again.', 'expired');
      }
    } catch (err) {
      // Transient network error: keep polling until the window expires
    }
  }

  saveManual() {
    const input = this.overlay.querySelector('#tagPairUidInput');
    const errorEl = this.overlay.querySelector('#tagPairUidError');
    const uid = input.value.trim().toUpperCase().replace(/[\s:-]/g, '');
    if (!/^[0-9A-F]{8,20}$/.test(uid)) {
      errorEl.textContent = 'Enter 8–20 hex characters (0–9, A–F), e.g. 04A23B9F.';
      errorEl.classList.add('visible');
      return;
    }
    this.closeServerWindow();
    this.finish({ uid, linked: false, source: 'manual' });
  }

  cancel() {
    this.closeServerWindow();
    this.finish(null);
  }

  closeServerWindow() {
    fetch('/api/rfid/capture', { method: 'DELETE', headers: this.authHeaders() }).catch(() => {});
  }

  stopTimers() {
    clearInterval(this.pollTimer);
    clearInterval(this.tickTimer);
    this.pollTimer = null;
    this.tickTimer = null;
  }

  finish(result) {
    this.stopTimers();
    if (this.overlay) this.overlay.classList.remove('open');
    const resolve = this.resolve;
    this.resolve = null;
    if (resolve) resolve(result);
  }
}

window.tagPairing = new TagPairingDialog();
