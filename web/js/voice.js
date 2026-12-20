// Voice alerts: a short chime, then a Polly clip (audio/<lang>/<key>.mp3). If the clip is
// missing or blocked, the browser's own speech engine reads the same sentence.
import { SPOKEN, clipForDistance } from '../shared/texts.js';
import { getConfig } from './config.js';

function silentWavUrl() {
  const n = 800;
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + n, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  w(36, 'data');
  v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

export class Voice {
  constructor(lang = 'hi') {
    this.lang = lang;
    this.ctx = null;
    this.el = null;
    this.token = 0;
  }

  // Call from a tap: browsers only allow sound after a user gesture.
  async unlock() {
    // Without a tap these promises can stay pending forever, so never wait more than 300 ms.
    const soon = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 300))]);
    try {
      this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
      await soon(this.ctx.resume());
    } catch {
      /* no Web Audio */
    }
    try {
      this.el = this.el || new Audio();
      this.el.src = silentWavUrl();
      await soon(this.el.play());
    } catch {
      /* will fall back to speech */
    }
    try {
      if ('speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        speechSynthesis.speak(u);
      }
    } catch {
      /* no speech engine */
    }
    this.warm();
  }

  // True once the browser lets us play sound (after a tap, or always for an installed app).
  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  chime(urgent = false) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const n = urgent ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'square';
      o.frequency.value = urgent ? 1175 : 880;
      const s = t + i * 0.22;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(0.35, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(s);
      o.stop(s + 0.2);
    }
  }

  stop() {
    this.token++;
    try {
      if (this.el) this.el.pause();
    } catch {
      /* ignore */
    }
    try {
      if ('speechSynthesis' in window) speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }

  // On AWS the clips come from Amazon Polly through the HTTP API (made on first request, then
  // cached for a year). Locally they are the files made by `npm run audio`.
  clipUrl(key) {
    const cfg = getConfig();
    return !cfg.local && cfg.apiBase ? `${cfg.apiBase}/voice/${this.lang}/${key}.mp3` : `audio/${this.lang}/${key}.mp3`;
  }

  // Fetch every clip for the current language once, so the first warning plays without delay.
  warm() {
    if (this.warmedLang === this.lang) return;
    this.warmedLang = this.lang;
    for (const key of Object.keys(SPOKEN[this.lang] || {})) fetch(this.clipUrl(key)).catch(() => {});
  }

  playClip(url) {
    return new Promise((resolve) => {
      const el = this.el || (this.el = new Audio());
      let done = false;
      const finish = (ok) => {
        if (!done) {
          done = true;
          resolve(ok);
        }
      };
      el.onended = () => finish(true);
      el.onerror = () => finish(false);
      el.src = url;
      el.play().catch(() => finish(false));
      setTimeout(() => finish(true), 9000);
    });
  }

  speak(text) {
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = this.lang === 'hi' ? 'hi-IN' : 'en-IN';
    const voices = speechSynthesis.getVoices();
    const v = voices.find((x) => x.lang === u.lang) || voices.find((x) => x.lang.startsWith(this.lang));
    if (v) u.voice = v;
    u.rate = 1.02;
    speechSynthesis.speak(u);
  }

  async say(key, { urgent = false } = {}) {
    this.stop();
    const my = this.token;
    this.chime(urgent);
    await new Promise((r) => setTimeout(r, urgent ? 700 : 480));
    if (my !== this.token) return;
    const ok = await this.playClip(this.clipUrl(key));
    if (!ok && my === this.token) this.speak(SPOKEN[this.lang][key] || key);
  }

  distance(d) {
    return this.say(clipForDistance(d), { urgent: d <= 500 });
  }
}
