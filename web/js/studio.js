// Demo studio: plays the whole demo by itself (title, problem, live demo on the real backend,
// simulator, architecture) with an Amazon Polly voiceover and captions, and records only this
// page with Chrome's tab capture. Nothing else on the screen ends up in the video.
import { getConfig, saveDemoKey } from './config.js';
import { SPOKEN, clipForDistance } from '../shared/texts.js';

const $ = (id) => document.getElementById(id);
const cfg = getConfig();
const NARR = SPOKEN.narr;
const VOICE_VERSION = '4';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clips = {}; // narration key -> { url, dur }
const words = (t) => t.trim().split(/\s+/).length;
const estimate = (t) => Math.max(2500, (words(t) / 2.6) * 1000);
let busy = false;

// Narrator voices served by GET /voice/narr-<voice>/<clip>.mp3 (see backend/src/handlers/voice.mjs).
const VOICES = { arjun: 'Arjun', kajal: 'Kajal', matthew: 'Matthew' };
const lsGet = (k) => {
  try {
    return localStorage.getItem(k) || '';
  } catch {
    return '';
  }
};
const lsSet = (k, v) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
};
const qVoice = new URLSearchParams(location.search).get('voice');
let narrVoice = VOICES[qVoice] ? qVoice : VOICES[lsGet('kk.narrvoice')] ? lsGet('kk.narrvoice') : 'arjun';
// Played slightly faster than Polly reads it (pitch is kept), so the film stays under 3 minutes.
const RATE = { arjun: 1.1, kajal: 1.05, matthew: 1 };
const rate = () => RATE[narrVoice] || 1;
const playMs = (c) => (c.url ? c.dur / rate() : c.dur);

// Captions show numbers as digits; the voice reads the words.
const SHOW = [
  [/one hundred and twenty-seven kilometre mark/g, '127 km mark'],
  [/thirty-four thousand/g, '34,000'],
  [/about thirty metres/g, 'about 30 metres'],
  [/need sixty or more/g, 'need 60 or more'],
  [/fifty-metre/g, '50-metre'],
  [/thirty-metre/g, '30-metre'],
  [/Twenty test vehicles/g, '20 test vehicles'],
  [/forty vehicles/g, '40 vehicles'],
  [/three hundred runs/g, '300 runs'],
  [/thirty percent/g, '30%'],
  [/fifty percent/g, '50%'],
  [/two kilometres/g, '2 km'],
];
const display = (t) => SHOW.reduce((acc, [re, r]) => acc.replace(re, r), t);

// ------------------------------------------------------------------ stage
function fit() {
  const s = Math.min(innerWidth / 1280, innerHeight / 720);
  $('stage').style.transform = `translate(-50%, -50%) scale(${s})`;
}
addEventListener('resize', fit);
fit();

function show(id) {
  for (const s of document.querySelectorAll('.scene')) s.classList.toggle('on', s.id === id);
}

// ------------------------------------------------------------------ captions + narration
const cap = $('caption');
function caption(html) {
  cap.innerHTML = html;
  cap.classList.add('on');
}
function hideCaption() {
  cap.classList.remove('on');
}

const narrator = new Audio();
async function say(key, { onProgress } = {}) {
  const text = NARR[key].replaceAll('{KK}', 'Kohra Kavach');
  const c0 = clips[key] || { url: null, dur: estimate(text) };
  const c = { url: c0.url, dur: playMs(c0) };
  // Show the narration a sentence at a time, timed by word count.
  const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
  const total = words(text);
  let acc = 0;
  const cues = sentences.map((s) => {
    const at = acc / total;
    acc += words(s);
    return { at, s: s.trim() };
  });
  let shown = -1;
  const t0 = performance.now();
  const tick = () => {
    const f = Math.min(1, (performance.now() - t0) / c.dur);
    let i = 0;
    while (i + 1 < cues.length && f >= cues[i + 1].at) i++;
    if (i !== shown) {
      shown = i;
      caption(display(cues[i].s));
    }
    if (onProgress) onProgress(f);
  };
  const timer = setInterval(tick, 100);
  tick();
  if (c.url) {
    narrator.src = c.url;
    narrator.preservesPitch = true;
    narrator.defaultPlaybackRate = narrator.playbackRate = rate();
    const ended = new Promise((r) => {
      narrator.onended = r;
      narrator.onerror = r;
    });
    try {
      await narrator.play();
    } catch {
      /* fall through to the timer */
    }
    await Promise.race([ended, sleep(c.dur + 1500)]);
  } else {
    await sleep(c.dur);
  }
  clearInterval(timer);
  if (onProgress) onProgress(1);
  hideCaption();
}

function audioDuration(url) {
  return new Promise((res) => {
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => res(Number.isFinite(a.duration) ? a.duration * 1000 : null);
    a.onerror = () => res(null);
    a.src = url;
  });
}

let loadToken = 0;
async function loadNarration(voice) {
  const token = ++loadToken;
  const keys = Object.keys(NARR);
  const got = {};
  const used = [];
  let ok = 0;
  setReady(false);
  $('cVoice').className = '';
  $('cVoice').textContent = `Voiceover: loading ${VOICES[voice]}…`;
  const one = async (k) => {
    let url = null;
    let dur = estimate(NARR[k]);
    if (!cfg.local && cfg.apiBase) {
      for (let attempt = 0; attempt < 2 && !url; attempt++) {
        try {
          const r = await fetch(`${cfg.apiBase}/voice/narr-${voice}/${k}.mp3?v=${VOICE_VERSION}`);
          if (r.ok) {
            used.push(r.headers.get('x-voice') || '');
            url = URL.createObjectURL(await r.blob());
            dur = (await audioDuration(url)) || dur;
            ok++;
          }
        } catch {
          /* captions still play, silently */
        }
      }
    }
    got[k] = { url, dur };
    if (token === loadToken) $('cVoice').textContent = `Voiceover: loading ${VOICES[voice]}… ${ok}/${keys.length}`;
  };
  const queue = [...keys];
  await Promise.all([0, 1, 2].map(async () => {
    while (queue.length) await one(queue.shift());
  }));
  if (token !== loadToken) return; // another voice was picked meanwhile
  for (const k of keys) clips[k] = got[k];
  const names = [...new Set(used.filter(Boolean).map((v) => v.split('/').slice(0, 2).join(', ')))];
  const mixed = names.length > 1;
  $('cVoice').className = ok === keys.length && !mixed ? 'ok' : 'bad';
  $('cVoice').innerHTML =
    `${ok === keys.length && !mixed ? '<span class="ok">✓</span>' : '<span class="bad">!</span>'} Voiceover: ${ok}/${keys.length} clips ready` +
    (names.length ? ` · ${names.join(' + ')}` : '') +
    (cfg.local ? ' (local run: captions only)' : '') +
    (mixed ? ' (voices are mixed: pick the voice again)' : '') +
    (ok < keys.length && !cfg.local ? ' (missing clips will show captions only)' : '');
  setReady(true);
}

function setReady(on) {
  $('previewBtn').disabled = !on;
  $('recBtn').disabled = !on || !navigator.mediaDevices?.getDisplayMedia;
  $('voiceTry').disabled = !on;
  $('voiceSel').disabled = !on && busy;
}

const sample = new Audio();
function trySample() {
  if (!sample.paused) {
    sample.pause();
    $('voiceTry').textContent = '▶ Hear it';
    return;
  }
  const c = clips.title;
  if (!c?.url) return;
  sample.src = c.url;
  sample.preservesPitch = true;
  sample.defaultPlaybackRate = sample.playbackRate = rate();
  sample.onended = () => ($('voiceTry').textContent = '▶ Hear it');
  sample.play().then(() => ($('voiceTry').textContent = '■ Stop')).catch(() => {});
}

// ------------------------------------------------------------------ backend + frames
const key = () => {
  try {
    return localStorage.getItem('kk.demokey') || '';
  } catch {
    return '';
  }
};
async function api(path, body) {
  try {
    const r = await fetch(`${cfg.apiBase}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-demo-key': key() },
      body: JSON.stringify(body || {}),
    });
    return r.ok;
  } catch {
    return false;
  }
}

const frames = { dash: $('dash'), phone: $('phone'), sim: $('sim'), fleet: $('fleet') };
const doc = (f) => frames[f].contentDocument;
function loadFrames() {
  const loads = [];
  const src = {
    dash: 'dashboard.html',
    phone: 'drive.html?mode=replay&km=124.8&lang=hi&speed=80',
    sim: 'sim.html?v=30&a=30',
    fleet: 'fleet.html',
  };
  for (const [k, url] of Object.entries(src)) {
    loads.push(
      new Promise((r) => {
        frames[k].onload = () => {
          const d = frames[k].contentDocument;
          // The demo doesn't need the control room's demo-key box, and a password field can
          // pull the browser's autofill on top of the video: take it out of the picture.
          if (k === 'dash') d?.querySelector('.keyrow')?.remove();
          // Each page is shown whole and at a fixed size: no scrollbars in the video.
          if (d?.head) {
            const st = d.createElement('style');
            st.textContent = 'html{overflow:hidden!important}*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important}';
            d.head.appendChild(st);
          }
          r();
        };
      })
    );
    frames[k].src = `${url}${url.includes('?') ? '&' : '?'}studio=${Date.now()}`;
  }
  return Promise.all(loads);
}
const click = (f, id) => {
  const el = doc(f) && doc(f).getElementById(id);
  if (el) el.click();
  return !!el;
};
const setVal = (f, id, v) => {
  const el = doc(f) && doc(f).getElementById(id);
  if (!el) return;
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
};
const num = (f, id) => Number((doc(f)?.getElementById(id)?.textContent || '').replace(/[^\d.]/g, '')) || 0;

async function waitFor(fn, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (fn()) return true;
    await sleep(250);
  }
  return false;
}

// If the phone frame isn't allowed to play sound, play its clips from here instead.
const phoneAudio = new Audio();
const phoneMuted = () => {
  const t = doc('phone')?.getElementById('tapVoice');
  return !!t && !t.classList.contains('hidden');
};
function playPhoneClip(clip) {
  phoneAudio.src = `${cfg.local ? '' : cfg.apiBase}${cfg.local ? `audio/hi/${clip}.mp3` : `/voice/hi/${clip}.mp3`}`;
  phoneAudio.play().catch(() => {});
}
function phoneDistanceM() {
  const d = doc('phone');
  if (!d) return null;
  const n = parseFloat((d.getElementById('pNum')?.textContent || '').replace(',', '.'));
  const u = (d.getElementById('pUnit')?.textContent || '').toLowerCase();
  if (!Number.isFinite(n)) return null;
  return /k|कि/.test(u) ? n * 1000 : n;
}

function ringAround(f, id) {
  const el = doc(f)?.getElementById(id);
  const ring = $('ring');
  if (!el) return;
  const box = el.closest('.kpi') || el;
  const r = box.getBoundingClientRect();
  const s = 0.68; // .dashwrap: left 67 + 1px border, top 40 + 1px border, iframe scale 0.68
  ring.style.left = `${68 + r.left * s - 5}px`;
  ring.style.top = `${41 + r.top * s - 5}px`;
  ring.style.width = `${r.width * s + 10}px`;
  ring.style.height = `${r.height * s + 10}px`;
  ring.classList.remove('hidden');
}

// Wake the backend up (first requests after a quiet spell are slow) before the camera rolls.
function warmUp() {
  fetch(`${cfg.apiBase}/state`, { cache: 'no-store' }).catch(() => {});
  return new Promise((resolve) => {
    if (!cfg.wsUrl) return resolve();
    let ws;
    const done = () => {
      try {
        ws && ws.close();
      } catch {
        /* ignore */
      }
      resolve();
    };
    const timer = setTimeout(done, 15000);
    try {
      ws = new WebSocket(`${cfg.wsUrl}${cfg.wsUrl.includes('?') ? '&' : '?'}role=sim&lang=en&vid=warmup&label=warmup`);
      ws.onopen = () => {
        ws.send(JSON.stringify({ action: 'hello', role: 'sim', lang: 'en', vid: 'warmup', label: 'warmup' }));
        setTimeout(() => {
          clearTimeout(timer);
          done();
        }, 1500);
      };
      ws.onerror = () => {
        clearTimeout(timer);
        done();
      };
    } catch {
      clearTimeout(timer);
      done();
    }
  });
}

// ------------------------------------------------------------------ the film
async function film() {
  show('sTitle');
  await sleep(900);
  await say('title');
  await sleep(400);

  show('sProblem');
  await sleep(700);
  await say('fog');
  await sleep(400);

  show('sNews');
  await sleep(700);
  await say('news');
  await sleep(400);

  show('sIdea');
  await sleep(600);
  await say('idea');
  await sleep(400);

  // ---- tell first: what the live demo is
  show('sDemoIntro');
  await sleep(700);
  await say('intro');
  await sleep(300);

  // ---- then show it, live on the real backend
  show('sDemo');
  click('dash', 'focusMathura');
  const comply = doc('phone')?.getElementById('rpComply');
  if (comply) comply.checked = true;
  setVal('fleet', 'n', 20);
  setVal('fleet', 'km', 127);
  // The bus stops once the narration has introduced the demo (detection adds ~2 s on top).
  const demoSec = playMs(clips.demo || { url: null, dur: estimate(NARR.demo) }) / 1000;
  setVal('fleet', 'after', Math.max(9, Math.round(0.9 + 4.6 + demoSec - 1.2)));
  setVal('fleet', 'dur', 150);
  setVal('fleet', 'vis', 50);
  click('fleet', 'start');
  click('phone', 'startBtn');
  await sleep(900);
  if (phoneMuted()) {
    doc('phone').getElementById('tapVoice').classList.add('hidden');
    playPhoneClip('active');
  }
  caption('<span class="who">Phone, in Hindi:</span> “Kohra Kavach is on. Keep your distance and drive slowly in fog.”');
  await sleep(4600);
  hideCaption();
  await say('demo');
  await waitFor(() => num('dash', 'kHazards') > 0 || phoneDistanceM() !== null, 45000);
  await sleep(600);
  if (phoneMuted()) {
    doc('phone').getElementById('tapVoice').classList.add('hidden');
    const d = phoneDistanceM();
    playPhoneClip(clipForDistance(d || 1500));
  }
  caption('<span class="who">Phone, in Hindi:</span> “Caution! Stopped vehicles ahead. Slow down.”');
  await sleep(5600);
  hideCaption();
  ringAround('dash', 'kLatency');
  await say('stop');
  $('ring').classList.add('hidden');
  // Start the simulator now at x6 so its run has played out by the time it's on screen.
  click('sim', 'fast');
  click('sim', 'fast');
  click('sim', 'play');
  await say('queue');
  await sleep(2500);

  // ---- simulator
  show('sSim');
  let carded = false;
  await sleep(1500);
  await say('sim', {
    onProgress: (f) => {
      if (!carded && f > 0.42) {
        carded = true;
        document.querySelector('.simwrap').classList.add('dim');
        $('simCard').classList.add('on');
      }
    },
  });
  await sleep(1000);

  show('sAws');
  await sleep(600);
  await say('aws');
  await sleep(500);

  show('sFuture');
  await sleep(600);
  await say('future');
  await sleep(500);

  show('sEnd');
  await sleep(700);
  await say('end');
  await sleep(3000);
}

// ------------------------------------------------------------------ recording
async function startRecording() {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 30, displaySurface: 'browser' },
    audio: { suppressLocalAudioPlayback: false },
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
    surfaceSwitching: 'exclude',
    systemAudio: 'exclude',
  });
  const [track] = stream.getVideoTracks();
  if (window.CropTarget && track.cropTo) {
    try {
      await track.cropTo(await CropTarget.fromElement($('stage')));
    } catch (e) {
      console.warn('crop failed, recording the whole tab', e);
    }
  }
  const type = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) =>
    MediaRecorder.isTypeSupported(t)
  );
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 160_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data && e.data.size && chunks.push(e.data);
  return { stream, rec, chunks, type, hasAudio: stream.getAudioTracks().length > 0 };
}

async function finishRecording(r) {
  if (r.rec.state !== 'inactive') {
    await new Promise((res) => {
      r.rec.onstop = res;
      r.rec.stop();
    });
  }
  r.stream.getTracks().forEach((t) => t.stop());
  const blob = new Blob(r.chunks, { type: r.type });
  const ext = r.type.startsWith('video/mp4') ? 'mp4' : 'webm';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `kohra-kavach-demo.${ext}`;
  document.body.appendChild(a);
  a.click();
  return { mb: (blob.size / 1e6).toFixed(1), name: a.download };
}

function resetScenes() {
  hideCaption();
  $('ring').classList.add('hidden');
  $('simCard').classList.remove('on');
  document.querySelector('.simwrap').classList.remove('dim');
  sample.pause();
  show('none');
}

async function run(record) {
  if (busy) return;
  busy = true;
  $('voiceSel').disabled = true;
  $('msg').textContent = 'Getting ready…';
  let rec = null;
  try {
    if (record) {
      rec = await startRecording();
      if (!rec.hasAudio) {
        rec.stream.getTracks().forEach((t) => t.stop());
        $('msg').innerHTML = '<span class="bad">Tab audio was off, so the video would be silent.</span> Click Record again and keep “Also share tab audio” on.';
        busy = false;
        return;
      }
    }
    resetScenes();
    await Promise.all([loadFrames(), warmUp()]);
    await api('/reset');
    await api('/fog/override', { visibility: 50, minutes: 60 });
    await sleep(1500);
    $('prep').classList.add('hidden');
    document.body.classList.add('recording');
    await sleep(400);
    if (rec) {
      rec.stream.getVideoTracks()[0].addEventListener('ended', () => rec.rec.state !== 'inactive' && rec.rec.stop());
      rec.rec.start(1000);
    }
    await film();
    const out = rec ? await finishRecording(rec) : null;
    document.body.classList.remove('recording');
    $('prep').classList.remove('hidden');
    if (rec) {
      $('msg').innerHTML = `<span class="ok">Done.</span> Saved <b>${out.name}</b> (${out.mb} MB) to your Downloads. Upload it to YouTube, or record again.`;
    } else {
      $('msg').innerHTML = '<span class="ok">Preview finished.</span> Click Record when you are ready.';
    }
  } catch (e) {
    console.error(e);
    if (rec && rec.rec.state === 'recording') await finishRecording(rec);
    document.body.classList.remove('recording');
    $('prep').classList.remove('hidden');
    $('msg').innerHTML = `<span class="bad">Stopped:</span> ${e.message || e}`;
  }
  busy = false;
  $('voiceSel').disabled = false;
}

// ------------------------------------------------------------------ preflight
async function preflight() {
  const health = await fetch(`${cfg.apiBase}/health`)
    .then((r) => r.ok)
    .catch(() => false);
  $('cBackend').innerHTML = health ? '<span class="ok">✓</span> Backend is up' : '<span class="bad">✗</span> Backend not reachable';
  const showKey = () => {
    const has = !!key();
    $('cKey').innerHTML = has ? '<span class="ok">✓</span> Demo key saved (fog and reset will work)' : '<span class="bad">✗</span> No demo key saved: type it below so the demo can set the fog to 50 m';
    $('keyBox').classList.toggle('hidden', has);
  };
  showKey();
  $('keySave').addEventListener('click', () => {
    saveDemoKey($('keyIn').value.trim());
    $('keyIn').value = '';
    showKey();
  });
  $('voiceSel').value = narrVoice;
  $('voiceSel').addEventListener('change', () => {
    narrVoice = $('voiceSel').value;
    lsSet('kk.narrvoice', narrVoice);
    sample.pause();
    $('voiceTry').textContent = '▶ Hear it';
    loadNarration(narrVoice);
  });
  $('voiceTry').addEventListener('click', trySample);
  if (!navigator.mediaDevices?.getDisplayMedia) $('msg').textContent = 'This browser cannot record a tab. Use desktop Chrome.';
  await loadNarration(narrVoice);
}

const only = new URLSearchParams(location.search).get('scene');
if (only) {
  $('prep').classList.add('hidden');
  show(only);
  if (only === 'sSim' || only === 'sDemo') {
    loadFrames().then(() => {
      if (only !== 'sSim') return;
      click('sim', 'fast');
      click('sim', 'fast');
      click('sim', 'play');
    });
  }
}
$('recBtn').addEventListener('click', () => run(true));
$('previewBtn').addEventListener('click', () => run(false));
preflight();
