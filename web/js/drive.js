// The phone app. Sends position once a second, detects sudden stops locally, and turns
// the hazards the server pushes into a big red screen and spoken distance warnings.
import { getConfig, vehicleId, loadCorridor, prefs } from './config.js';
import { KKSocket } from './ws-client.js';
import { Voice } from './voice.js';
import { StopDetector } from '../shared/detector.js';
import { VirtualVehicle } from '../shared/virtual-vehicle.js';
import { APP, ANNOUNCE_BANDS_M, SAFE_FOG_SPEED_KMH } from '../shared/config.js';
import { UI } from '../shared/texts.js';

const $ = (id) => document.getElementById(id);
const cfg = getConfig();
const qs = new URLSearchParams(location.search);

const S = {
  lang: qs.get('lang') || prefs.get('lang', 'hi'),
  mode: qs.get('mode') || prefs.get('mode', 'gps'),
  corridor: null,
  running: false,
  sock: null,
  voice: null,
  detector: null,
  vv: null,
  watchId: null,
  timer: null,
  wakeLock: null,
  fix: null,
  mm: null,
  hazards: [],
  hazardsSeg: null,
  fog: null,
  announced: new Map(),
  seen: new Set(),
  wasWarned: false,
  lastSent: 0,
  latency: null,
  net: 'offline',
  lastMsg: '',
};

// ------------------------------------------------------------------ setup screen
function t() {
  return UI[S.lang];
}

function renderSetup() {
  document.documentElement.lang = S.lang;
  $('brandName').textContent = S.lang === 'hi' ? APP.nameHi : APP.name;
  $('title').innerHTML = S.lang === 'hi' ? `${APP.nameHi}<small>${APP.name}</small>` : `${APP.name}<small>${APP.nameHi}</small>`;
  $('lead').textContent = S.lang === 'hi' ? APP.taglineHi : APP.tagline;
  $('startBtn').textContent = S.lang === 'hi' ? 'शुरू करें' : 'Start';
  $('safety').textContent =
    S.lang === 'hi'
      ? 'चलाने से पहले फ़ोन को होल्डर में लगा दें। फ़ोन छूने की ज़रूरत नहीं, चेतावनी बोलकर दी जाएगी।'
      : 'Mount the phone before you drive. You never need to touch it: warnings are spoken.';
  for (const b of $('langSeg').children) b.classList.toggle('on', b.dataset.v === S.lang);
  for (const b of $('modeSeg').children) b.classList.toggle('on', b.dataset.v === S.mode);
  $('replayOpts').classList.toggle('hidden', S.mode !== 'replay');
  $('autoOpts').classList.toggle('hidden', S.mode !== 'gps');
  $('autoStart').checked = prefs.get('autoStart', '1') === '1';
  $('autoLbl').textContent = S.lang === 'hi' ? 'ऐप खोलते ही अपने-आप शुरू हो जाए' : 'Start by itself whenever I open the app';
  $('autoNote').textContent =
    S.lang === 'hi'
      ? 'पहली बार शुरू करने के बाद, बस ऐप खोलना काफ़ी है। यह सिर्फ़ कवर किए गए एक्सप्रेसवे पर चेतावनी देता है, बाकी जगह चुप रहता है।'
      : 'After the first start, opening the app is enough: no button. It only warns on covered expressways and stays quiet elsewhere.';

  const warn = [];
  if (!cfg.wsUrl) {
    warn.push('No backend is configured yet. Run <code>npm run local</code> and open this page from that server, or fill in <code>wsUrl</code> in <code>js/config.js</code> after deploying (or open this page once with <code>?ws=wss://…</code>).');
  }
  if (S.mode === 'gps' && !window.isSecureContext) {
    warn.push('Live GPS needs HTTPS. Use the deployed (Amplify) link on your phone, or pick <b>Demo replay</b> here.');
  }
  $('cfgWarn').innerHTML = warn.join('<br><br>');
  $('cfgWarn').classList.toggle('hidden', !warn.length);
}

function wireSetup() {
  $('langSeg').addEventListener('click', (e) => {
    const v = e.target.dataset && e.target.dataset.v;
    if (!v) return;
    S.lang = v;
    prefs.set('lang', v);
    renderSetup();
  });
  $('modeSeg').addEventListener('click', (e) => {
    const v = e.target.dataset && e.target.dataset.v;
    if (!v) return;
    S.mode = v;
    prefs.set('mode', v);
    renderSetup();
  });
  $('rpKm').value = qs.get('km') || prefs.get('rpKm', '124.5');
  $('rpSpeed').value = qs.get('speed') || prefs.get('rpSpeed', '80');
  $('rpDir').value = qs.get('dir') === 'N' ? 'YEX#N' : prefs.get('rpDir', 'YEX#S');
  $('rpComply').checked = prefs.get('rpComply', '1') === '1';
  $('startBtn').addEventListener('click', () => start());
  $('autoStart').addEventListener('change', (e) => prefs.set('autoStart', e.target.checked ? '1' : '0'));
  $('tapVoice').addEventListener('click', unlockFromTap);
  $('stopBtn').addEventListener('click', stop);
  $('voiceBtn').addEventListener('click', () => S.voice && S.voice.say('test'));
  $('simStopBtn').addEventListener('click', simulateStop);
}

// ------------------------------------------------------------------ run
async function start({ auto = false } = {}) {
  if (S.running) return;
  if (!S.corridor) return toast('Loading map data…');
  prefs.set('rpKm', $('rpKm').value);
  prefs.set('rpSpeed', $('rpSpeed').value);
  prefs.set('rpDir', $('rpDir').value);
  prefs.set('rpComply', $('rpComply').checked ? '1' : '0');

  S.voice = new Voice(S.lang);
  await S.voice.unlock();
  await requestWakeLock();
  // Opened without a tap (auto-start): browsers may hold back sound until the first touch.
  // An app installed to the home screen is usually allowed to play sound straight away.
  $('tapVoice').classList.toggle('hidden', S.voice.ready);
  if (!S.voice.ready) document.addEventListener('pointerdown', unlockFromTap, { once: true });
  if (S.mode === 'gps' && typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
    try {
      await DeviceMotionEvent.requestPermission();
    } catch {
      /* motion is optional */
    }
  }
  S.detector = new StopDetector();
  S.announced.clear();
  S.seen.clear();
  S.hazards = [];
  S.latency = null;
  S.wasWarned = false;

  if (cfg.wsUrl) {
    S.sock = new KKSocket(
      cfg.wsUrl,
      { role: 'driver', lang: S.lang, vid: vehicleId(), label: S.mode === 'replay' ? 'Phone (replay)' : 'Phone' },
      { onMessage, onStatus: setNet, hello: { role: 'driver', lang: S.lang, vid: vehicleId(), label: S.mode === 'replay' ? 'Phone (replay)' : 'Phone' } }
    );
    S.sock.connect();
  } else {
    setNet('offline');
  }

  if (S.mode === 'replay') {
    const segKey = $('rpDir').value;
    const km = Number($('rpKm').value) || 124.5;
    S.vv = new VirtualVehicle({
      corridor: S.corridor,
      segKey,
      startChainage: S.corridor.chainageAtKm(segKey, km),
      speedKmh: Number($('rpSpeed').value) || 80,
      compliant: $('rpComply').checked,
      visibilityM: 60,
    });
    let last = performance.now();
    S.timer = setInterval(() => {
      const now = performance.now();
      onFix(S.vv.tick((now - last) / 1000));
      last = now;
    }, 500);
  } else {
    if (!('geolocation' in navigator)) return toast('This browser has no GPS access');
    S.watchId = navigator.geolocation.watchPosition(gpsFix, (e) => toast(`GPS: ${e.message}`), {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 15000,
    });
    window.addEventListener('devicemotion', onMotion);
    prefs.set('startedOnce', '1');
  }

  clearInterval(S.heartbeat);
  S.heartbeat = setInterval(() => {
    if (Date.now() - S.lastSent > 1800) sendPos();
  }, 1000);
  S.running = true;
  $('setup').classList.add('hidden');
  $('live').classList.remove('hidden');
  render();
  if (auto) toast(S.lang === 'hi' ? 'कोहरा कवच अपने-आप चालू हो गया' : 'Kohra Kavach started by itself');
  setTimeout(() => S.running && S.voice.ready && S.voice.say('active'), 600);
}

async function unlockFromTap() {
  if (!S.voice) return;
  await S.voice.unlock();
  await requestWakeLock();
  $('tapVoice').classList.toggle('hidden', S.voice.ready);
}

// After the first start in Live GPS mode, opening the app is enough.
async function maybeAutoStart() {
  if (S.mode !== 'gps' || prefs.get('autoStart', '1') !== '1' || prefs.get('startedOnce') !== '1') return;
  if (!window.isSecureContext || !navigator.permissions) return;
  try {
    const perm = await navigator.permissions.query({ name: 'geolocation' });
    if (perm.state === 'granted') start({ auto: true });
  } catch {
    /* Permissions API not available: the Start button still works */
  }
}

function stop() {
  S.running = false;
  if (S.watchId !== null) navigator.geolocation.clearWatch(S.watchId);
  S.watchId = null;
  clearInterval(S.timer);
  S.timer = null;
  clearInterval(S.heartbeat);
  S.heartbeat = null;
  window.removeEventListener('devicemotion', onMotion);
  if (S.sock) S.sock.close();
  S.sock = null;
  S.vv = null;
  if (S.voice) S.voice.stop();
  if (S.wakeLock) S.wakeLock.release().catch(() => {});
  S.wakeLock = null;
  $('live').classList.add('hidden');
  $('setup').classList.remove('hidden');
  renderSetup();
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) S.wakeLock = await navigator.wakeLock.request('screen');
  } catch {
    /* not supported: keep the screen on manually */
  }
}
document.addEventListener('visibilitychange', () => {
  if (S.running && document.visibilityState === 'visible') requestWakeLock();
});

function gpsFix(pos) {
  const c = pos.coords;
  onFix({
    t: pos.timestamp || Date.now(),
    lat: c.latitude,
    lon: c.longitude,
    speed: Number.isFinite(c.speed) ? c.speed : null,
    heading: Number.isFinite(c.heading) ? c.heading : null,
    accuracy: c.accuracy,
  });
}

function onMotion(e) {
  const a = e.acceleration;
  if (!a || a.x === null || !S.detector) return;
  S.detector.pushMotion(Date.now(), Math.hypot(a.x || 0, a.y || 0, a.z || 0));
}

function onFix(fix) {
  S.fix = fix;
  const prev = S.mm && S.mm.onRoad ? S.mm.segKey : null;
  S.mm = S.corridor.match(fix.lat, fix.lon, fix.heading, fix.speed, prev);
  if (Date.now() - S.lastSent >= 900) sendPos();
  for (const ev of S.detector.push(fix)) {
    if (S.sock) S.sock.send({ action: 'report', ...ev, segKey: S.mm.onRoad ? S.mm.segKey : undefined }, { keep: true });
    if (ev.type !== 'CLEAR') {
      toast(S.lang === 'hi' ? 'अचानक रुकना पता चला: पीछे की गाड़ियों को चेतावनी भेजी जा रही है' : 'Sudden stop detected: warning the vehicles behind you');
    }
  }
  render();
}

// Send the latest position. Also called every 2 s as a heartbeat: a phone standing still
// (say, stuck in the queue) may get no new GPS fixes, but must stay "seen" by the server.
function sendPos() {
  if (!S.sock || !S.fix) return;
  const f = S.fix;
  const ok = S.sock.send({
    action: 'pos',
    lat: f.lat,
    lon: f.lon,
    speed: f.speed,
    heading: f.heading,
    accuracy: f.accuracy,
    t: Date.now(),
    segKey: S.mm && S.mm.onRoad ? S.mm.segKey : undefined,
  });
  if (ok) S.lastSent = Date.now();
}

function simulateStop() {
  if (S.vv) {
    S.vv.hardStopNow();
    toast(S.lang === 'hi' ? 'आपातकालीन ब्रेक (सिमुलेशन)' : 'Emergency braking (simulated)');
    return;
  }
  if (!S.mm || !S.mm.onRoad || !S.fix) return toast('Not on the expressway: use Demo replay to test');
  S.sock && S.sock.send({ action: 'report', type: 'HARD_STOP', lat: S.fix.lat, lon: S.fix.lon, heading: S.fix.heading, vBefore: S.fix.speed, segKey: S.mm.segKey }, { keep: true });
  toast('Test hard-stop report sent');
}

// ------------------------------------------------------------------ server messages
function setNet(status) {
  S.net = status;
  $('netDot').className = `dot ${status === 'online' ? 'on' : status === 'offline' ? 'off' : ''}`;
  $('netText').textContent = status === 'online' ? t().online : status === 'offline' ? t().offline : t().connecting;
}

function onMessage(msg) {
  S.lastMsg = msg.type;
  if (msg.type === 'hello' && msg.fog) {
    S.fog = { visibility: msg.fog.override ? msg.fog.override.visibility : msg.fog.minVisibility, source: msg.fog.override ? 'override' : 'forecast' };
  }
  if ((msg.type === 'hazards' || msg.type === 'fog') && msg.fog) S.fog = msg.fog;
  if (msg.type === 'hazards') {
    S.hazards = msg.hazards || [];
    S.hazardsSeg = msg.segKey;
    const myC = S.mm && S.mm.onRoad ? S.mm.chainage : -Infinity;
    for (const h of S.hazards) {
      if (!S.seen.has(h.id)) {
        S.seen.add(h.id);
        if (h.reportedAt && h.tail > myC && S.sock) S.latency = Math.max(0, S.sock.serverNow() - h.reportedAt);
      }
    }
    if (S.vv) {
      S.vv.setHazards(S.hazards.map((h) => ({ ...h, segKey: msg.segKey })));
      if (!S.hazards.length && S.vv.queued) S.vv.release();
    }
    render();
  }
  if (msg.type === 'report-ack') {
    if (msg.ok) toast(S.lang === 'hi' ? `चेतावनी ${msg.warned} गाड़ियों तक पहुँची` : `Warning delivered to ${msg.warned} vehicle(s) behind`);
    else if (msg.reason && msg.reason !== 'clear noted') toast(`Not broadcast: ${msg.reason}`);
  }
}

// ------------------------------------------------------------------ the big screen
function announce(h, d) {
  let bands = S.announced.get(h.id);
  if (!bands) {
    bands = new Set(ANNOUNCE_BANDS_M.filter((b) => b >= d));
    S.announced.set(h.id, bands);
    S.voice.distance(d);
    S.wasWarned = true;
    if (navigator.vibrate) navigator.vibrate([300, 120, 300]);
    return;
  }
  for (const b of ANNOUNCE_BANDS_M) {
    if (d <= b && !bands.has(b)) {
      for (const b2 of ANNOUNCE_BANDS_M) if (b2 >= d) bands.add(b2);
      S.voice.distance(d);
      if (navigator.vibrate) navigator.vibrate(300);
      return;
    }
  }
}

function render() {
  if (!S.running) return;
  const L = t();
  const mm = S.mm;
  const fix = S.fix;
  const kmh = Math.round(((fix && fix.speed) || 0) * 3.6);
  $('sSpeed').textContent = kmh;
  $('sKm').textContent = mm && mm.onRoad ? mm.km.toFixed(1) : '—';
  $('sDir').textContent = mm && mm.onRoad ? `km · ${S.corridor.labelOf(mm.segKey, S.lang)}` : 'km';
  const vis = S.fog ? S.fog.visibility : null;
  $('sFog').textContent = vis === null ? '—' : vis >= 10000 ? (S.lang === 'hi' ? 'साफ़' : 'clear') : `${vis} m`;
  $('sFogLbl').textContent = L.fog;

  let mode = 'clear';
  let d = null;
  let nearest = null;
  if (!mm || !mm.onRoad) mode = 'off';
  else if (S.hazardsSeg === mm.segKey) {
    let inQueue = false;
    for (const h of S.hazards) {
      if (mm.chainage >= h.tail - 15 && mm.chainage <= h.head + 50) inQueue = true;
      else if (h.tail > mm.chainage) {
        const dd = h.tail - mm.chainage;
        if (d === null || dd < d) {
          d = dd;
          nearest = h;
        }
      }
    }
    if (d !== null && d <= 2600) mode = 'warn';
    else if (inQueue) mode = 'queue';
  }

  const panel = $('panel');
  if (mode === 'warn') {
    announce(nearest, d);
    const slow = kmh <= SAFE_FOG_SPEED_KMH + 5;
    panel.className = `panel warn${slow ? ' slow' : ''}`;
    $('pLabel').textContent = L.stoppedAhead;
    if (d >= 1000) {
      $('pNum').textContent = (d / 1000).toFixed(1);
      $('pUnit').textContent = S.lang === 'hi' ? 'किलोमीटर आगे' : 'km ahead';
    } else {
      $('pNum').textContent = Math.max(10, Math.round(d / 10) * 10);
      $('pUnit').textContent = S.lang === 'hi' ? 'मीटर आगे' : 'metres ahead';
    }
    $('pSub').textContent = slow ? L.approachSlowly : `${L.slowDown} · 30 km/h`;
    $('pLat').textContent = S.latency !== null ? `${L.alertIn} ${S.latency < 1000 ? `${Math.round(S.latency)} ms` : `${(S.latency / 1000).toFixed(1)} s`}` : '';
  } else if (mode === 'queue') {
    panel.className = 'panel queue';
    $('pLabel').textContent = S.lang === 'hi' ? 'आप रुकी हुई कतार में हैं' : 'You are in the stopped queue';
    $('pNum').textContent = '⚠';
    $('pUnit').textContent = '';
    $('pSub').textContent = S.lang === 'hi' ? 'हैज़र्ड लाइट चालू रखें। सुरक्षित हो तो गाड़ी से निकलकर सड़क से दूर हो जाएँ।' : 'Hazard lights on. If it is safe, get out and move away from the road.';
    $('pLat').textContent = '';
  } else if (mode === 'off') {
    panel.className = 'panel off';
    $('pLabel').textContent = L.offCorridor;
    $('pNum').textContent = '—';
    $('pUnit').textContent = '';
    $('pSub').textContent = S.lang === 'hi' ? 'डेमो कॉरिडोर: यमुना एक्सप्रेसवे' : 'Demo corridor: Yamuna Expressway';
    $('pLat').textContent = '';
  } else {
    if (S.wasWarned) {
      S.voice.say('clear');
      S.wasWarned = false;
    }
    panel.className = 'panel clear';
    $('pLabel').textContent = L.allClear;
    $('pNum').textContent = '✓';
    $('pUnit').textContent = '';
    $('pSub').textContent = L.watching;
    $('pLat').textContent = '';
  }

  $('dbg').textContent = JSON.stringify(
    {
      backend: cfg.wsUrl || '(none)',
      net: S.net,
      rttMs: S.sock ? S.sock.rtt : null,
      mode: S.mode,
      carriageway: mm && mm.segKey,
      chainage: mm && Math.round(mm.chainage),
      lateralM: mm && mm.lateral && Number(mm.lateral.toFixed(1)),
      gpsAccuracyM: fix && fix.accuracy,
      hazards: S.hazards.map((h) => ({ id: h.id, type: h.type, km: h.km, ahead: mm ? Math.round(h.tail - mm.chainage) : null })),
      fog: S.fog,
      lastMessage: S.lastMsg,
    },
    null,
    1
  );
}

let toastTimer;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
}

// ------------------------------------------------------------------ boot
wireSetup();
renderSetup();
setNet('offline');
loadCorridor()
  .then((c) => {
    S.corridor = c;
    maybeAutoStart();
  })
  .catch((e) => toast(`Could not load map data: ${e.message}`));
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
