/* 2BaD Cue Club — rules, computer player, frame state and tournament engine (no DOM). */
(function (root) {
  const Phys = root.Phys || (typeof require !== 'undefined' ? require('./physics.js') : null);
  const SEQ = ['yellow', 'green', 'brown', 'blue', 'pink', 'black'];
  const SNK = { yellow: 2, green: 3, brown: 4, blue: 5, pink: 6, black: 7 };
  const TABLES = {};
  const table = t => TABLES[t] || (TABLES[t] = Phys.buildTable(t));
  const LV = ['', 'Rookie', 'Club', 'County', 'Pro', 'Champion'];
  const NOISE = [0, 1.9, 1.0, 0.55, 0.28, 0.12];    // CPU aim error, degrees (1 sd)

  /* ---------- seeded random ---------- */
  function rngFrom(seed) {
    let h = 1779033703 ^ String(seed).length;
    for (const ch of String(seed)) { h = Math.imul(h ^ ch.charCodeAt(0), 3432918353); h = h << 13 | h >>> 19; }
    return function () { h = Math.imul(h ^ h >>> 16, 2246822507); h = Math.imul(h ^ h >>> 13, 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
  }

  /* ---------- frame setup ---------- */
  function geom(type) {
    const T = table(type);
    if (type === 'pool') return { T, head: T.L / 4, foot: T.L * 0.75 };
    const bx = 0.737, Dr = 0.292;
    return { T, bx, Dr, spots: { yellow: [bx, T.W / 2 + Dr], green: [bx, T.W / 2 - Dr], brown: [bx, T.W / 2], blue: [T.L / 2, T.W / 2], pink: [T.L * 0.75, T.W / 2], black: [T.L - 0.324, T.W / 2] } };
  }
  function newFrame(type, opts, rng) {
    rng = rng || Math.random; opts = opts || {};
    const G = geom(type), T = G.T, R = T.R, W = T.W;
    const F = { type, reds: opts.reds || 15, balls: [], scores: [0, 0], cur: rng() < 0.5 ? 0 : 1, breakShot: true, ballInHand: true,
      brk: 0, hiBreak: [0, 0], over: false, winner: null, msg: '', n: 0 };
    let id = 0; const add = (x, y, o) => F.balls.push(Object.assign({ id: id++, x, y, pot: false }, o));
    if (type === 'pool') {
      F.groups = [null, null]; F.handZone = 'kitchen';
      add(G.head, W / 2, { kind: 'cue' });
      const order = [1, 9, 2, 10, 8, 3, 11, 4, 12, 5, 6, 13, 14, 7, 15]; let k = 0, gap = 0.0006;
      for (let i = 0; i < 5; i++) for (let j = 0; j <= i; j++)
        add(G.foot + i * (2 * R + gap) * Math.sqrt(3) / 2 + (rng() - .5) * gap, W / 2 + (j - i / 2) * (2 * R + gap) + (rng() - .5) * gap, { kind: 'obj', num: order[k++] });
    } else {
      F.handZone = 'D'; F.target = 'red';
      add(G.bx - 0.1, W / 2 + 0.12, { kind: 'cue' });
      for (const key of SEQ) add(G.spots[key][0], G.spots[key][1], { kind: 'colour', key, v: SNK[key] });
      const rows = F.reds >= 15 ? 5 : F.reds >= 6 ? 3 : 2; let n = 0, gap = 0.0004;
      for (let i = 0; i < rows; i++) for (let j = 0; j <= i; j++) {
        if (n >= F.reds) break;
        add(G.spots.pink[0] + 2 * R + 0.002 + i * (2 * R + gap) * Math.sqrt(3) / 2, W / 2 + (j - i / 2) * (2 * R + gap), { kind: 'red', v: 1 }); n++;
      }
    }
    return F;
  }
  function serialize(F) {
    const o = Object.assign({}, F); delete o.balls;
    o.b = F.balls.map(b => [b.id, +b.x.toFixed(5), +b.y.toFixed(5), b.pot ? 1 : 0]);
    return o;
  }
  function deserialize(S) {
    const tmpl = newFrame(S.type, { reds: S.reds }, () => 0.5);
    const F = Object.assign({}, S); delete F.b;
    F.balls = S.b.map(([id, x, y, p]) => Object.assign({}, tmpl.balls[id], { x, y, pot: !!p }));
    return F;
  }

  /* ---------- helpers ---------- */
  const live = F => F.balls.filter(b => !b.pot);
  const cueOf = F => F.balls[0];
  const groupOf = b => b.num === 8 ? 'eight' : b.num < 8 ? 'solids' : 'stripes';
  const left = (F, g) => F.balls.filter(b => b.kind === 'obj' && !b.pot && groupOf(b) === g).length;
  const redsLeft = F => F.balls.filter(b => b.kind === 'red' && !b.pot).length;
  const val = b => b.kind === 'red' ? 1 : b.v || 0;
  const ballName = b => b.kind === 'cue' ? 'cue ball' : b.kind === 'red' ? 'a red' : b.key || (b.num + ' ball');

  function legalTargets(F) {
    if (F.type === 'pool') {
      const g = F.groups[F.cur], obj = F.balls.filter(b => b.kind === 'obj' && !b.pot);
      if (!g) return F.breakShot ? obj : obj.filter(b => b.num !== 8);
      return left(F, g) ? obj.filter(b => groupOf(b) === g) : obj.filter(b => b.num === 8);
    }
    const t = F.target;
    return live(F).filter(b => t === 'red' ? b.kind === 'red' : t === 'colour' ? b.kind === 'colour' : b.key === t);
  }
  function validSpot(F, x, y) {
    const G = geom(F.type), T = G.T, R = T.R, c = cueOf(F);
    if (x < R || x > T.L - R || y < R || y > T.W - R) return false;
    for (const b of live(F)) if (b !== c && Math.hypot(b.x - x, b.y - y) < 2 * R + 0.0005) return false;
    if (F.handZone === 'D') return x <= G.bx && Math.hypot(x - G.bx, y - T.W / 2) <= G.Dr;
    if (F.handZone === 'kitchen') return x <= G.head;
    return true;
  }
  function randomSpot(F, rng) {
    const G = geom(F.type), T = G.T;
    const x = F.handZone === 'D' ? G.bx - rng() * G.Dr : F.handZone === 'kitchen' ? 0.04 + rng() * (G.head - 0.04) : 0.04 + rng() * (T.L - 0.08);
    return [x, 0.04 + rng() * (T.W - 0.08)];
  }
  function giveBallInHand(F, zone) {
    const G = geom(F.type), c = cueOf(F);
    F.handZone = zone; F.ballInHand = true; c.pot = false;
    const def = zone === 'D' ? [G.bx - 0.1, G.T.W / 2 + 0.1] : [G.head || G.T.L / 4, G.T.W / 2];
    if (validSpot(F, def[0], def[1])) { c.x = def[0]; c.y = def[1]; return; }
    const r = rngFrom(F.n + ':' + F.cur);
    for (let k = 0; k < 500; k++) { const [x, y] = randomSpot(F, r); if (validSpot(F, x, y)) { c.x = x; c.y = y; return; } }
  }
  function respot(F, b) {
    const G = geom(F.type), R = G.T.R; b.pot = false;
    const free = (x, y) => live(F).every(o => o === b || Math.hypot(o.x - x, o.y - y) >= 2 * R + 0.0003);
    const put = (x, y) => free(x, y) && ((b.x = x), (b.y = y), true);
    if (F.type === 'pool') { for (let x = G.foot; x < G.T.L - R; x += 0.002) if (put(x, G.T.W / 2)) return; for (let x = G.foot; x > R; x -= 0.002) if (put(x, G.T.W / 2)) return; return; }
    const own = G.spots[b.key]; if (put(own[0], own[1])) return;
    for (let i = SEQ.length - 1; i >= 0; i--) { const s = G.spots[SEQ[i]]; if (put(s[0], s[1])) return; }
    for (let x = own[0]; x < G.T.L - R; x += 0.002) if (put(x, own[1])) return;
    for (let x = own[0]; x > R; x -= 0.002) if (put(x, own[1])) return;
  }

  /* ---------- rules ---------- */
  // rec: {first: ball|null, potted: [balls], railAfter: bool, breakRails: number, miscue}
  function resolve(F, rec, names) {
    const nm = i => (names && names[i]) || ('Player ' + (i + 1));
    F.n++;
    const out = F.type === 'pool' ? resolvePool(F, rec, nm) : resolveSnooker(F, rec, nm);
    F.breakShot = false;
    return out;
  }
  function endFrame(F, w, msg) { F.over = true; F.winner = w; F.msg = msg; return F; }
  function switchTurn(F) { F.cur = 1 - F.cur; F.brk = 0; }

  function resolvePool(F, rec, nm) {
    const me = F.cur, opp = 1 - me, c = cueOf(F);
    const cuePot = rec.potted.includes(c), obj = rec.potted.filter(b => b !== c);
    const eight = obj.some(b => b.num === 8), grp = F.groups[me], fh = rec.first;
    const onEight = grp && !F.balls.some(b => b.kind === 'obj' && groupOf(b) === grp && (!b.pot || obj.includes(b)));
    let foul = false, why = '';
    if (cuePot) { foul = true; why = 'cue ball potted'; }
    else if (!fh) { foul = true; why = 'no ball hit'; }
    else if (!F.breakShot) {
      if (grp) { if (onEight && fh.num !== 8) { foul = true; why = 'must hit the 8 first'; } else if (!onEight && groupOf(fh) !== grp) { foul = true; why = "hit opponent's ball first"; } }
      else if (fh.num === 8) { foul = true; why = 'hit the 8 first'; }
      if (!foul && !obj.length && !rec.railAfter) { foul = true; why = 'no ball reached a cushion'; }
    } else if (!obj.length && rec.breakRails < 4) { foul = true; why = 'illegal break (4 balls must reach a cushion)'; }
    if (eight) {
      if (F.breakShot) { respot(F, F.balls.find(b => b.num === 8)); F.msg = '8 on the break — respotted'; }
      else if (onEight && !foul) return endFrame(F, me, `${nm(me)} pots the 8 and wins`);
      else return endFrame(F, opp, `${nm(me)} ${foul ? 'fouls when potting the 8' : 'pots the 8 too early'} — ${nm(opp)} wins`);
    }
    let msg = '';
    if (!foul && !grp && !F.breakShot) {
      const f = obj.find(b => b.num !== 8);
      if (f) { const g = groupOf(f); F.groups[me] = g; F.groups[opp] = g === 'solids' ? 'stripes' : 'solids'; msg = `${nm(me)} takes ${g}. `; }
    }
    const myg = F.groups[me];
    const potOwn = F.breakShot ? obj.length > 0 : myg ? obj.some(b => groupOf(b) === myg) : false;
    if (foul) { switchTurn(F); giveBallInHand(F, F.breakShot && cuePot ? 'kitchen' : 'anywhere'); F.msg = `Foul — ${why}. Ball in hand for ${nm(F.cur)}`; }
    else if (potOwn) { F.ballInHand = false; F.msg = msg + `${nm(me)} continues`; }
    else { switchTurn(F); F.ballInHand = false; F.msg = msg + `${nm(F.cur)} to play`; }
    return F;
  }

  function resolveSnooker(F, rec, nm) {
    const me = F.cur, opp = 1 - me, t = F.target, c = cueOf(F);
    const cuePot = rec.potted.includes(c), obj = rec.potted.filter(b => b !== c), fh = rec.first;
    const legal = b => t === 'red' ? b.kind === 'red' : t === 'colour' ? b.kind === 'colour' : b.key === t;
    let foul = false, why = '';
    if (cuePot) { foul = true; why = 'in-off'; }
    if (!fh) { foul = true; why = 'missed all balls'; }
    else if (!legal(fh)) { foul = true; why = `hit ${ballName(fh)} first`; }
    if (!foul) {
      if (t === 'red' && obj.some(b => b.kind !== 'red')) { foul = true; why = 'potted a colour'; }
      else if (t === 'colour' && (obj.length > 1 || (obj.length && obj[0] !== fh))) { foul = true; why = 'potted the wrong ball'; }
      else if (t !== 'red' && t !== 'colour' && obj.some(b => b.key !== t)) { foul = true; why = 'potted the wrong ball'; }
    }
    if (foul) {
      const onV = t === 'red' ? 1 : t === 'colour' ? (fh && fh.kind === 'colour' ? fh.v : 0) : SNK[t];
      const pen = Math.max(4, onV, fh ? val(fh) : 0, ...obj.map(val));
      F.scores[opp] += pen;
      if (t === 'black') return snookerEnd(F, `Foul on the black — ${pen} to ${nm(opp)}`, nm);
      for (const b of obj) if (b.kind === 'colour') respot(F, b);
      const was = t; switchTurn(F);
      F.target = redsLeft(F) ? 'red' : (was === 'colour' || was === 'red') ? 'yellow' : was;
      if (cuePot) giveBallInHand(F, 'D'); else F.ballInHand = false;
      F.msg = `Foul (${why}) — ${pen} to ${nm(opp)}`; return F;
    }
    F.ballInHand = false;
    if (obj.length) {
      const pts = obj.reduce((s, b) => s + val(b), 0);
      F.scores[me] += pts; F.brk += pts; F.hiBreak[me] = Math.max(F.hiBreak[me], F.brk);
      if (t === 'red') F.target = 'colour';
      else if (t === 'colour') { respot(F, obj[0]); F.target = redsLeft(F) ? 'red' : 'yellow'; }
      else { if (t === 'black') return snookerEnd(F, `${nm(me)} pots the black`, nm); F.target = SEQ[SEQ.indexOf(t) + 1]; }
      F.msg = `${nm(me)} +${pts} · break ${F.brk}`;
    } else {
      switchTurn(F);
      if (t === 'colour' || t === 'red') F.target = redsLeft(F) ? 'red' : 'yellow';
      F.msg = `${nm(F.cur)} to play`;
    }
    return F;
  }
  function snookerEnd(F, msg, nm) {
    const [a, b] = F.scores;
    if (a === b) {
      const bk = F.balls.find(x => x.key === 'black'); respot(F, bk); F.target = 'black';
      F.cur = F.n % 2; F.brk = 0; giveBallInHand(F, 'D');
      F.msg = `Level at ${a}–${b}: re-spotted black. ${nm(F.cur)} plays from the D`; return F;
    }
    return endFrame(F, a > b ? 0 : 1, `${msg}. Frame ${Math.max(a, b)}–${Math.min(a, b)}`);
  }
  function pointsRemaining(F) {
    const r = redsLeft(F), t = F.target;
    if (r || t === 'colour') return r * 8 + (t === 'colour' ? 7 : 0) + 27;
    return SEQ.slice(SEQ.indexOf(t)).reduce((s, k) => s + SNK[k], 0);
  }

  /* ---------- computer player ---------- */
  function pathClear(F, x1, y1, x2, y2, ign, rad) {
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy || 1e-9;
    for (const b of live(F)) {
      if (ign.includes(b)) continue;
      let u = ((b.x - x1) * dx + (b.y - y1) * dy) / l2; u = Math.max(0, Math.min(1, u));
      if (Math.hypot(x1 + u * dx - b.x, y1 + u * dy - b.y) < rad) return false;
    }
    return true;
  }
  function speedFor(T, d1, d2, cos) {
    const mg = T.mu_r * Phys.g;
    const vo = 1.4 * Math.sqrt(2 * mg * (d2 + 0.35)) + 0.25;      // object ball must arrive with pace
    const vc = vo / (cos * (1 + T.e_b) / 2);
    return Math.min(T.vmax * 0.75, Math.max(0.7, 1.4 * Math.sqrt(vc * vc + 2 * mg * d1)));
  }
  function bestShot(F, cx, cy) {
    const T = table(F.type), R = T.R, c = cueOf(F); let best = null;
    for (const t of legalTargets(F)) for (const p of T.pockets) {
      const [ax, ay] = p.aim, d2 = Math.hypot(ax - t.x, ay - t.y); if (d2 < 1e-3) continue;
      const ux = (ax - t.x) / d2, uy = (ay - t.y) / d2;
      if (!p.corner && Math.abs(uy) < 0.55) continue;
      const gx = t.x - ux * 2 * R, gy = t.y - uy * 2 * R, d1 = Math.hypot(gx - cx, gy - cy); if (d1 < 1e-3) continue;
      const vx = (gx - cx) / d1, vy = (gy - cy) / d1, cos = vx * ux + vy * uy; if (cos < 0.3) continue;
      if (!pathClear(F, cx, cy, gx, gy, [c, t], 2 * R - 0.001)) continue;
      if (!pathClear(F, t.x, t.y, ax, ay, [t, c], 2 * R - 0.001)) continue;
      let sc = cos * cos * cos / (d1 + 1.8 * d2 + 0.2);
      if (F.type === 'snooker') sc *= 1 + val(t) * 0.05;
      if (!best || sc > best.sc) best = { sc, ang: Math.atan2(vy, vx), V: speedFor(T, d1, d2, cos), b: cos > 0.97 ? -0.3 : 0.1, a: 0 };
    }
    return best;
  }
  function safety(F, cx, cy) {
    const T = table(F.type), c = cueOf(F); let pick = null, bd = 1e9;
    for (const t of legalTargets(F)) { const d = Math.hypot(t.x - cx, t.y - cy); if (d < bd && pathClear(F, cx, cy, t.x, t.y, [c, t], 2 * T.R - 0.001)) { bd = d; pick = t; } }
    if (!pick) { const ts = legalTargets(F); pick = ts[0]; if (!pick) return { ang: 0, V: 1, a: 0, b: 0 }; bd = Math.hypot(pick.x - cx, pick.y - cy); }
    return { ang: Math.atan2(pick.y - cy, pick.x - cx), V: Math.min(T.vmax * 0.5, 1.0 + bd * 0.9), a: 0, b: -0.1 };
  }
  function breakShot(F) {
    const T = table(F.type), c = cueOf(F);
    if (F.type === 'pool') { const G = geom('pool'); return { ang: Math.atan2(T.W / 2 - c.y, G.foot - c.x), V: T.vmax * 0.95, a: 0, b: 0.1 }; }
    const reds = F.balls.filter(b => b.kind === 'red' && !b.pot), back = reds.reduce((m, b) => b.x > m.x || (b.x === m.x && b.y > m.y) ? b : m);
    const side = reds.reduce((m, b) => (b.y > m.y ? b : m)), tx = side.x, ty = side.y + T.R * 1.85;
    return { ang: Math.atan2(ty - c.y, tx - c.x), V: 3.6, a: 0.25, b: 0.15 };
  }
  // returns {cx, cy, ang, V, a, b, elev}
  function cpuPlan(F, level, rng) {
    rng = rng || Math.random; const c = cueOf(F); let cx = c.x, cy = c.y;
    if (F.breakShot && F.type === 'snooker') { const G = geom('snooker'); cx = G.bx; cy = G.T.W / 2 + G.Dr * 0.55; c.x = cx; c.y = cy; }
    else if (F.ballInHand && !F.breakShot) {
      let bp = null, bs = -1;
      for (let k = 0; k < 90; k++) { const [x, y] = randomSpot(F, rng); if (!validSpot(F, x, y)) continue; const s = bestShot(F, x, y); if (s && s.sc > bs) { bs = s.sc; bp = [x, y]; } }
      if (bp) { cx = bp[0]; cy = bp[1]; }
    }
    c.x = cx; c.y = cy;
    const s = F.breakShot ? breakShot(F) : (bestShot(F, cx, cy) || safety(F, cx, cy));
    const z = () => (rng() + rng() + rng() - 1.5) * 1.41;
    const noise = NOISE[level] * Math.PI / 180 * z();
    return { cx, cy, ang: s.ang + noise, V: s.V * (1 + z() * 0.035 * (6 - level) / 5), a: s.a, b: s.b, elev: 0.02 };
  }

  /* ---------- running a shot ---------- */
  // shot: {cx, cy, ang, V, a, b, elev, seed}
  function beginShot(F, shot) {
    const T = table(F.type), c = cueOf(F);
    for (const b of F.balls) { b.vx = b.vy = b.wx = b.wy = b.wz = 0; b.moving = false; }
    if (shot.cx != null) { c.x = shot.cx; c.y = shot.cy; c.pot = false; }
    const r = Phys.strike(T, c, shot.ang, Math.min(T.vmax, Math.max(0.05, shot.V)), shot.a || 0, shot.b || 0, shot.elev || 0, rngFrom('s' + shot.seed));
    return { T, t: 0, done: false, rec: { first: null, potted: [], railAfter: false, breakRails: 0, rails: new Set(), miscue: r.miscue } };
  }
  function advanceShot(F, run, steps) {
    const c = cueOf(F), rec = run.rec, res = Phys.step(run.T, F.balls, steps);
    for (const e of res.events) {
      if (e.t === 'bb' && !rec.first) { if (e.a === c) rec.first = e.b; else if (e.b === c) rec.first = e.a; }
      else if (e.t === 'cush') { if (rec.first) rec.railAfter = true; if (e.b !== c) rec.rails.add(e.b.id); }
      else if (e.t === 'pot') rec.potted.push(e.b);
    }
    run.t += steps;
    if (!res.moving || run.t > 90000) { run.done = true; for (const b of F.balls) { b.vx = b.vy = b.wx = b.wy = b.wz = 0; b.moving = false; } rec.breakRails = rec.rails.size; }
    return res.events;
  }
  function playShotSync(F, shot, names) { const run = beginShot(F, shot); while (!run.done) advanceShot(F, run, 50); return resolve(F, run.rec, names); }

  /* ---------- tournament engine (deterministic; shared by offline and online) ---------- */
  const cpuLevel = (S, round) => Math.min(5, (S.cpu_level || 3) + round - 1);
  function mkMatch(S, round, slot, seat0, seat1, rng) {
    const m = { round, slot, seat0, seat1: seat1 || null, frame: serialize(newFrame(S.game, { reds: S.reds }, rng)) };
    if (!seat1) { m.cpu_level = cpuLevel(S, round); }
    return m;
  }
  function shuffle(a, rng) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function tStart(S, players, seed) {
    const rng = rngFrom(seed + ':start');
    const st = { round: 1, finished: false, champions: [], players: {}, order: players.map(p => p.id), seed };
    for (const p of players) st.players[p.id] = { nick: p.nick, out: 0, wins: 0 };
    let ms = [];
    if (S.mode === '1v1') ms = [mkMatch(S, 1, 0, players[0].id, players[1] ? players[1].id : null, rng)];
    else if (S.mode === 'ko') {
      const p = shuffle(st.order, rng); let size = 1; while (size < p.length) size *= 2;
      const k = size / 2, byes = size - p.length, pos = new Set(); for (let i = 0; i < byes; i++) pos.add(Math.floor(i * k / byes));
      const q = p.slice(), r0 = [];
      for (let i = 0; i < k; i++) r0.push(pos.has(i) ? { a: q.shift(), b: null, w: null, bye: true } : { a: q.shift(), b: q.shift(), w: null });
      st.bracket = [r0]; for (let n = k / 2; n >= 1; n /= 2) st.bracket.push(Array.from({ length: n }, () => ({ a: null, b: null, w: null })));
      r0.forEach((m, i) => { if (m.bye) m.w = m.a; });
      koFill(st);
      ms = koMatches(S, st, rng);
    } else ms = lmsMatches(S, st, rng);
    return { state: st, matches: ms };
  }
  function koFill(st) {
    const B = st.bracket;
    for (let r = 0; r + 1 < B.length; r++) B[r].forEach((m, i) => { if (m.w) { const n = B[r + 1][i >> 1]; if (i % 2) n.b = m.w; else n.a = m.w; } });
  }
  function koMatches(S, st, rng) {
    const B = st.bracket, r = st.round - 1;
    return B[r].map((m, i) => (m.a && m.b && !m.w) ? mkMatch(S, st.round, i, m.a, m.b, rng) : null).filter(Boolean);
  }
  function lmsMatches(S, st, rng) {
    const alive = st.order.filter(id => !st.players[id].out);
    if (S.mode === 'lms_cpu') return alive.map((id, i) => mkMatch(S, st.round, i, id, null, rng));
    const p = shuffle(alive, rng), ms = []; let slot = 0;
    while (p.length >= 2) ms.push(mkMatch(S, st.round, slot++, p.shift(), p.shift(), rng));
    if (p.length) ms.push(mkMatch(S, st.round, slot++, p.shift(), null, rng));
    return ms;
  }
  // done: matches of the finished round: [{slot, seat0, seat1, winner_seat}]
  function tNext(S, state, done) {
    const st = JSON.parse(JSON.stringify(state)), rng = rngFrom(st.seed + ':' + (st.round + 1));
    const win = m => m.winner_seat === 0 ? m.seat0 : m.seat1;     // null = the computer won
    const lose = m => m.winner_seat === 0 ? m.seat1 : m.seat0;
    for (const m of done) { const w = win(m); if (w && st.players[w]) st.players[w].wins++; }
    if (S.mode === '1v1') {
      st.last = done.map(m => ({ w: win(m) }));
      st.round++;
      const [a, b] = st.order;
      if (!b) return { state: st, matches: [mkMatch(S, st.round, 0, a, null, rng)] };       // vs computer
      return { state: st, matches: [mkMatch(S, st.round, 0, st.round % 2 ? a : b, st.round % 2 ? b : a, rng)] };
    }
    if (S.mode === 'ko') {
      const R = st.bracket[st.round - 1];
      for (const m of done) R[m.slot].w = win(m);
      koFill(st);
      const fin = st.bracket[st.bracket.length - 1][0];
      if (fin.w) { st.finished = true; st.champions = [fin.w]; return { state: st, matches: [] }; }
      st.round++;
      return { state: st, matches: koMatches(S, st, rng) };
    }
    for (const m of done) { const l = lose(m); if (l && st.players[l]) st.players[l].out = st.round; }
    const alive = st.order.filter(id => !st.players[id].out), solo = st.order.length === 1;
    if (!alive.length) { st.finished = true; st.champions = st.order.filter(id => st.players[id].out === st.round); return { state: st, matches: [] }; }
    if (alive.length === 1 && !solo) { st.finished = true; st.champions = alive; return { state: st, matches: [] }; }
    st.round++;
    return { state: st, matches: lmsMatches(S, st, rng) };
  }

  root.Game = { SEQ, SNK, LV, NOISE, table, geom, rngFrom, newFrame, serialize, deserialize, live, cueOf, groupOf, left, redsLeft, val,
    legalTargets, validSpot, giveBallInHand, respot, resolve, pointsRemaining, cpuPlan, bestShot, tStart, tNext, cpuLevel, beginShot, advanceShot, playShotSync };
  if (typeof module !== 'undefined') module.exports = root.Game;
})(typeof window !== 'undefined' ? window : globalThis);
