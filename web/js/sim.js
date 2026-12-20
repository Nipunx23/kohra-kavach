// Side-by-side pile-up animation plus the many-runs chart.
import { makeScenario, FogSim, runBatch } from '../shared/sim-core.js';

const $ = (id) => document.getElementById(id);
const P = { visibilityM: 30, adoption: 0.3, meanSpeedKmh: 72 };
const ADOPTIONS = [0, 0.1, 0.2, 0.3, 0.5];
let seed = 1;
let simA;
let simB;
let playing = false;
let speedFactor = 1;
let lastTs = null;
let pre = null; // precomputed results (web/data/montecarlo.json)
let batch = null;

const params = () => ({ visibilityM: P.visibilityM, meanSpeedKmh: P.meanSpeedKmh });
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

// Pick a traffic pattern whose outcome is close to the average one, so the animation is
// typical rather than cherry-picked.
function pickSeed() {
  const rows = [];
  for (let s = 1; s <= 40; s++) {
    const sc = makeScenario(params(), s);
    rows.push({ s, a: new FogSim(sc, 0).run().crashed, b: new FogSim(sc, P.adoption).run().crashed });
  }
  const ma = mean(rows.map((r) => r.a));
  const mb = mean(rows.map((r) => r.b));
  const cost = (r) => 2 * Math.abs(r.a - r.b - (ma - mb)) + Math.abs(r.a - ma);
  rows.sort((x, y) => cost(x) - cost(y));
  return rows[0].s;
}

function reset(newSeed = null) {
  seed = newSeed ?? seed;
  const sc = makeScenario(params(), seed);
  simA = new FogSim(sc, 0);
  simB = new FogSim(sc, P.adoption);
  lastTs = null;
  draw();
}

function setPlaying(on) {
  playing = on;
  $('play').textContent = on ? '❚❚ Pause' : simA && simA.done && simB.done ? '↺ Replay' : '▶ Play';
  if (on) requestAnimationFrame(frame);
}

function frame(ts) {
  if (!playing) return;
  if (lastTs === null) lastTs = ts;
  const dt = Math.min(0.1, (ts - lastTs) / 1000) * speedFactor;
  lastTs = ts;
  const steps = Math.max(1, Math.round(dt / simA.p.dt));
  for (let i = 0; i < steps; i++) {
    if (!simA.done) simA.step();
    if (!simB.done) simB.step();
  }
  draw();
  if (simA.done && simB.done) setPlaying(false);
  else requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ drawing
function fitCanvas(c) {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth;
  const h = Number((c.dataset.h ||= c.getAttribute('height')));
  if (c.width !== Math.round(w * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    c.style.height = `${h}px`;
  }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

const COLORS = { hazard: '#7f1d1d', crashed: '#ef4444', user: '#14b8a6', other: '#cbd5e1' };

function vehColor(v) {
  if (v.hazard) return COLORS.hazard;
  if (v.crashed) return COLORS.crashed;
  if (v.equipped) return COLORS.user;
  return COLORS.other;
}

function drawLane(canvas, sim, showSystem) {
  const { ctx, w, h } = fitCanvas(canvas);
  const p = sim.p;
  const H = p.hazardX;
  ctx.clearRect(0, 0, w, h);

  // overview strip: 2.4 km behind the hazard
  const oy = 16;
  const ox0 = H - 2400;
  const ox = (x) => 12 + ((x - ox0) / 2430) * (w - 24);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(ox(ox0), oy - 3, ox(H + 30) - ox(ox0), 6);
  if (showSystem && sim.t >= p.latencyS) {
    const tail = sim.queueTailX();
    ctx.fillStyle = 'rgba(245, 158, 11, 0.35)';
    ctx.fillRect(ox(Math.max(ox0, tail - p.alertRangeM)), oy - 6, ox(tail) - ox(Math.max(ox0, tail - p.alertRangeM)), 12);
    ctx.fillStyle = '#fbbf24';
    ctx.font = '11px system-ui';
    ctx.fillText('2 km warning zone', ox(Math.max(ox0, tail - p.alertRangeM)) + 4, oy + 20);
  }
  for (const v of sim.vs) {
    if (v.x < ox0) continue;
    ctx.fillStyle = vehColor(v);
    ctx.fillRect(ox(v.x - v.len), oy - 2.5, Math.max(2, ox(v.x) - ox(v.x - v.len)), 5);
  }
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px system-ui';
  ctx.fillText('2.4 km', 12, oy + 20);
  ctx.textAlign = 'right';
  ctx.fillText('stopped bus', w - 12, oy + 20);
  ctx.textAlign = 'left';

  // detail strip: last 260 m
  const dy = 58;
  const dh = h - dy - 14;
  const d0 = H - 250;
  const d1 = H + 14;
  const dx = (x) => ((x - d0) / (d1 - d0)) * w;
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, dy, w, dh);
  ctx.strokeStyle = '#374151';
  ctx.setLineDash([14, 12]);
  ctx.beginPath();
  ctx.moveTo(0, dy + dh / 2);
  ctx.lineTo(w, dy + dh / 2);
  ctx.stroke();
  ctx.setLineDash([]);

  const laneY = dy + dh / 2 + 8;
  const vh = 26;
  // headlight beams show how far each driver can see
  for (const v of sim.vs) {
    if (v.hazard || v.crashed || v.v < 0.5 || v.x < d0 - p.visibilityM) continue;
    const x0 = dx(v.x);
    const x1 = dx(v.x + p.visibilityM);
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, 'rgba(253, 224, 71, 0.28)');
    g.addColorStop(1, 'rgba(253, 224, 71, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x0, laneY - 4);
    ctx.lineTo(x1, laneY - vh / 2 - 8);
    ctx.lineTo(x1, laneY + vh / 2 + 8);
    ctx.lineTo(x0, laneY + 4);
    ctx.closePath();
    ctx.fill();
  }
  for (const v of sim.vs) {
    if (v.x < d0 || v.x - v.len > d1) continue;
    const x = dx(v.x - v.len);
    const len = dx(v.x) - x;
    const bh = v.type === 'bus' || v.hazard ? vh : vh - 8;
    ctx.fillStyle = vehColor(v);
    ctx.fillRect(x, laneY - bh / 2, len, bh);
    if (v.equipped && v.alertedAt !== null && !v.crashed) {
      ctx.fillStyle = '#fde047';
      ctx.fillRect(x, laneY - bh / 2 - 4, len, 3);
    }
    if (v.crashed && !v.hazard) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + 3, laneY - 6);
      ctx.lineTo(x + len - 3, laneY + 6);
      ctx.moveTo(x + len - 3, laneY - 6);
      ctx.lineTo(x + 3, laneY + 6);
      ctx.stroke();
    }
  }
  // fog veil
  const fog = ctx.createLinearGradient(0, 0, w, 0);
  const a = p.visibilityM <= 30 ? 0.42 : p.visibilityM <= 50 ? 0.32 : 0.18;
  fog.addColorStop(0, `rgba(203, 213, 225, ${a})`);
  fog.addColorStop(1, `rgba(203, 213, 225, ${a * 0.6})`);
  ctx.fillStyle = fog;
  ctx.fillRect(0, dy, w, dh);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '12px system-ui';
  ctx.fillText(`Last 250 m · drivers can see ${p.visibilityM} m`, 8, dy + 14);
  ctx.textAlign = 'right';
  ctx.fillText('Stopped bus ▸', w - 8, dy + 14);
  ctx.textAlign = 'left';
}

function updateCounts(prefix, sim) {
  const r = sim.result();
  $(`${prefix}Crash`).textContent = r.crashed;
  $(`${prefix}Hard`).textContent = r.hardImpacts;
  $(`${prefix}Max`).textContent = r.maxImpactKmh;
}

function draw() {
  drawLane($('cA'), simA, false);
  drawLane($('cB'), simB, true);
  updateCounts('a', simA);
  updateCounts('b', simB);
  $('clock').textContent = `t = ${simA.t.toFixed(1)} s · traffic pattern #${seed} (chosen to be close to the average outcome)`;
}

// ------------------------------------------------------------------ chart
function chartRows() {
  if (batch && batch.key === key()) return batch.rows;
  if (pre && P.meanSpeedKmh === pre.params.meanSpeedKmh && pre.results[P.visibilityM]) return pre.results[P.visibilityM];
  return null;
}
const key = () => `${P.visibilityM}|${P.meanSpeedKmh}`;

function drawChart() {
  const c = $('chart');
  const { ctx, w, h } = fitCanvas(c);
  ctx.clearRect(0, 0, w, h);
  const rows = chartRows();
  $('chartTitle').textContent = `Average pile-up, ${P.visibilityM} m visibility (out of 40 vehicles)`;
  if (!rows) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '14px system-ui';
    ctx.fillText('Press “Re-run” to compute results for these settings.', 16, 40);
    $('chartNote').textContent = '';
    return;
  }
  const pad = { l: 44, r: 16, t: 16, b: 40 };
  const maxY = Math.max(4, ...rows.map((r) => r.crashed.p75)) * 1.15;
  const y = (v) => h - pad.b - (v / maxY) * (h - pad.t - pad.b);
  ctx.strokeStyle = '#243142';
  ctx.fillStyle = '#93a4b8';
  ctx.font = '12px system-ui';
  for (let g = 0; g <= maxY; g += Math.max(1, Math.ceil(maxY / 5))) {
    ctx.beginPath();
    ctx.moveTo(pad.l, y(g));
    ctx.lineTo(w - pad.r, y(g));
    ctx.stroke();
    ctx.fillText(String(g), 12, y(g) + 4);
  }
  const bw = (w - pad.l - pad.r) / rows.length;
  rows.forEach((r, i) => {
    const x = pad.l + i * bw + bw * 0.2;
    const bwi = bw * 0.6;
    ctx.fillStyle = r.adoption === 0 ? '#ef4444' : '#14b8a6';
    ctx.fillRect(x, y(r.crashed.mean), bwi, y(0) - y(r.crashed.mean));
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(x + bwi / 2, y(r.crashed.p25));
    ctx.lineTo(x + bwi / 2, y(r.crashed.p75));
    ctx.stroke();
    ctx.fillStyle = '#e8eef5';
    ctx.font = 'bold 13px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(r.crashed.mean.toFixed(1), x + bwi / 2, y(r.crashed.mean) - 6);
    ctx.font = '12px system-ui';
    ctx.fillStyle = '#93a4b8';
    ctx.fillText(r.adoption === 0 ? 'no app' : `${Math.round(r.adoption * 100)}% phones`, x + bwi / 2, h - pad.b + 18);
    ctx.textAlign = 'left';
  });
  const base = rows.find((r) => r.adoption === 0);
  const mine = rows.find((r) => Math.abs(r.adoption - P.adoption) < 1e-6);
  const n = batch && batch.key === key() ? batch.trials : pre ? pre.trials : '';
  if (base && mine && mine.adoption > 0) {
    const cut = Math.round((1 - mine.crashed.mean / base.crashed.mean) * 100);
    const nonUserCut = base.nonUserCrashRate ? Math.round((1 - mine.nonUserCrashRate / base.nonUserCrashRate) * 100) : 0;
    $('chartNote').textContent = `${n} traffic patterns. With ${Math.round(mine.adoption * 100)}% of phones running the app, the average pile-up is ${cut}% smaller. Drivers without the app crash ${nonUserCut}% less often too, because warned drivers ahead of them slow the whole stream. Whiskers show the middle 50% of runs.`;
  } else {
    $('chartNote').textContent = `${n} traffic patterns. Whiskers show the middle 50% of runs.`;
  }
}

async function rerunBatch() {
  const btn = $('runBatch');
  btn.disabled = true;
  const trials = 200;
  const rowsAcc = [];
  const chunk = 20;
  for (let s = 0; s < trials; s += chunk) {
    btn.textContent = `Running… ${Math.round((s / trials) * 100)}%`;
    await new Promise((r) => setTimeout(r, 0));
    rowsAcc.push(runBatch({ params: params(), adoptions: ADOPTIONS, trials: chunk, seed0: 1000 + s }));
  }
  // merge chunk statistics by re-weighting means (percentiles approximated by chunk medians)
  const rows = ADOPTIONS.map((a, i) => {
    const parts = rowsAcc.map((r) => r[i]);
    const m = (f) => Number(mean(parts.map(f)).toFixed(2));
    return {
      adoption: a,
      crashed: { mean: m((p) => p.crashed.mean), p25: m((p) => p.crashed.p25), median: m((p) => p.crashed.median), p75: m((p) => p.crashed.p75) },
      hardImpacts: { mean: m((p) => p.hardImpacts.mean) },
      nonUserCrashRate: m((p) => p.nonUserCrashRate),
    };
  });
  batch = { key: key(), rows, trials };
  btn.textContent = 'Re-run 200 traffic patterns with these settings';
  btn.disabled = false;
  drawChart();
}

// ------------------------------------------------------------------ controls
function syncControls() {
  for (const b of $('visSeg').children) b.classList.toggle('on', Number(b.dataset.v) === P.visibilityM);
  $('adopt').value = Math.round(P.adoption * 100);
  $('adoptOut').textContent = `${Math.round(P.adoption * 100)}%`;
  $('speed').value = P.meanSpeedKmh;
  $('speedOut').textContent = `${P.meanSpeedKmh} km/h`;
  $('withPill').textContent = `${Math.round(P.adoption * 100)}% of phones`;
}

let pending;
function changed() {
  syncControls();
  setPlaying(false);
  clearTimeout(pending);
  pending = setTimeout(() => {
    reset(pickSeed());
    drawChart();
  }, 120);
}

$('visSeg').addEventListener('click', (e) => {
  if (!e.target.dataset.v) return;
  P.visibilityM = Number(e.target.dataset.v);
  changed();
});
$('adopt').addEventListener('input', (e) => {
  P.adoption = Number(e.target.value) / 100;
  changed();
});
$('speed').addEventListener('input', (e) => {
  P.meanSpeedKmh = Number(e.target.value);
  changed();
});
$('play').addEventListener('click', () => {
  if (simA.done && simB.done) reset();
  setPlaying(!playing);
});
$('newTraffic').addEventListener('click', () => {
  setPlaying(false);
  reset(1 + Math.floor(Math.random() * 5000));
});
$('fast').addEventListener('click', () => {
  speedFactor = speedFactor === 1 ? 3 : speedFactor === 3 ? 6 : 1;
  $('fast').textContent = `Speed ×${speedFactor}`;
});
$('runBatch').addEventListener('click', rerunBatch);
window.addEventListener('resize', () => {
  draw();
  drawChart();
});

const qs = new URLSearchParams(location.search);
if (qs.has('v')) P.visibilityM = Number(qs.get('v'));
if (qs.has('a')) P.adoption = Number(qs.get('a')) / 100;
syncControls();
reset(pickSeed());
fetch('data/montecarlo.json')
  .then((r) => (r.ok ? r.json() : null))
  .then((j) => {
    pre = j;
    drawChart();
  })
  .catch(() => drawChart());
drawChart();
