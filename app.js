/* 2BaD Cue Club — app: rendering, input, sound, match control, offline and online flows. */
{
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
             set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const POOL_COL = { 1: [242, 194, 0], 2: [31, 79, 209], 3: [214, 42, 30], 4: [91, 42, 134], 5: [240, 122, 24], 6: [17, 130, 59], 7: [122, 31, 31], 8: [17, 17, 17] };
const SNK_COL = { red: [200, 23, 29], yellow: [244, 210, 31], green: [15, 138, 58], brown: [123, 74, 33], blue: [29, 85, 214], pink: [245, 154, 192], black: [21, 21, 21], cue: [247, 244, 234] };
const MODE_NAMES = { '1v1': '1 v 1', ko: 'Knockout', lms_cpu: 'Last Man Standing (v CPU)', lms_h2h: 'Last Man Standing (head to head)' };
const PREF = Object.assign({ guide: 'full', sound: true }, LS.get('cuePrefs', {}));

/* ================= rendering ================= */
const cv = $('c'), ctx = cv.getContext('2d');
let VIEW = null;
function resize() {
  const w = cv.clientWidth, h = cv.clientHeight, d = window.devicePixelRatio || 1;
  cv.width = Math.max(1, w * d); cv.height = Math.max(1, h * d);
  if (!MC.F) return;
  const T = Game.table(MC.F.type), rail = T.type === 'pool' ? 0.12 : 0.13, TW = T.L + 2 * rail, TH = T.W + 2 * rail;
  const portrait = h > w, s = portrait ? Math.min(w / TH, h / TW) : Math.min(w / TW, h / TH);
  let m = new DOMMatrix().scale(d, d).translate(w / 2, h / 2);
  if (portrait) m = m.rotate(-90);
  m = m.scale(s, s).translate(-T.L / 2, -T.W / 2);
  VIEW = { m, inv: m.inverse(), s: s * d, portrait, rail,
    light: portrait ? norm([0.6, -0.45, 0.66]) : norm([-0.45, -0.6, 0.66]) };
  ballCache.clear();
}
function norm(v) { const l = Math.hypot(...v); return v.map(x => x / l); }

const bcv = document.createElement('canvas'), bctx = bcv.getContext('2d');
const ballCache = new Map();
function ballColour(b) {
  if (b.kind === 'cue') return SNK_COL.cue;
  if (b.kind === 'red') return SNK_COL.red;
  if (b.kind === 'colour') return SNK_COL[b.key];
  return POOL_COL[b.num > 8 ? b.num - 8 : b.num];
}
function shadeBall(b, rp) {
  const size = 2 * rp + 2, img = bctx.createImageData(size, size), D = img.data, L = VIEW.light;
  const H = norm([L[0], L[1], L[2] + 1]), col = ballColour(b), rot = b.rot, numbered = b.kind === 'obj';
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    const dx = (px + 0.5 - size / 2) / rp, dy = (py + 0.5 - size / 2) / rp, d2 = dx * dx + dy * dy;
    if (d2 > 1.04) continue;
    const nz = Math.sqrt(Math.max(0, 1 - d2)), i = (py * size + px) * 4;
    let c = col;
    if (numbered && rot) {
      const qj = rot[0][1] * dx + rot[1][1] * dy + rot[2][1] * nz, qk = rot[0][2] * dx + rot[1][2] * dy + rot[2][2] * nz;
      if (Math.abs(qj) > 0.8) c = [250, 248, 240];
      else if (b.num > 8 && Math.abs(qk) > 0.5) c = [247, 244, 234];
    }
    const lam = Math.max(0, dx * L[0] + dy * L[1] + nz * L[2]), sp = Math.pow(Math.max(0, dx * H[0] + dy * H[1] + nz * H[2]), 60);
    const k = 0.3 + 0.75 * lam;
    D[i] = Math.min(255, c[0] * k + 255 * sp * 0.9); D[i + 1] = Math.min(255, c[1] * k + 255 * sp * 0.9); D[i + 2] = Math.min(255, c[2] * k + 255 * sp * 0.9);
    D[i + 3] = 255 * Math.max(0, Math.min(1, (1 - Math.sqrt(d2)) * rp + 0.5));
  }
  return img;
}
function drawBall(b, R) {
  const rp = Math.max(4, Math.round(R * VIEW.s)), size = 2 * rp + 2, numbered = b.kind === 'obj';
  ctx.fillStyle = '#0006'; ctx.beginPath(); ctx.arc(b.x + R * 0.12, b.y + R * 0.18, R * 1.02, 0, 7); ctx.fill();
  let img;
  if (numbered) { if (!b.rot) b.rot = randRot(b.id); img = shadeBall(b, rp); }
  else { const key = (b.key || b.kind) + rp; img = ballCache.get(key); if (!img) { img = shadeBall(b, rp); ballCache.set(key, img); } }
  if (bcv.width !== size) { bcv.width = size; bcv.height = size; }
  bctx.putImageData(img, 0, 0);
  const wpx = R * size / rp;
  ctx.drawImage(bcv, b.x - wpx / 2, b.y - wpx / 2, wpx, wpx);
  if (numbered) for (const sg of [1, -1]) {
    const wx = b.rot[0][1] * sg, wy = b.rot[1][1] * sg, wz = b.rot[2][1] * sg;
    if (wz < 0.5) continue;
    ctx.save(); ctx.translate(b.x + wx * R, b.y + wy * R);
    if (VIEW.portrait) ctx.rotate(Math.PI / 2);
    const k = R / 10.5 * Math.sqrt(wz); ctx.scale(k, k);
    ctx.fillStyle = '#111'; ctx.font = 'bold 11px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(b.num, 0, 0.5); ctx.restore();
  }
}
function randRot(id) {
  const r = Game.rngFrom('rot' + id), a = r() * 6.283, bb = r() * 6.283, c = (r() - 0.5) * 2.2;
  const Rz = t => [[Math.cos(t), -Math.sin(t), 0], [Math.sin(t), Math.cos(t), 0], [0, 0, 1]], Rx = t => [[1, 0, 0], [0, Math.cos(t), -Math.sin(t)], [0, Math.sin(t), Math.cos(t)]];
  const mul = (A, B) => A.map((row, i) => B[0].map((_, j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
  return mul(Rz(a), mul(Rx(c + 1.2), Rz(bb)));
}

function draw() {
  const F = MC.F;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  if (!F || !VIEW) return;
  const T = Game.table(F.type), G = Game.geom(F.type), R = T.R, L = T.L, W = T.W, rail = VIEW.rail, snk = F.type === 'snooker', px = 1 / VIEW.s;
  ctx.setTransform(VIEW.m);
  // rails
  const wood = ctx.createLinearGradient(0, -rail, 0, W + rail); wood.addColorStop(0, '#5a321a'); wood.addColorStop(0.5, '#7a4824'); wood.addColorStop(1, '#4d2a15');
  ctx.fillStyle = wood; rr(-rail, -rail, L + 2 * rail, W + 2 * rail, rail * 0.45); ctx.fill();
  ctx.strokeStyle = '#2a170b'; ctx.lineWidth = 2 * px; ctx.stroke();
  const cw = 0.045;
  // cloth (incl. cushion bed)
  const cl = snk ? ['#22803d', '#155a2a'] : ['#1e66b0', '#123f73'];
  const gr = ctx.createRadialGradient(L / 2, W / 2, 0.1, L / 2, W / 2, L * 0.62); gr.addColorStop(0, cl[0]); gr.addColorStop(1, cl[1]);
  ctx.fillStyle = gr; ctx.fillRect(-cw, -cw, L + 2 * cw, W + 2 * cw);
  // diamonds / sights
  ctx.fillStyle = '#efe3c2';
  for (let i = 1; i < 8; i++) { if (i === 4) continue; dot(i * L / 8, -cw - (rail - cw) / 2, 0.006); dot(i * L / 8, W + cw + (rail - cw) / 2, 0.006); }
  for (let i = 1; i < 4; i++) { dot(-cw - (rail - cw) / 2, i * W / 4, 0.006); dot(L + cw + (rail - cw) / 2, i * W / 4, 0.006); }
  // pockets
  for (const p of T.pockets) {
    ctx.fillStyle = '#060606'; ctx.beginPath(); p.poly.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
    ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = 0.006; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.stroke();
  }
  // cushions: darker band behind each nose line
  ctx.fillStyle = snk ? '#0f4f22' : '#0f3a68';
  for (const s of T.seg) {
    if (s.kind !== 'c') continue;
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1, l = Math.hypot(dx, dy), nx = -dy / l, ny = dx / l;
    const o = (s.x1 + nx * 0.01 > 0 && s.x1 + nx * 0.01 < L && s.y1 + ny * 0.01 > 0 && s.y1 + ny * 0.01 < W) ? -1 : 1;
    ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.lineTo(s.x2 + nx * o * cw, s.y2 + ny * o * cw); ctx.lineTo(s.x1 + nx * o * cw, s.y1 + ny * o * cw); ctx.fill();
  }
  ctx.strokeStyle = '#ffffff1f'; ctx.lineWidth = 1.2 * px;
  for (const s of T.seg) { ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke(); }
  // markings
  ctx.strokeStyle = '#ffffff60'; ctx.lineWidth = 1.2 * px; ctx.fillStyle = '#ffffff70';
  if (snk) {
    ctx.beginPath(); ctx.moveTo(G.bx, 0); ctx.lineTo(G.bx, W); ctx.stroke();
    ctx.beginPath(); ctx.arc(G.bx, W / 2, G.Dr, Math.PI / 2, Math.PI * 1.5); ctx.stroke();
    for (const k of Game.SEQ) dot(G.spots[k][0], G.spots[k][1], 0.004);
  } else { ctx.beginPath(); ctx.moveTo(G.head, 0); ctx.lineTo(G.head, W); ctx.stroke(); dot(G.foot, W / 2, 0.005); dot(G.head, W / 2, 0.005); }
  const c = Game.cueOf(F), aiming = MC.canAim();
  if (aiming && F.ballInHand) {
    ctx.fillStyle = '#f2c2001c';
    if (F.handZone === 'D') { ctx.beginPath(); ctx.moveTo(G.bx, W / 2); ctx.arc(G.bx, W / 2, G.Dr, Math.PI / 2, Math.PI * 1.5); ctx.fill(); }
    else if (F.handZone === 'kitchen') ctx.fillRect(0, 0, G.head, W); else ctx.fillRect(0, 0, L, W);
  }
  // aim guide
  if ((aiming || MC.cpuAiming) && !c.pot && !MC.run) {
    const a = MC.aim, dx = Math.cos(a), dy = Math.sin(a), rc = rayCast(F, c.x, c.y, a);
    const guide = MC.cpuAiming ? 'short' : PREF.guide;
    if (guide !== 'off') {
      const len = guide === 'short' ? Math.min(rc.t, 0.35) : rc.t;
      ctx.setLineDash([0.012, 0.012]); ctx.strokeStyle = '#ffffffcc'; ctx.lineWidth = 1.5 * px;
      ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.x + dx * len, c.y + dy * len); ctx.stroke(); ctx.setLineDash([]);
      if (guide === 'full') {
        ctx.beginPath(); ctx.arc(rc.gx, rc.gy, R, 0, 7); ctx.stroke();
        if (rc.hit) {
          const ox = rc.hit.x - rc.gx, oy = rc.hit.y - rc.gy, ol = Math.hypot(ox, oy) || 1, ok = Game.legalTargets(F).includes(rc.hit);
          ctx.strokeStyle = ok ? '#ffe680' : '#ff6b5e'; ctx.lineWidth = 2 * px;
          ctx.beginPath(); ctx.moveTo(rc.hit.x, rc.hit.y); ctx.lineTo(rc.hit.x + ox / ol * 0.25, rc.hit.y + oy / ol * 0.25); ctx.stroke();
          const tx = -oy / ol, ty = ox / ol, sg = (tx * dx + ty * dy) >= 0 ? 1 : -1;
          ctx.strokeStyle = '#ffffff55'; ctx.beginPath(); ctx.moveTo(rc.gx, rc.gy); ctx.lineTo(rc.gx + tx * sg * 0.12, rc.gy + ty * sg * 0.12); ctx.stroke();
        }
      }
    }
    // cue stick
    const pull = R * 1.5 + (+$('power').value / 100) * 0.12, len = snk ? 1.45 : 1.45;
    const sx = c.x - dx * pull, sy = c.y - dy * pull, ex = c.x - dx * (pull + len), ey = c.y - dy * (pull + len);
    const sg2 = ctx.createLinearGradient(sx, sy, ex, ey);
    sg2.addColorStop(0, '#3a78c8'); sg2.addColorStop(0.008, '#efe7d2'); sg2.addColorStop(0.03, '#d8b679'); sg2.addColorStop(0.6, '#a2652f'); sg2.addColorStop(0.62, '#1a1a1a'); sg2.addColorStop(1, '#2b170a');
    ctx.lineCap = 'round'; ctx.strokeStyle = '#0005'; ctx.lineWidth = 0.016; ctx.beginPath(); ctx.moveTo(sx + 0.008, sy + 0.012); ctx.lineTo(ex + 0.008, ey + 0.012); ctx.stroke();
    ctx.strokeStyle = sg2; ctx.lineWidth = 0.013; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke(); ctx.lineCap = 'butt';
  }
  for (const b of F.balls) if (!b.pot) drawBall(b, R);
}
function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function dot(x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); }
function rayCast(F, x, y, a) {
  const T = Game.table(F.type), R = T.R, dx = Math.cos(a), dy = Math.sin(a); let best = 1e9, hit = null;
  for (const b of Game.live(F)) {
    if (b.kind === 'cue') continue;
    const fx = x - b.x, fy = y - b.y, bq = fx * dx + fy * dy, cc = fx * fx + fy * fy - 4 * R * R, disc = bq * bq - cc;
    if (disc >= 0) { const t = -bq - Math.sqrt(disc); if (t > 0 && t < best) { best = t; hit = b; } }
  }
  const tx = dx > 0 ? (T.L - R - x) / dx : dx < 0 ? (R - x) / dx : 1e9, ty = dy > 0 ? (T.W - R - y) / dy : dy < 0 ? (R - y) / dy : 1e9, tc = Math.min(tx, ty);
  if (tc < best) { best = tc; hit = null; }
  return { t: best, gx: x + dx * best, gy: y + dy * best, hit };
}

/* ================= sound ================= */
let AC = null, noiseBuf = null;
function audio() {
  if (!PREF.sound) return null;
  try {
    if (!AC) { AC = new (window.AudioContext || window.webkitAudioContext)(); noiseBuf = AC.createBuffer(1, AC.sampleRate * 0.25, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    if (AC.state === 'suspended') AC.resume();
  } catch (e) { return null; }
  return AC;
}
function hit(kind, vol) {
  const A = audio(); if (!A || vol < 0.02) return;
  const t = A.currentTime, src = A.createBufferSource(), f = A.createBiquadFilter(), g = A.createGain();
  src.buffer = noiseBuf; const dur = kind === 'ball' ? 0.035 : kind === 'cue' ? 0.03 : kind === 'cush' ? 0.09 : 0.22;
  f.type = kind === 'ball' ? 'bandpass' : kind === 'cue' ? 'bandpass' : 'lowpass';
  f.frequency.value = kind === 'ball' ? 3200 : kind === 'cue' ? 1800 : kind === 'cush' ? 420 : 260; f.Q.value = kind === 'ball' ? 1.4 : 0.9;
  g.gain.setValueAtTime(Math.min(1, vol) * (kind === 'pot' ? 1.6 : 1), t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f); f.connect(g); g.connect(A.destination); src.start(t); src.stop(t + dur + 0.02);
  if (kind === 'pot') { const o = A.createOscillator(), og = A.createGain(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(70, t + 0.2); og.gain.setValueAtTime(0.35, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.25); o.connect(og); og.connect(A.destination); o.start(t); o.stop(t + 0.3); }
}
function soundEvents(evs) {
  let n = 0;
  for (const e of evs) {
    if (n > 6) break;
    if (e.t === 'bb') { hit('ball', e.j / 4); n++; }
    else if (e.t === 'cush') { hit('cush', e.j / 6); n++; }
    else if (e.t === 'pot') { hit('pot', 0.6); n++; }
  }
}

/* ================= match controller ================= */
// MC.cfg: {F, names:[2], seats:[{cpu:bool, level, local:bool}], online:{matchId,seq}|null, onOver(w)}
const MC = { F: null, aim: 0, run: null, busy: false, queue: [], tip: { a: 0, b: 0 }, elev: 0, cpuAiming: false, online: null, active: false,
  canAim() { const F = this.F; if (!F || F.over || this.run || this.busy || this.cpuAiming) return false; const s = this.seats[F.cur]; return !!(s && s.local && !s.cpu); } };
function startMatch(cfg) {
  Object.assign(MC, { F: cfg.F, names: cfg.names, seats: cfg.seats, online: cfg.online || null, onOver: cfg.onOver, run: null, busy: false, queue: [], cpuAiming: false, active: true, overShown: false, lastActivity: Date.now() });
  MC.tip = { a: 0, b: 0 }; MC.elev = 0; $('elev').value = 0; updateTip();
  hideScreen(); resize(); defaultAim(); turn();
}
function defaultAim() {
  const F = MC.F, c = Game.cueOf(F), ts = Game.legalTargets(F);
  let t = ts[0]; for (const b of ts) if (Math.hypot(b.x - c.x, b.y - c.y) < Math.hypot(t.x - c.x, t.y - c.y)) t = b;
  MC.aim = t ? Math.atan2(t.y - c.y, t.x - c.x) : 0;
}
function turn() {
  const F = MC.F; updateHUD();
  if (!MC.active) return;
  if (F.over) return matchOver();
  const s = MC.seats[F.cur];
  if (s.cpu && s.runsHere) { setWait(`${MC.names[F.cur]} is thinking…`); setTimeout(cpuMove, 650); return; }
  if (s.local) { setWait(''); defaultAimIfNeeded(); return; }
  setWait(`Waiting for ${MC.names[F.cur]}…`);
}
let lastAimCur = -1;
function defaultAimIfNeeded() { if (lastAimCur !== MC.F.n) { lastAimCur = MC.F.n; defaultAim(); } }
function cpuMove() {
  const F = MC.F; if (!MC.active || F.over || MC.run || MC.busy) return;
  const s = MC.seats[F.cur]; if (!s.cpu) return;
  const plan = Game.cpuPlan(F, s.level, Math.random);
  MC.cpuAiming = true; const a0 = MC.aim, d = angDiff(a0, plan.ang); let i = 0;
  const iv = setInterval(() => { i++; MC.aim = a0 + d * Math.min(1, i / 20); if (i >= 26) { clearInterval(iv); MC.cpuAiming = false; execute(plan); } }, 30);
}
function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }
function powerV() { const T = Game.table(MC.F.type), p = +$('power').value / 100; return T.vmax * Math.pow(p, 1.6); }
function humanShoot() {
  if (!MC.canAim()) return;
  audio();
  const c = Game.cueOf(MC.F);
  execute({ cx: c.x, cy: c.y, ang: MC.aim, V: powerV(), a: MC.tip.a, b: MC.tip.b, elev: MC.elev * Math.PI / 180 });
}
function execute(shot, replay, after) {
  const F = MC.F;
  shot = Object.assign({}, shot, { seed: shot.seed != null ? shot.seed : (Math.random() * 1e9) | 0 });
  for (const k of ['cx', 'cy', 'ang', 'V', 'a', 'b', 'elev']) shot[k] = +(+shot[k] || 0).toFixed(k === 'ang' ? 6 : 5);
  MC.aim = shot.ang; MC.busy = true; setWait('');
  MC.run = Game.beginShot(F, shot); MC.run.shot = shot; MC.run.replay = !!replay; MC.run.after = after;
  if (MC.run.rec.miscue) toast('Miscue!');
  hit('cue', Math.min(1, shot.V / 6)); lastFrame = performance.now(); updateHUD();
}
function shotDone() {
  const run = MC.run, F = MC.F; MC.run = null;
  if (run.replay) { run.after && run.after(); return; }
  Game.resolve(F, run.rec, MC.names);
  if (F.msg) toast(F.msg);
  if (!MC.online) { MC.busy = false; turn(); return; }
  const o = MC.online;
  Net.submitShot(o.matchId, o.seq, run.shot, Game.serialize(F), F.over ? F.winner : null)
    .then(seq => { o.seq = seq; MC.busy = false; MC.lastActivity = Date.now(); turn(); drainQueue(); })
    .catch(e => { toast('Could not send shot: ' + e.message); MC.busy = false; ONLINE.reloadSoon(0); });
}
function drainQueue() { if (MC.busy || MC.run) return; const row = MC.queue.pop(); MC.queue = []; if (row) onMatchRow(row); }
// online: a newer version of my open match arrived
function onMatchRow(row) {
  if (!MC.online || MC.online.matchId !== row.id) return;
  if (MC.busy || MC.run) { MC.queue.push(row); return; }
  if (row.seq <= MC.online.seq) { if (row.status === 'done' && !MC.F.over) snap(row); return; }
  MC.lastActivity = Date.now();
  const sh = row.last_shot;
  if (row.seq === MC.online.seq + 1 && sh && sh.ang != null) {
    MC.busy = true;
    execute(sh, true, () => { MC.busy = false; snap(row); drainQueue(); });
  } else snap(row);
}
function snap(row) {
  const F = Game.deserialize(row.frame);
  for (const b of F.balls) { const o = MC.F.balls[b.id]; if (o && o.rot) b.rot = o.rot; }
  MC.F = F; MC.online.seq = row.seq;
  if (row.status === 'done' && !F.over) {
    F.over = true; F.winner = row.winner_seat;
    const ls = row.last_shot || {};
    F.msg = ls.concede != null ? `${MC.names[ls.concede]} conceded` : ls.timeout != null ? `${MC.names[ls.timeout]} timed out` : 'Match over';
  }
  if (F.msg) toast(F.msg);
  turn();
}
function matchOver() {
  if (MC.overShown) return; MC.overShown = true; updateHUD();
  const F = MC.F, w = F.winner;
  setTimeout(() => { if (MC.active) MC.onOver && MC.onOver(w, F); }, 1300);
}
let lastFrame = performance.now();
function loop(now) {
  const dt = Math.min(34, Math.max(1, Math.round(now - lastFrame))); lastFrame = now;
  if (MC.run) { const ev = Game.advanceShot(MC.F, MC.run, dt); soundEvents(ev); if (MC.run.done) shotDone(); }
  draw(); requestAnimationFrame(loop);
}

/* ================= HUD & controls ================= */
function updateHUD() {
  const F = MC.F; if (!F) return;
  for (let i = 0; i < 2; i++) {
    const el = $('p' + i), s = MC.seats[i];
    el.classList.toggle('on', F.cur === i && !F.over);
    el.querySelector('.n').textContent = (s.cpu ? '🤖 ' : '') + MC.names[i] + (s.local && MC.online && !s.cpu ? ' (you)' : '');
    const g = el.querySelector('.g');
    if (F.type === 'snooker') { el.querySelector('.s').textContent = F.scores[i]; g.textContent = F.cur === i && F.brk ? `Break ${F.brk}` : `High break ${F.hiBreak[i]}`; }
    else {
      const grp = F.groups[i], n = grp ? Game.left(F, grp) : 0;
      el.querySelector('.s').textContent = grp ? (n ? `${n} left` : 'On the 8') : '—';
      g.innerHTML = grp ? `<span>${grp}</span> ` + F.balls.filter(b => b.kind === 'obj' && !b.pot && Game.groupOf(b) === grp).map(b => {
        const c = POOL_COL[b.num > 8 ? b.num - 8 : b.num].join(',');
        return `<span class="dot" style="background:${b.num > 8 ? `linear-gradient(#fff 25%,rgb(${c}) 25% 75%,#fff 75%)` : `rgb(${c})`}"></span>`; }).join('') : '<span>Open table</span>';
    }
  }
  let l, r;
  if (F.type === 'snooker') { const t = F.target; l = `Ball on: <b>${t === 'red' ? 'Red' : t === 'colour' ? 'Any colour' : t[0].toUpperCase() + t.slice(1)}</b>`; r = `Reds ${Game.redsLeft(F)} · Remaining ${Game.pointsRemaining(F)}`; }
  else { const g = F.groups[F.cur]; l = F.breakShot ? '<b>Break</b>' : `Target: <b>${g ? (Game.left(F, g) ? g : 'the 8') : 'any (not the 8)'}</b>`; r = '8-Ball'; }
  if (MC.label) r = MC.label + ' · ' + r;
  $('infoL').innerHTML = l; $('infoR').innerHTML = r;
  const can = MC.canAim();
  for (const id of ['shoot', 'aimL', 'aimR', 'spinBtn']) $(id).disabled = !can;
  const T = Game.table(F.type), p = +$('power').value / 100;
  $('pwv').textContent = `${Math.round(p * 100)}% · ${(T.vmax * Math.pow(p, 1.6)).toFixed(1)} m/s`;
}
let toastT = 0;
function toast(t) { const e = $('toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('show'), 3000); }
function setWait(t) { const e = $('wait'); e.textContent = t; e.style.display = t ? 'block' : 'none'; }

function tablePt(ev) { const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1; return VIEW.inv.transformPoint(new DOMPoint((ev.clientX - r.left) * d, (ev.clientY - r.top) * d)); }
let drag = null;
cv.addEventListener('pointerdown', e => {
  if (!MC.canAim() || !VIEW) return;
  const p = tablePt(e), F = MC.F, c = Game.cueOf(F);
  drag = F.ballInHand && Math.hypot(p.x - c.x, p.y - c.y) < 0.09 ? 'ball' : 'aim';
  cv.setPointerCapture(e.pointerId); onDrag(p);
});
cv.addEventListener('pointermove', e => { if (drag && VIEW) onDrag(tablePt(e)); });
cv.addEventListener('pointerup', () => { drag = null; });
cv.addEventListener('pointercancel', () => { drag = null; });
function onDrag(p) {
  const F = MC.F, c = Game.cueOf(F);
  if (drag === 'ball') { if (Game.validSpot(F, p.x, p.y)) { c.x = p.x; c.y = p.y; } return; }
  if (Math.hypot(p.x - c.x, p.y - c.y) > 0.01) MC.aim = Math.atan2(p.y - c.y, p.x - c.x);
}
function nudge(btn, d) {
  let iv = null, to = null;
  const go = () => { if (MC.canAim()) MC.aim += d; };
  btn.addEventListener('pointerdown', e => { e.preventDefault(); go(); to = setTimeout(() => { iv = setInterval(go, 45); }, 350); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, () => { clearTimeout(to); clearInterval(iv); });
}
nudge($('aimL'), -0.0012); nudge($('aimR'), 0.0012);
$('power').addEventListener('input', updateHUD);
$('shoot').onclick = humanShoot;
// spin pad
function updateTip() {
  const { a, b } = MC.tip;
  $('tipDot').style.left = (50 + a * 50) + '%'; $('tipDot').style.top = (50 - b * 50) + '%';
  $('spinDot').style.transform = `translate(${a * 13}px,${-b * 13}px)`;
  $('elevTag').textContent = MC.elev ? MC.elev + '°' : '';
  const parts = []; if (b > 0.08) parts.push('top'); if (b < -0.08) parts.push('screw'); if (a > 0.08) parts.push('right side'); if (a < -0.08) parts.push('left side');
  $('spinTxt').textContent = (parts.join(' + ') || 'centre ball') + (Math.hypot(a, b) > 0.62 ? ' — miscue risk' : '');
  $('elevV').textContent = MC.elev + '°';
}
$('spinBtn').onclick = () => { $('pad').classList.remove('hide'); updateTip(); };
$('spinDone').onclick = () => $('pad').classList.add('hide');
$('pad').addEventListener('click', e => { if (e.target === $('pad')) $('pad').classList.add('hide'); });
$('spinReset').onclick = () => { MC.tip = { a: 0, b: 0 }; MC.elev = 0; $('elev').value = 0; updateTip(); };
$('elev').addEventListener('input', e => { MC.elev = +e.target.value; updateTip(); });
let tipDrag = false;
const tipSet = e => { const r = $('tip').getBoundingClientRect(); let a = ((e.clientX - r.left) / r.width - 0.5) * 2, b = -((e.clientY - r.top) / r.height - 0.5) * 2; const m = Math.hypot(a, b); if (m > 0.75) { a *= 0.75 / m; b *= 0.75 / m; } MC.tip = { a: +a.toFixed(2), b: +b.toFixed(2) }; updateTip(); };
$('tip').addEventListener('pointerdown', e => { tipDrag = true; $('tip').setPointerCapture(e.pointerId); tipSet(e); });
$('tip').addEventListener('pointermove', e => tipDrag && tipSet(e));
$('tip').addEventListener('pointerup', () => tipDrag = false);
window.addEventListener('resize', () => { resize(); });

$('menuBtn').onclick = () => {
  const o = MC.online, F = MC.F;
  const mine = F && !F.over && MC.seats.some(s => s.local && !s.cpu);
  const idle = Date.now() - (MC.lastActivity || Date.now()), waitingOn = F && MC.seats[F.cur];
  const canClaim = o && F && !F.over && waitingOn && !waitingOn.local && !waitingOn.cpu && idle > 180000;
  screen(`<div class="in"><h1>Paused</h1><p class="sub">${esc(MC.label || '')}</p>
    <h3>Aim guide</h3><div class="seg">${['full', 'short', 'off'].map(g => `<button class="${PREF.guide === g ? 'sel' : ''}" data-g="${g}">${g[0].toUpperCase() + g.slice(1)}</button>`).join('')}</div>
    <h3>Sound</h3><div class="seg"><button class="${PREF.sound ? 'sel' : ''}" data-s="1">On</button><button class="${PREF.sound ? '' : 'sel'}" data-s="0">Off</button></div>
    <button class="big" id="resume">Resume</button>
    ${canClaim ? '<button class="ghost" id="claim">Opponent inactive — claim the frame</button>' : ''}
    ${o ? '<button class="ghost" id="toRoom">Back to the room</button>' : ''}
    ${mine ? '<button class="ghost" id="concede">Concede this frame</button>' : ''}
    <button class="ghost" id="quit">${o ? 'Leave online play' : 'Quit to main menu'}</button></div>`);
  document.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { PREF.guide = b.dataset.g; LS.set('cuePrefs', PREF); $('menuBtn').onclick(); });
  document.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { PREF.sound = b.dataset.s === '1'; LS.set('cuePrefs', PREF); $('menuBtn').onclick(); });
  $('resume').onclick = hideScreen;
  if ($('claim')) $('claim').onclick = () => Net.claimTimeout(o.matchId).then(() => ONLINE.reloadSoon(0)).catch(e => toast(e.message));
  if ($('toRoom')) $('toRoom').onclick = () => { MC.active = false; ONLINE.showRoom(); };
  if ($('concede')) $('concede').onclick = concede;
  $('quit').onclick = () => { MC.active = false; MC.F = null; ONLINE.leave(); home(); };
};
function concede() {
  hideScreen(); const F = MC.F; if (!F || F.over) return;
  if (MC.online) { Net.concede(MC.online.matchId).then(() => ONLINE.reloadSoon(0)).catch(e => toast(e.message)); return; }
  const humans = [0, 1].filter(i => !MC.seats[i].cpu), loser = humans.length === 1 ? humans[0] : F.cur;
  F.over = true; F.winner = 1 - loser; F.msg = `${MC.names[loser]} concedes`; turn();
}

/* ================= screens ================= */
function screen(html) { const s = $('scr'); s.innerHTML = html; s.classList.remove('hide'); s.scrollTop = 0; }
function hideScreen() { $('scr').classList.add('hide'); }
const lvName = n => Game.LV[n];
const gameLabel = S => S.game === 'pool' ? 'Pool' : `Snooker ${S.reds}R`;

function home() {
  MC.active = false; MC.F = null;
  const last = LS.get('cueLastRoom', null);
  screen(`<div class="in"><h1>2BaD <span>Cue Club</span></h1><p class="sub">Pool &amp; snooker with real ball physics · 2BaD Software &amp; Media</p>
    <div class="cards" style="margin-top:18px">
      <button class="card" id="goLocal"><b>Play on this phone</b><small>Vs computer, pass &amp; play, knockout, Last Man Standing</small></button>
      <button class="card" id="goOnline"><b>Play online</b><small>Rooms with a 5-letter code — every player on their own phone</small></button>
    </div>
    ${last && window.CUE_CONFIG ? `<button class="ghost" id="rejoin">Rejoin room ${esc(last.code)}</button>` : ''}
    <h3>How to play</h3>
    <p class="note">Drag on the table to aim. ◀ ▶ nudge the aim finely (hold to repeat). The cue-ball button sets where the tip strikes (follow, screw, side) and how high the cue is raised. Set power with the slider and press Shoot. With ball in hand, drag the cue ball to place it.</p></div>`);
  $('goLocal').onclick = localSetup;
  $('goOnline').onclick = () => ONLINE.home();
  if ($('rejoin')) $('rejoin').onclick = () => ONLINE.open(last.id);
}

/* ---------- tournament view (shared) ---------- */
// ctx: {S, state, matches, nick(id), me, actions:[{label, fn, primary}], status}
function tourneyHTML(t) {
  const { S, state, matches } = t, nick = t.nick, rnd = state.round;
  const cur = matches.filter(m => m.round === rnd);
  let body = '';
  if (S.mode === 'ko' && state.bracket) {
    const B = state.bracket, nm = i => i === B.length - 1 ? 'Final' : i === B.length - 2 ? 'Semi-finals' : i === B.length - 3 ? 'Quarter-finals' : 'Round ' + (i + 1);
    body = `<div class="br">${B.map((rd, i) => `<div class="rnd"><h3 style="margin:0">${nm(i)}</h3>${rd.map((m, j) => {
      const live = i + 1 === rnd && cur.find(x => x.slot === j && x.status !== 'done');
      return `<div class="m ${live ? 'next' : ''}">${[m.a, m.b].map(p => `<div class="${m.w && p ? (p === m.w ? 'w' : 'l') : ''}"><span>${m.bye && !p ? '<i style="color:#777">bye</i>' : p ? esc(nick(p)) : '<i style="color:#777">TBD</i>'}</span>${m.w && m.w === p ? '✓' : ''}</div>`).join('')}</div>`; }).join('')}</div>`).join('')}</div>`;
  } else if (S.mode !== '1v1') {
    body = `<div class="list">${state.order.map(id => { const p = state.players[id], m = cur.find(x => x.seat0 === id || x.seat1 === id);
      const res = m && m.status === 'done' ? ((m.winner_seat === 0 ? m.seat0 : m.seat1) === id ? 'Survived' : 'Out') : m ? (m.seat1 ? 'v ' + esc(nick(m.seat0 === id ? m.seat1 : m.seat0)) : 'v CPU ' + lvName(m.cpu_level)) : '';
      return `<div class="it ${p.out ? 'out' : m && m.status !== 'done' ? 'now' : ''}"><span>${p.out ? '💀' : '🟢'} ${esc(p.nick)}${id === t.me ? ' (you)' : ''}</span><span class="tag">${p.out ? 'Out in round ' + p.out : res || 'Wins ' + p.wins}</span></div>`; }).join('')}</div>`;
  }
  const ml = cur.length ? `<h3>Round ${rnd} matches</h3><div class="list">${cur.map(m => {
    const a = nick(m.seat0), b = m.seat1 ? nick(m.seat1) : 'CPU ' + lvName(m.cpu_level), F = m.frame;
    const sc = F.type === 'snooker' ? ` ${F.scores[0]}–${F.scores[1]}` : '';
    const st = m.status === 'done' ? `<span class="tag">${esc(m.winner_seat === 0 ? a : b)} won${sc}</span>` : (t.matchBtn ? t.matchBtn(m) : `<span class="tag">Live${sc}</span>`);
    return `<div class="it ${m.status === 'done' ? '' : 'now'}"><span>${esc(a)} v ${esc(b)}</span>${st}</div>`; }).join('')}</div>` : '';
  const champ = state.finished ? `<div class="trophy">🏆</div><h1 class="center">${state.champions.length > 1 ? 'Shared title: ' : ''}${state.champions.map(c => esc(nick(c))).join(', ')}${state.champions.length === 1 ? (S.mode.startsWith('lms') ? ' is the Last Man Standing!' : ' is the champion!') : ''}</h1>` : '';
  return `<div class="in"><h1>${esc(MODE_NAMES[S.mode])}</h1><p class="sub">${gameLabel(S)}${S.mode.startsWith('lms') ? ` · Round ${rnd}${S.mode === 'lms_cpu' || cur.some(m => !m.seat1) ? ' · CPU ' + lvName(Game.cpuLevel(S, rnd)) : ''}` : ''}${t.status ? ' · ' + esc(t.status) : ''}</p>
    ${champ}${body}${ml}<div id="acts"></div><div class="err" id="terr"></div></div>`;
}
function bindActions(actions) {
  $('acts').innerHTML = actions.map((a, i) => `<button class="${a.primary ? 'big' : 'ghost'}" data-a="${i}" ${a.disabled ? 'disabled' : ''}>${esc(a.label)}</button>`).join('');
  $('acts').querySelectorAll('[data-a]').forEach(b => b.onclick = () => actions[+b.dataset.a].fn());
}

/* ---------- offline ---------- */
let MENU = Object.assign({ game: 'pool', mode: 'cpu', level: 3, reds: 15, names: ['Player 1', 'Player 2', 'Player 3', 'Player 4'] }, LS.get('cueMenu', {}));
function localSetup() {
  const modes = [['cpu', 'Vs computer', '1 player · 5 levels'], ['2p', '2 players', 'Pass & play'], ['ko', 'Knockout', '3–16 players'], ['lms_cpu', 'Last Man Standing', 'Beat the CPU or you’re out'], ['lms_h2h', 'LMS head to head', 'Paired each round, losers out']];
  const minN = { cpu: 1, '2p': 2, ko: 3, lms_cpu: 1, lms_h2h: 3 }[MENU.mode], fixed = MENU.mode === 'cpu' ? 1 : MENU.mode === '2p' ? 2 : 0;
  const n = fixed || Math.max(minN, MENU.names.length);
  screen(`<div class="in"><h1>Play on <span>this phone</span></h1><p class="sub"><a href="#" id="back" style="color:var(--mute)">← Back</a></p>
  <h3>Game</h3><div class="cards">${[['pool', 'Pool', '8-ball, 9ft table'], ['snooker', 'Snooker', 'Full rules, 12ft table']].map(([k, t, s]) => `<button class="card ${MENU.game === k ? 'sel' : ''}" data-game="${k}"><b>${t}</b><small>${s}</small></button>`).join('')}</div>
  ${MENU.game === 'snooker' ? `<h3>Frame length</h3><div class="row">${[15, 10, 6, 3].map(r => `<button class="chip ${MENU.reds === r ? 'sel' : ''}" data-reds="${r}">${r} reds</button>`).join('')}</div>` : ''}
  <h3>Mode</h3><div class="cards">${modes.map(([k, t, s]) => `<button class="card ${MENU.mode === k ? 'sel' : ''}" data-mode="${k}"><b>${t}</b><small>${s}</small></button>`).join('')}</div>
  ${['cpu', 'lms_cpu', 'lms_h2h'].includes(MENU.mode) ? `<h3>${MENU.mode === 'cpu' ? 'Computer level' : 'Starting computer level (rises each round)'}</h3><div class="row">${[1, 2, 3, 4, 5].map(l => `<button class="chip ${MENU.level === l ? 'sel' : ''}" data-lv="${l}">${lvName(l)}</button>`).join('')}</div>` : ''}
  <h3>Players</h3>${Array.from({ length: n }, (_, i) => `<input class="field" maxlength="16" data-i="${i}" value="${esc(MENU.names[i] || 'Player ' + (i + 1))}" aria-label="Player ${i + 1} name">`).join('')}
  ${fixed ? '' : `<div class="row"><button class="chip" id="addP">＋ Add player</button><button class="chip" id="remP">－ Remove</button></div>`}
  ${MENU.mode === 'lms_cpu' ? '<p class="note">With one player it’s solo survival: how many rounds can you last? Your best is kept on this phone.</p>' : ''}
  ${MENU.mode === 'lms_h2h' ? '<p class="note">With an odd number left, one player draws the computer that round.</p>' : ''}
  <button class="big" id="go">Start</button>${hofHTML()}</div>`);
  const save = () => LS.set('cueMenu', MENU);
  $('back').onclick = e => { e.preventDefault(); home(); };
  document.querySelectorAll('[data-game]').forEach(b => b.onclick = () => { MENU.game = b.dataset.game; save(); localSetup(); });
  document.querySelectorAll('[data-reds]').forEach(b => b.onclick = () => { MENU.reds = +b.dataset.reds; save(); localSetup(); });
  document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { MENU.mode = b.dataset.mode; save(); localSetup(); });
  document.querySelectorAll('[data-lv]').forEach(b => b.onclick = () => { MENU.level = +b.dataset.lv; save(); localSetup(); });
  document.querySelectorAll('[data-i]').forEach(inp => inp.oninput = () => { MENU.names[+inp.dataset.i] = inp.value; save(); });
  if ($('addP')) { $('addP').onclick = () => { if (n < 16) { MENU.names.length = n; MENU.names.push('Player ' + (n + 1)); save(); localSetup(); } };
    $('remP').onclick = () => { if (n > minN) { MENU.names.length = n - 1; save(); localSetup(); } }; }
  $('go').onclick = () => startLocal(n);
}
function hofHTML() { const b = LS.get('cueHof', {}), k = Object.keys(b); return k.length ? `<h3>Solo survival bests</h3>` + k.map(x => `<p class="note">${esc(x)}: <b>${b[x].rounds} rounds</b> — ${esc(b[x].name)}</p>`).join('') : ''; }
let LOCAL = null;
function startLocal(n) {
  const names = MENU.names.slice(0, n).map((x, i) => (x || '').trim().slice(0, 16) || 'Player ' + (i + 1));
  const seen = {}; names.forEach((x, i) => { if (seen[x.toLowerCase()]) names[i] = x + ' ' + (i + 1); seen[names[i].toLowerCase()] = 1; });
  const mode = MENU.mode === 'cpu' || MENU.mode === '2p' ? '1v1' : MENU.mode;
  const S = { mode, game: MENU.game, reds: MENU.reds, cpu_level: MENU.level };
  const players = names.map((nick, i) => ({ id: 'L' + i, nick }));
  const t = Game.tStart(S, players, 'local' + Date.now());
  LOCAL = { S, state: t.state, matches: t.matches.map(m => Object.assign(m, { status: 'playing', winner_seat: null })), solo: players.length === 1 };
  if (mode === '1v1') return playLocal(LOCAL.matches[0]);
  localTourney();
}
function localNick(id) { return LOCAL.state.players[id] ? LOCAL.state.players[id].nick : id; }
function localTourney() {
  const L = LOCAL, next = L.matches.find(m => m.round === L.state.round && m.status !== 'done');
  screen(tourneyHTML({ S: L.S, state: L.state, matches: L.matches, nick: localNick }));
  const acts = [];
  if (L.state.finished) acts.push({ label: 'Play again', primary: true, fn: () => startLocal(MENU.mode === 'cpu' ? 1 : MENU.mode === '2p' ? 2 : Object.keys(L.state.players).length) }, { label: 'Main menu', fn: home });
  else if (next) acts.push({ label: `Play: ${localNick(next.seat0)} v ${next.seat1 ? localNick(next.seat1) : 'CPU ' + lvName(next.cpu_level)}`, primary: true, fn: () => playLocal(next) }, { label: 'Abandon', fn: home });
  bindActions(acts);
}
function playLocal(m) {
  const S = LOCAL.S, names = [localNick(m.seat0), m.seat1 ? localNick(m.seat1) : 'CPU ' + lvName(m.cpu_level)];
  MC.label = S.mode === '1v1' ? gameLabel(S) : `${MODE_NAMES[S.mode].split(' (')[0]} R${m.round}`;
  startMatch({ F: Game.deserialize(m.frame), names, seats: [{ local: true }, m.seat1 ? { local: true } : { cpu: true, level: m.cpu_level, runsHere: true }],
    onOver: (w, F) => {
      m.status = 'done'; m.winner_seat = w; m.frame = Game.serialize(F);
      const msg = F.msg || '', sc = F.type === 'snooker' ? `<p class="center sub">${esc(names[0])} ${F.scores[0]} – ${F.scores[1]} ${esc(names[1])} · high breaks ${F.hiBreak[0]} / ${F.hiBreak[1]}</p>` : '';
      screen(`<div class="in"><div class="trophy">${m.seat1 || w === 0 ? '🏅' : '🤖'}</div><h1 class="center">${esc(names[w])} wins the frame</h1><p class="center sub">${esc(msg)}</p>${sc}<div id="acts"></div></div>`);
      const L = LOCAL, roundDone = !L.matches.some(x => x.round === L.state.round && x.status !== 'done');
      if (L.S.mode === '1v1') return bindActions([{ label: 'Rematch', primary: true, fn: () => { const t = Game.tNext(L.S, L.state, L.matches.filter(x => x.round === L.state.round)); L.state = t.state; t.matches.forEach(x => L.matches.push(Object.assign(x, { status: 'playing', winner_seat: null }))); playLocal(t.matches[0]); } }, { label: 'Main menu', fn: home }]);
      bindActions([{ label: 'Continue', primary: true, fn: () => {
        if (roundDone) {
          const t = Game.tNext(L.S, L.state, L.matches.filter(x => x.round === L.state.round)); L.state = t.state; t.matches.forEach(x => L.matches.push(Object.assign(x, { status: 'playing', winner_seat: null })));
          if (L.solo && L.state.finished) {
            const rounds = L.state.round - 1, key = gameLabel(L.S), hof = LS.get('cueHof', {}), nm = localNick('L0');
            if (!hof[key] || rounds > hof[key].rounds) { hof[key] = { rounds, name: nm }; LS.set('cueHof', hof); }
            screen(`<div class="in"><div class="trophy">💀</div><h1 class="center">${esc(nm)} survived ${rounds} round${rounds === 1 ? '' : 's'}</h1><div id="acts"></div></div>`);
            return bindActions([{ label: 'Try again', primary: true, fn: () => startLocal(1) }, { label: 'Main menu', fn: home }]);
          }
        }
        localTourney(); } }]);
    } });
}

/* ================= online ================= */
let Net = null;
const ONLINE = {
  id: null, data: null, unsub: null, timer: null, poll: null, advancing: false, openMatch: null,
  async ensure() {
    if (Net) return true;
    const cfg = window.CUE_CONFIG, mock = new URLSearchParams(location.search).has('mock');
    if (mock) { Net = CueNet.MockNet(); await Net.init(); return true; }
    if (!cfg || !cfg.supabaseUrl || !cfg.supabaseAnonKey) return false;
    if (!window.supabase) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js'; s.onload = res; s.onerror = () => rej(new Error('Could not load the online library')); document.head.appendChild(s); });
    Net = CueNet.SupaNet(cfg.supabaseUrl, cfg.supabaseAnonKey); await Net.init(); return true;
  },
  async home(err) {
    screen(`<div class="in"><h1>Play <span>online</span></h1><p class="sub">Connecting…</p></div>`);
    let ok = false; try { ok = await this.ensure(); } catch (e) { err = e.message; }
    if (!ok) { screen(`<div class="in"><h1>Play <span>online</span></h1><p class="note">${esc(err || 'Online play isn’t set up on this copy of the game. It runs on the hosted site once the Supabase project URL and key are in config.js.')}</p><button class="ghost" id="b">Back</button></div>`); $('b').onclick = home; return; }
    const st = Object.assign({ game: 'pool', mode: '1v1', reds: 6, cpu_level: 2 }, LS.get('cueOnlineMenu', {}));
    const join = new URLSearchParams(location.search).get('join') || '';
    const draw = () => {
      screen(`<div class="in"><h1>Play <span>online</span></h1><p class="sub"><a href="#" id="back" style="color:var(--mute)">← Back</a> · no account needed, just a nickname</p>
      <label for="nick"><h3>Your nickname</h3></label><input class="field" id="nick" maxlength="16" value="${esc(LS.get('cueNick', ''))}" placeholder="e.g. DJ 2BaD">
      <h3>Join a room</h3><div class="row"><input class="field" id="code" maxlength="5" placeholder="CODE" value="${esc(join)}" style="flex:1;text-transform:uppercase;letter-spacing:4px;margin:0"><button class="chip sel" id="joinBtn">Join</button></div>
      <h3>…or create one</h3><div class="cards">${[['pool', 'Pool'], ['snooker', 'Snooker']].map(([k, t]) => `<button class="card ${st.game === k ? 'sel' : ''}" data-game="${k}"><b>${t}</b></button>`).join('')}</div>
      ${st.game === 'snooker' ? `<div class="row" style="margin-top:8px">${[15, 10, 6, 3].map(r => `<button class="chip ${st.reds === r ? 'sel' : ''}" data-reds="${r}">${r} reds</button>`).join('')}</div>` : ''}
      <h3>Mode</h3><div class="cards">${Object.entries({ '1v1': ['1 v 1', 'Two phones'], ko: ['Knockout', '3–16 players'], lms_cpu: ['Last Man Standing', 'Everyone v the CPU each round'], lms_h2h: ['LMS head to head', 'Paired each round, losers out'] }).map(([k, [t, s]]) => `<button class="card ${st.mode === k ? 'sel' : ''}" data-mode="${k}"><b>${t}</b><small>${s}</small></button>`).join('')}</div>
      ${st.mode.startsWith('lms') ? `<h3>Starting computer level</h3><div class="row">${[1, 2, 3, 4, 5].map(l => `<button class="chip ${st.cpu_level === l ? 'sel' : ''}" data-lv="${l}">${lvName(l)}</button>`).join('')}</div>` : ''}
      <button class="big" id="create">Create room</button><div class="err" id="oerr">${esc(err || '')}</div></div>`);
      const keep = () => LS.set('cueOnlineMenu', st);
      $('back').onclick = e => { e.preventDefault(); home(); };
      document.querySelectorAll('[data-game]').forEach(b => b.onclick = () => { st.game = b.dataset.game; keep(); draw(); });
      document.querySelectorAll('[data-reds]').forEach(b => b.onclick = () => { st.reds = +b.dataset.reds; keep(); draw(); });
      document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { st.mode = b.dataset.mode; keep(); draw(); });
      document.querySelectorAll('[data-lv]').forEach(b => b.onclick = () => { st.cpu_level = +b.dataset.lv; keep(); draw(); });
      $('nick').oninput = e => LS.set('cueNick', e.target.value);
      const nick = () => { const v = $('nick').value.trim(); if (!v) { $('oerr').textContent = 'Pick a nickname first'; return null; } return v; };
      const busy = (on) => { $('create').disabled = on; $('joinBtn').disabled = on; };
      $('create').onclick = async () => { const n = nick(); if (!n) return; busy(true); try { this.open(await Net.createRoom(n, st)); } catch (e) { $('oerr').textContent = e.message; busy(false); } };
      $('joinBtn').onclick = async () => { const n = nick(); if (!n) return; const c = $('code').value.trim().toUpperCase(); if (!/^[A-Z]{5}$/.test(c)) { $('oerr').textContent = 'Room codes are 5 letters'; return; } busy(true); try { this.open(await Net.joinRoom(c, n)); } catch (e) { $('oerr').textContent = e.message; busy(false); } };
    };
    draw();
  },
  async open(id) {
    try { if (!(await this.ensure())) return this.home(); } catch (e) { return this.home(e.message); }
    this.leave(true); this.id = id; this.openMatch = null; this.autoOpened = {};
    screen(`<div class="in"><h1>Room</h1><p class="sub">Loading…</p></div>`);
    try { await this.reload(); } catch (e) { LS.set('cueLastRoom', null); return this.home(e.message); }
    LS.set('cueLastRoom', { id, code: this.data.room.code });
    this.unsub = Net.subscribe(id, () => this.reloadSoon(120));
    this.poll = setInterval(() => this.reloadSoon(0), 15000);
    this.showRoom();
  },
  leave(keepScreen) { if (this.unsub) this.unsub(); this.unsub = null; clearInterval(this.poll); this.id = null; this.data = null; if (!keepScreen) MC.online = null; },
  reloadSoon(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.reload().then(() => this.render()).catch(e => toast(e.message)), ms); },
  async reload() { if (!this.id) return; const id = this.id, d = await Net.load(id); if (id === this.id) this.data = d; },
  nick(uid) { const p = this.data.players.find(x => x.user_id === uid); return p ? p.nickname : '?'; },
  inMatch() { return MC.active && MC.online && this.data && this.data.matches.find(m => m.id === MC.online.matchId); },
  render() {
    if (!this.data) return;
    const m = this.inMatch();
    if (m) { onMatchRow(m); }
    else if (!MC.active && !this.hold) this.showRoom();
    this.maybeAdvance();
  },
  showRoom() {
    MC.active = false; if (MC.online) MC.online = null;
    const D = this.data; if (!D) return;
    const { room, players, matches } = D, S = room.settings, me = Net.uid, host = room.host === me;
    if (room.status === 'lobby') {
      const min = { '1v1': 2, ko: 3, lms_cpu: 2, lms_h2h: 3 }[S.mode], url = location.origin + location.pathname + '?join=' + room.code;
      screen(`<div class="in"><h1>${esc(MODE_NAMES[S.mode])}</h1><p class="sub">${gameLabel(S)}${S.mode.startsWith('lms') ? ' · CPU starts at ' + lvName(S.cpu_level) : ''}</p>
        <p class="note center">Room code</p><div class="code">${esc(room.code)}</div>
        <button class="ghost" id="copy">Copy invite link</button><p class="note center" id="copied">${esc(url)}</p>
        <h3>Players (${players.length}${S.mode === '1v1' ? '/2' : ''})</h3><div class="list">${players.map(p => `<div class="it"><span>${esc(p.nickname)}${p.user_id === me ? ' (you)' : ''}</span><span class="tag">${p.user_id === room.host ? 'Host' : 'Ready'}</span></div>`).join('')}</div>
        ${host ? `<button class="big" id="start" ${players.length < min ? 'disabled' : ''}>${players.length < min ? `Waiting for ${min - players.length} more` : 'Start'}</button>` : '<p class="note center">Waiting for the host to start…</p>'}
        <button class="ghost" id="leave">${host ? 'Close room' : 'Leave room'}</button><div class="err" id="terr"></div></div>`);
      $('copy').onclick = () => { const t = `Join my ${gameLabel(S)} game on 2BaD Cue Club: ${url}`; (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => $('copied').textContent = 'Copied!').catch(() => $('copied').textContent = t); };
      $('leave').onclick = () => Net.leaveLobby(room.id).then(() => { LS.set('cueLastRoom', null); this.leave(); this.home(); }).catch(e => $('terr').textContent = e.message);
      if ($('start')) $('start').onclick = async () => {
        $('start').disabled = true;
        const t = Game.tStart(S, players.map(p => ({ id: p.user_id, nick: p.nickname })), room.code);
        try { await Net.advance(room.id, room.version, t.state, t.matches); this.reloadSoon(0); } catch (e) { $('terr').textContent = e.message === 'stale' ? 'Player list changed — try again' : e.message; this.reloadSoon(0); }
      };
      return;
    }
    const state = room.state, nick = id => this.nick(id);
    const myLive = matches.find(m => m.round === state.round && m.status === 'playing' && (m.seat0 === me || m.seat1 === me));
    screen(tourneyHTML({ S, state, matches, nick, me, status: room.status === 'finished' ? 'Finished' : `Room ${room.code}`,
      matchBtn: m => `<button class="tag btn" data-m="${m.id}">${m.seat0 === me || m.seat1 === me ? 'Play' : 'Watch'}</button>` }));
    document.querySelectorAll('[data-m]').forEach(b => b.onclick = () => this.enterMatch(b.dataset.m));
    const acts = [];
    if (myLive) acts.push({ label: 'Play your match', primary: true, fn: () => this.enterMatch(myLive.id) });
    const cur = matches.filter(m => m.round === state.round), allDone = cur.length && cur.every(m => m.status === 'done');
    if (S.mode === '1v1' && allDone && room.status === 'playing') {
      const last = cur[0], w = last.winner_seat === 0 ? last.seat0 : last.seat1;
      $('terr').insertAdjacentHTML('beforebegin', `<p class="center"><b>${esc(nick(w))}</b> won frame ${state.round}. Wins: ${state.order.map(id => esc(nick(id)) + ' ' + (state.players[id].wins + (id === w ? 1 : 0))).join(' · ')}</p>`);
      acts.push({ label: 'Rematch', primary: true, fn: () => this.advance(true) });
    }
    acts.push({ label: 'Leave room', fn: () => { LS.set('cueLastRoom', room.status === 'finished' ? null : LS.get('cueLastRoom', null)); this.leave(); home(); } });
    bindActions(acts);
    if (myLive && !this.autoOpened[myLive.id]) { this.autoOpened[myLive.id] = 1; setTimeout(() => { if (!MC.active && this.data) this.enterMatch(myLive.id); }, 900); }
  },
  enterMatch(mid) {
    const D = this.data, m = D.matches.find(x => x.id === mid); if (!m) return;
    const me = Net.uid, S = D.room.settings;
    const names = [this.nick(m.seat0), m.seat1 ? this.nick(m.seat1) : 'CPU ' + lvName(m.cpu_level)];
    MC.label = `${S.mode === '1v1' ? 'Frame ' + m.round : MODE_NAMES[S.mode].split(' (')[0] + ' R' + m.round} · ${D.room.code}`;
    startMatch({ F: Game.deserialize(m.frame), names, online: { matchId: m.id, seq: m.seq },
      seats: [{ local: m.seat0 === me }, m.seat1 ? { local: m.seat1 === me } : { cpu: true, level: m.cpu_level, runsHere: m.seat0 === me }],
      onOver: (w, F) => {
        const sc = F.type === 'snooker' ? `<p class="center sub">${esc(names[0])} ${F.scores[0]} – ${F.scores[1]} ${esc(names[1])}</p>` : '';
        screen(`<div class="in"><div class="trophy">🏅</div><h1 class="center">${esc(names[w])} wins the frame</h1><p class="center sub">${esc(F.msg || '')}</p>${sc}<div id="acts"></div></div>`);
        this.hold = true;
        bindActions([{ label: 'Back to the room', primary: true, fn: () => { this.hold = false; MC.active = false; this.reloadSoon(0); this.showRoom(); } }]);
        MC.active = false;
      } });
    if (m.status === 'done') { const F = MC.F; F.over = true; F.winner = m.winner_seat; turn(); }
  },
  maybeAdvance() {
    const D = this.data; if (!D || D.room.status !== 'playing' || D.room.settings.mode === '1v1') return;
    const cur = D.matches.filter(m => m.round === D.room.state.round);
    if (cur.length && cur.every(m => m.status === 'done') && !this.advancing) setTimeout(() => this.advance(false), 300 + Math.random() * 1200);
  },
  async advance(rematch) {
    const D = this.data; if (!D || this.advancing) return; this.advancing = true;
    try {
      const { room, matches } = D, cur = matches.filter(m => m.round === room.state.round);
      if (!cur.every(m => m.status === 'done')) return;
      const t = Game.tNext(room.settings, room.state, cur.map(m => ({ slot: m.slot, seat0: m.seat0, seat1: m.seat1, winner_seat: m.winner_seat })));
      await Net.advance(room.id, room.version, t.state, t.matches);
    } catch (e) { if (e.message !== 'stale' && !/in progress|finished/.test(e.message)) toast(e.message); }
    finally { this.advancing = false; this.reloadSoon(0); }
  }
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && ONLINE.id) ONLINE.reloadSoon(0); });

/* ================= boot ================= */
window.__cue = { MC, Game, ONLINE, get Net() { return Net; }, execute, startMatch, home, localSetup };
resize(); requestAnimationFrame(loop);
const qs = new URLSearchParams(location.search);
if (qs.get('join')) ONLINE.home(); else home();
}
