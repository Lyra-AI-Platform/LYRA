/**
 * LyraAuth — Human Intelligence Authenticator
 * Version 1.4.0
 * Copyright (C) 2026 Lyra Contributors
 *
 * Drop-in replacement for reCAPTCHA. Add to any website with one line:
 *   <script src="https://lyraauth.com/widget.js"></script>
 *   <div class="lyraauth" data-sitekey="YOUR_SITE_KEY"></div>
 *
 * What it does:
 *   1. Shows a fun, modern challenge (not "click traffic lights")
 *   2. Proves the user is human to your backend
 *   3. Contributes one labeled training example to Lyra's AI training
 *
 * Changes in 1.1.0: challenge text is never read as HTML; keyboard and screen-reader support;
 * buttons no longer submit the surrounding form; onSuccess works as an alias for callback;
 * the token is also posted as lyraauth-token for integrations built from the old docs.
 *
 * Changes in 1.2.0: the API address comes from this script's own src, so a local copy talks to
 * the local server; data-callback, data-expired-callback and data-error-callback name global
 * functions; a token that expires clears itself, calls back and shows a fresh challenge.
 *
 * Changes in 1.3.0: every challenge carries a small SHA-256 proof of work, solved in the
 * background while the question is read, so mass solving costs real computing time; the widget
 * also tells the server whether the browser reports automation and whether anyone touched it.
 *
 * Changes in 1.4.0: the challenge is a freshly drawn image of distorted characters (dark ones to
 * type, pale decoys to ignore), so there is no fixed question bank for a bot or a language model to
 * answer. The old questions now appear underneath as an optional training question; answering it
 * is what trains Lyra, and it no longer decides who is human.
 *
 * Privacy: Users are clearly told their answer trains an AI.
 * See our Privacy Policy and Terms at https://lyraauth.com/pages/privacy.html and https://lyraauth.com/pages/terms.html
 */

(function (window) {
  'use strict';

  const LYRAAUTH_VERSION = '1.4.0';
  // currentScript only exists while this file first runs, so it's read here.
  const SCRIPT_SRC = document.currentScript && document.currentScript.src;
  // The API lives wherever this script came from. LYRAAUTH_API still overrides it.
  const API_BASE = window.LYRAAUTH_API ||
    (SCRIPT_SRC ? new URL(SCRIPT_SRC).origin : 'https://lyraauth.com') + '/api/auth';
  const TOKEN_LIFETIME_MS = 5 * 60 * 1000;   // TOKEN_TTL_MINUTES in lyra/authenticator/api.py

  // A callback given by name in an attribute: data-callback="onVerified".
  function namedFunction(container, attribute) {
    const fn = window[container.getAttribute(attribute) || ''];
    return typeof fn === 'function' ? fn : null;
  }

  // ── Proof of work ─────────────────────────────────────────────────────────
  // Find n where SHA-256(salt + n) starts with `bits` zero bits. Hashes run in batches so the
  // page stays responsive; a person never waits on it.
  function zeroBits(buf) {
    const b = new Uint8Array(buf);
    let bits = 0;
    for (let i = 0; i < b.length; i++) {
      if (b[i] === 0) { bits += 8; continue; }
      bits += Math.clz32(b[i]) - 24;
      break;
    }
    return bits;
  }
  async function solvePow(salt, bits) {
    if (!bits) return 0;
    if (!(window.crypto && crypto.subtle)) throw new Error('This page needs HTTPS for LyraAuth.');
    const enc = new TextEncoder();
    const BATCH = 1000;
    for (let start = 0; start < 2 ** 26; start += BATCH) {
      const jobs = [];
      for (let n = start; n < start + BATCH; n++) jobs.push(crypto.subtle.digest('SHA-256', enc.encode(salt + n)));
      const results = await Promise.all(jobs);
      for (let i = 0; i < results.length; i++) if (zeroBits(results[i]) >= bits) return start + i;
    }
    throw new Error('Proof of work not found');
  }

  // ── Styles ──────────────────────────────────────────────────────────────────
  const CSS = `
  .lyraauth-widget {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    max-width: 400px;
    border: 1.5px solid #e2e8f0;
    border-radius: 16px;
    padding: 0;
    background: #ffffff;
    box-shadow: 0 4px 24px rgba(0,0,0,0.07);
    overflow: hidden;
    transition: all 0.3s ease;
  }
  .lyraauth-widget:hover {
    box-shadow: 0 8px 32px rgba(0,0,0,0.12);
  }
  .lyraauth-header {
    display: flex;
    align-items: center;
    padding: 14px 18px;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    color: white;
  }
  .lyraauth-logo {
    font-size: 22px;
    margin-right: 10px;
  }
  .lyraauth-title {
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.3px;
  }
  .lyraauth-subtitle {
    font-size: 10px;
    opacity: 0.85;
    margin-top: 1px;
  }
  .lyraauth-body {
    padding: 18px;
  }
  .lyraauth-prompt {
    font-size: 15px;
    color: #1a202c;
    line-height: 1.5;
    margin-bottom: 16px;
    font-weight: 500;
  }
  .lyraauth-options {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .lyraauth-option {
    padding: 10px 14px;
    border: 1.5px solid #e2e8f0;
    border-radius: 10px;
    cursor: pointer;
    font-size: 14px;
    color: #2d3748;
    transition: all 0.15s ease;
    background: #f8fafc;
    text-align: left;
  }
  .lyraauth-option:hover {
    border-color: #667eea;
    background: #f0f4ff;
    color: #667eea;
    transform: translateX(2px);
  }
  .lyraauth-option.selected {
    border-color: #667eea;
    background: linear-gradient(135deg, #667eea15, #764ba215);
    color: #5a67d8;
    font-weight: 600;
  }
  .lyraauth-image {
    display: block;
    width: 100%;
    height: auto;
    border-radius: 10px;
    border: 1.5px solid #e2e8f0;
    margin-bottom: 10px;
    user-select: none;
    -webkit-user-drag: none;
  }
  .lyraauth-image-row { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
  .lyraauth-image-row .lyraauth-text-input { letter-spacing: 3px; font-family: ui-monospace, monospace; text-transform: uppercase; font-size: 16px; }
  .lyraauth-refresh {
    flex: none; width: 40px; height: 40px; border-radius: 10px; border: 1.5px solid #e2e8f0;
    background: #f8fafc; cursor: pointer; font-size: 18px; color: #4a5568;
  }
  .lyraauth-refresh:hover { border-color: #667eea; color: #667eea; }
  .lyraauth-train { margin-top: 14px; padding-top: 12px; border-top: 1px dashed #e2e8f0; }
  .lyraauth-train-label { font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #718096; margin-bottom: 6px; }
  .lyraauth-train .lyraauth-prompt { font-size: 13.5px; margin-bottom: 8px; }
  .lyraauth-train .lyraauth-option { padding: 7px 11px; font-size: 13px; }
  .lyraauth-text-input {
    width: 100%;
    padding: 10px 14px;
    border: 1.5px solid #e2e8f0;
    border-radius: 10px;
    font-size: 14px;
    outline: none;
    transition: border-color 0.2s;
    box-sizing: border-box;
    color: #1a202c;
  }
  .lyraauth-text-input:focus {
    border-color: #667eea;
    box-shadow: 0 0 0 3px rgba(102,126,234,0.1);
  }
  .lyraauth-submit {
    width: 100%;
    margin-top: 12px;
    padding: 11px;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    color: white;
    border: none;
    border-radius: 10px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: opacity 0.2s, transform 0.1s;
    letter-spacing: 0.3px;
  }
  .lyraauth-submit:hover { opacity: 0.92; transform: translateY(-1px); }
  .lyraauth-submit:active { transform: translateY(0); }
  .lyraauth-submit:disabled { opacity: 0.5; cursor: not-allowed; }
  .lyraauth-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 18px;
    border-top: 1px solid #f0f0f0;
    background: #fafafa;
  }
  .lyraauth-footer-text {
    font-size: 10px;
    color: #5f6b7a;
  }
  .lyraauth-footer-text a {
    color: #667eea;
    text-decoration: none;
  }
  .lyraauth-badge {
    font-size: 10px;
    color: #48bb78;
    display: flex;
    align-items: center;
    gap: 3px;
    font-weight: 600;
  }
  .lyraauth-success {
    padding: 28px 18px;
    text-align: center;
  }
  .lyraauth-success-icon {
    font-size: 42px;
    display: block;
    margin-bottom: 10px;
    animation: lyraauth-pop 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);
  }
  .lyraauth-success-text {
    font-size: 16px;
    font-weight: 700;
    color: #276749;
    margin-bottom: 4px;
  }
  .lyraauth-success-sub {
    font-size: 12px;
    color: #68d391;
  }
  .lyraauth-loading {
    padding: 32px 18px;
    text-align: center;
    color: #a0aec0;
    font-size: 14px;
  }
  .lyraauth-spinner {
    display: inline-block;
    width: 24px;
    height: 24px;
    border: 3px solid #e2e8f0;
    border-top-color: #667eea;
    border-radius: 50%;
    animation: lyraauth-spin 0.7s linear infinite;
    margin-bottom: 10px;
  }
  @keyframes lyraauth-spin { to { transform: rotate(360deg); } }
  @keyframes lyraauth-pop {
    from { transform: scale(0); opacity: 0; }
    to   { transform: scale(1); opacity: 1; }
  }
  .lyraauth-error {
    background: #fff5f5;
    border: 1.5px solid #fc8181;
    border-radius: 10px;
    padding: 10px 14px;
    font-size: 13px;
    color: #c53030;
    margin-top: 10px;
    display: none;
  }
  .lyraauth-option:focus-visible, .lyraauth-submit:focus-visible,
  .lyraauth-text-input:focus-visible, .lyraauth-widget a:focus-visible {
    outline: 3px solid #4338ca;
    outline-offset: 2px;
  }
  .lyraauth-training-note {
    font-size: 10px;
    color: #5f6b7a;
    margin-top: 10px;
    text-align: center;
    line-height: 1.4;
  }
  .lyraauth-training-note a { color: #667eea; text-decoration: none; }
  `;

  // ── Widget Class ─────────────────────────────────────────────────────────────
  class LyraAuth {
    constructor(container, options = {}) {
      this.container = container;
      this.siteKey = options.siteKey || container.getAttribute('data-sitekey') || '';
      this.theme = options.theme || container.getAttribute('data-theme') || 'light';
      this.callback = options.callback || options.onSuccess || namedFunction(container, 'data-callback');
      this.errorCallback = options.errorCallback || namedFunction(container, 'data-error-callback');
      this.expiredCallback = options.expiredCallback || namedFunction(container, 'data-expired-callback');
      this.expiryTimer = null;

      this.challenge = null;
      this.selectedAnswer = null;
      this.sessionId = this._generateSessionId();
      this.startTime = 0;
      this.interacted = false;
      // Real pointer, touch or key input inside the widget (isTrusted is false for scripted events).
      const touched = (e) => { if (e.isTrusted) this.interacted = true; };
      ['pointerdown', 'touchstart', 'keydown'].forEach((t) => container.addEventListener(t, touched, { passive: true }));
      this.token = null;

      this._injectStyles();
      this._render('loading');
      this._fetchChallenge();
    }

    _injectStyles() {
      if (!document.getElementById('lyraauth-styles')) {
        const style = document.createElement('style');
        style.id = 'lyraauth-styles';
        style.textContent = CSS;
        document.head.appendChild(style);
      }
    }

    _generateSessionId() {
      return 'sess_' + Math.random().toString(36).substring(2, 15);
    }

    async _fetchChallenge() {
      try {
        const res = await fetch(`${API_BASE}/challenge?site_key=${encodeURIComponent(this.siteKey)}`);
        if (!res.ok) throw new Error('Failed to load challenge');
        this.challenge = await res.json();
        this.selectedAnswer = null;
        this.startTime = Date.now();
        const pow = this.challenge.pow || {};
        this.powWork = solvePow(pow.salt || '', pow.bits || 0);
        this.powWork.catch(() => {});
        this._render('challenge');
      } catch (e) {
        this._render('error', 'Could not load challenge. Please refresh.');
        if (this.errorCallback) this.errorCallback(e);
      }
    }

    _render(state, errorMsg = '') {
      this.container.innerHTML = '';
      const widget = document.createElement('div');
      widget.className = 'lyraauth-widget';

      // Header
      const header = document.createElement('div');
      header.className = 'lyraauth-header';
      header.innerHTML = `
        <span class="lyraauth-logo">✦</span>
        <div>
          <div class="lyraauth-title">LyraAuth</div>
          <div class="lyraauth-subtitle">Proving you're human, training AI</div>
        </div>
      `;
      widget.appendChild(header);

      if (state === 'loading') {
        const body = document.createElement('div');
        body.className = 'lyraauth-loading';
        body.innerHTML = `<div class="lyraauth-spinner"></div><br>Loading challenge...`;
        widget.appendChild(body);
      } else if (state === 'challenge' && this.challenge) {
        widget.appendChild(this._buildChallengeBody());
      } else if (state === 'success') {
        const body = document.createElement('div');
        body.className = 'lyraauth-success';
        body.innerHTML = `
          <span class="lyraauth-success-icon">✅</span>
          <div class="lyraauth-success-text">You're verified!</div>
          <div class="lyraauth-success-sub">${this.trainingAnswer || !(this.challenge && this.challenge.image) ? 'Your answer helps train Lyra AI ✦' : 'Thanks for proving you\'re human'}</div>
        `;
        widget.appendChild(body);
      } else if (state === 'error') {
        const body = document.createElement('div');
        body.className = 'lyraauth-loading';
        body.style.color = '#e53e3e';
        body.textContent = errorMsg || 'Something went wrong. Please try again.';
        widget.appendChild(body);
      }

      // Footer
      if (state !== 'success') {
        const footer = document.createElement('div');
        footer.className = 'lyraauth-footer';
        footer.innerHTML = `
          <span class="lyraauth-footer-text">
            <a href="https://lyraauth.com/pages/privacy.html" target="_blank">Privacy</a> ·
            <a href="https://lyraauth.com/pages/terms.html" target="_blank">Terms</a> ·
            Your answer trains Lyra AI
          </span>
          <span class="lyraauth-badge">⚡ v${LYRAAUTH_VERSION}</span>
        `;
        widget.appendChild(footer);
      }

      this.container.appendChild(widget);
    }

    _buildChallengeBody() {
      const body = document.createElement('div');
      body.className = 'lyraauth-body';

      const c = this.challenge;

      // Prompt
      const prompt = document.createElement('div');
      prompt.className = 'lyraauth-prompt';
      prompt.id = 'lyraauth-prompt-' + this.sessionId;
      // **bold** is the only markup. Everything else stays plain text, whatever a prompt contains.
      c.prompt.split(/\*\*(.*?)\*\*/g).forEach((part, i) => {
        if (i % 2) {
          const strong = document.createElement('strong');
          strong.textContent = part;
          prompt.appendChild(strong);
        } else {
          prompt.appendChild(document.createTextNode(part));
        }
      });
      body.appendChild(prompt);

      if (c.image) return this._buildImageBody(body, prompt, c);

      // Answer input
      const answersDiv = document.createElement('div');
      answersDiv.className = 'lyraauth-options';
      answersDiv.setAttribute('role', 'group');
      answersDiv.setAttribute('aria-labelledby', prompt.id);

      if (c.options && c.options.length > 0) {
        // Multiple choice
        c.options.forEach(opt => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'lyraauth-option';
          btn.textContent = opt;
          btn.setAttribute('aria-pressed', 'false');
          btn.addEventListener('click', () => {
            this.selectedAnswer = opt;
            body.querySelectorAll('.lyraauth-option').forEach(b => {
              b.classList.remove('selected');
              b.setAttribute('aria-pressed', 'false');
            });
            btn.classList.add('selected');
            btn.setAttribute('aria-pressed', 'true');
          });
          answersDiv.appendChild(btn);
        });
      } else {
        // Free text
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'lyraauth-text-input';
        input.placeholder = 'Type your answer here...';
        input.maxLength = 100;
        input.setAttribute('aria-labelledby', prompt.id);
        input.addEventListener('input', () => {
          this.selectedAnswer = input.value;
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();   // Enter answers the challenge; it must not submit the form
            submitBtn.click();
          }
        });
        answersDiv.appendChild(input);
      }

      body.appendChild(answersDiv);

      // Error box
      const errorDiv = document.createElement('div');
      errorDiv.className = 'lyraauth-error';
      errorDiv.setAttribute('role', 'alert');
      errorDiv.id = 'lyraauth-error-' + this.sessionId;
      body.appendChild(errorDiv);

      // Submit
      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'lyraauth-submit';
      submitBtn.textContent = 'Verify →';
      submitBtn.addEventListener('click', () => this._submit(submitBtn, errorDiv));
      body.appendChild(submitBtn);

      // Training transparency note
      const note = document.createElement('div');
      note.className = 'lyraauth-training-note';
      note.innerHTML = `Your answer is stored without your IP or identity and used to train Lyra AI.
        <a href="https://lyraauth.com/pages/privacy.html" target="_blank">Learn more</a>`;
      body.appendChild(note);

      return body;
    }

    // 1.4.0: read the image; optionally answer the training question underneath.
    _buildImageBody(body, prompt, c) {
      const img = document.createElement('img');
      img.className = 'lyraauth-image';
      img.src = c.image;
      img.alt = 'Distorted characters to type. If you cannot read them, use the new image button.';
      img.draggable = false;
      body.appendChild(img);

      const row = document.createElement('div');
      row.className = 'lyraauth-image-row';
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'lyraauth-text-input';
      input.placeholder = 'Characters';
      input.maxLength = 12;
      input.autocomplete = 'off';
      input.autocapitalize = 'characters';
      input.spellcheck = false;
      input.setAttribute('aria-labelledby', prompt.id);
      input.addEventListener('input', () => { this.selectedAnswer = input.value; });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); submitBtn.click(); }
      });
      const again = document.createElement('button');
      again.type = 'button';
      again.className = 'lyraauth-refresh';
      again.title = 'New image';
      again.setAttribute('aria-label', 'Show a new image');
      again.textContent = '↻';
      again.addEventListener('click', () => this._fetchChallenge());
      row.appendChild(input);
      row.appendChild(again);
      body.appendChild(row);

      const errorDiv = document.createElement('div');
      errorDiv.className = 'lyraauth-error';
      errorDiv.setAttribute('role', 'alert');
      errorDiv.id = 'lyraauth-error-' + this.sessionId;
      body.appendChild(errorDiv);

      this.trainingAnswer = null;
      if (c.training && c.training.options && c.training.options.length) {
        const train = document.createElement('div');
        train.className = 'lyraauth-train';
        const label = document.createElement('div');
        label.className = 'lyraauth-train-label';
        label.textContent = 'Optional · help train Lyra';
        const q = document.createElement('div');
        q.className = 'lyraauth-prompt';
        q.id = 'lyraauth-train-' + this.sessionId;
        q.textContent = c.training.prompt.replace(/\*\*/g, '');
        const opts = document.createElement('div');
        opts.className = 'lyraauth-options';
        opts.setAttribute('role', 'group');
        opts.setAttribute('aria-labelledby', q.id);
        c.training.options.forEach(opt => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'lyraauth-option';
          b.textContent = opt;
          b.setAttribute('aria-pressed', 'false');
          b.addEventListener('click', () => {
            const on = this.trainingAnswer !== opt;
            this.trainingAnswer = on ? opt : null;
            opts.querySelectorAll('.lyraauth-option').forEach(x => { x.classList.remove('selected'); x.setAttribute('aria-pressed', 'false'); });
            if (on) { b.classList.add('selected'); b.setAttribute('aria-pressed', 'true'); }
          });
          opts.appendChild(b);
        });
        train.appendChild(label); train.appendChild(q); train.appendChild(opts);
        body.appendChild(train);
      }

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'lyraauth-submit';
      submitBtn.textContent = 'Verify →';
      submitBtn.addEventListener('click', () => this._submit(submitBtn, errorDiv));
      body.appendChild(submitBtn);

      const note = document.createElement('div');
      note.className = 'lyraauth-training-note';
      note.innerHTML = `Your answer to the optional question is used to train Lyra AI.
        <a href="https://lyraauth.com/pages/privacy.html" target="_blank">Learn more</a>`;
      body.appendChild(note);
      return body;
    }

    async _submit(btn, errorDiv) {
      if (!this.selectedAnswer || !this.selectedAnswer.trim()) {
        errorDiv.style.display = 'block';
        errorDiv.textContent = 'Please select or enter an answer first.';
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Verifying...';
      errorDiv.style.display = 'none';

      const answerTimeMs = Date.now() - this.startTime;
      let powNonce = null;
      try { powNonce = await this.powWork; } catch (e) { powNonce = null; }

      try {
        const res = await fetch(`${API_BASE}/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            challenge_id: this.challenge.id,
            session_id: this.sessionId,
            answer: this.selectedAnswer,
            answer_time_ms: answerTimeMs,
            site_key: this.siteKey,
            user_agent: navigator.userAgent,
            pow_nonce: powNonce,
            training_answer: this.trainingAnswer || null,
            signals: {
              webdriver: navigator.webdriver === true,
              interacted: !!this.interacted,
              headless: /HeadlessChrome/.test(navigator.userAgent),
            },
          }),
        });

        const result = await res.json();

        if (result.success && result.token) {
          this.token = result.token;
          this._render('success');

          // Store token for form submission
          this._injectHiddenToken(result.token);
          this.expiryTimer = setTimeout(() => this._expire(), TOKEN_LIFETIME_MS);

          // Call user callback
          if (this.callback) this.callback(result.token);

          // Dispatch event
          this.container.dispatchEvent(new CustomEvent('lyraauth-success', {
            detail: { token: result.token },
            bubbles: true,
          }));
        } else {
          errorDiv.style.display = 'block';
          errorDiv.textContent = 'That doesn\'t look right. Try again!';
          btn.disabled = false;
          btn.textContent = 'Try Again →';
          setTimeout(() => this._fetchChallenge(), 1500);
        }
      } catch (e) {
        errorDiv.style.display = 'block';
        errorDiv.textContent = 'Network error. Please check your connection.';
        btn.disabled = false;
        btn.textContent = 'Retry →';
      }
    }

    _removeHiddenToken() {
      ['lyraauth_token', 'lyraauth-token'].forEach(name => {
        const existing = document.getElementById(name + '-' + this.sessionId);
        if (existing) existing.remove();
      });
    }

    // The token can't be used any more, so nothing may submit it: clear it and start again.
    _expire() {
      if (this.expiredCallback) this.expiredCallback();
      this.container.dispatchEvent(new CustomEvent('lyraauth-expired', { bubbles: true }));
      this.reset();
    }

    _injectHiddenToken(token) {
      // lyraauth_token is the real field name. lyraauth-token is what the docs used to say.
      ['lyraauth_token', 'lyraauth-token'].forEach(name => {
        const id = name + '-' + this.sessionId;
        const existing = document.getElementById(id);
        if (existing) existing.remove();
        const input = document.createElement('input');
        input.type = 'hidden';
        input.id = id;
        input.name = name;
        input.value = token;
        this.container.parentNode.insertBefore(input, this.container.nextSibling);
      });
    }

    getToken() { return this.token; }
    reset() {
      clearTimeout(this.expiryTimer);
      this._removeHiddenToken();
      this.token = null;
      this.selectedAnswer = null;
      this.challenge = null;
      this._render('loading');
      this._fetchChallenge();
    }
  }

  // ── Auto-initialize ──────────────────────────────────────────────────────────
  function init() {
    document.querySelectorAll('.lyraauth[data-sitekey]').forEach(el => {
      if (!el._lyraauth) {
        el._lyraauth = new LyraAuth(el);
      }
    });
  }

  // Public API
  window.LyraAuth = {
    render: (container, options) => new LyraAuth(
      typeof container === 'string' ? document.getElementById(container) : container,
      options
    ),
    init,
    version: LYRAAUTH_VERSION,
  };

  // Auto-init on DOMContentLoaded
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})(window);
