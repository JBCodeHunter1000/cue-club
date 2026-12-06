/* 2BaD Cue Club — physics engine (SI units: metres, seconds, radians).
   Ball model: position, linear velocity and full 3-axis angular velocity.
   - sliding vs rolling cloth friction, rolling resistance, side-spin decay
   - ball–ball impacts with friction (cut-induced and spin-induced throw, spin transfer)
   - cushions struck at nose height above centre (spin changes off the rail, running/check side)
   - pockets built from cushion noses and angled jaws (knuckles can rattle a ball out)
   - cue strike with tip offset (top/back/side), squirt, elevation (swerve / massé), miscue
   Coordinates: x along the table length (baulk/head end at x=0), y across, z up.        */
(function (root) {
  const g = 9.81, DT = 1 / 1000;

  const SPECS = {
    pool:    { L: 2.54,  W: 1.27,  R: 0.028575, mu_s: 0.20, mu_r: 0.010, mu_sp: 0.012, e_b: 0.94, mu_b: 0.06, e_c: 0.80, mu_c: 0.18, hc: 1.27, corner: 0.116, middle: 0.132, jaw: 0.05, flare: 0.012, vmax: 12.0, squirt: 0.030 },
    snooker: { L: 3.569, W: 1.778, R: 0.02625,  mu_s: 0.20, mu_r: 0.009, mu_sp: 0.012, e_b: 0.93, mu_b: 0.06, e_c: 0.74, mu_c: 0.20, hc: 1.30, corner: 0.090, middle: 0.102, jaw: 0.045, flare: 0.008, vmax: 8.5, squirt: 0.020 }
  };

  function buildTable(type) {
    const s = Object.assign({ type }, SPECS[type]);
    const { L, W, jaw: J, flare: f } = s;
    const a = s.corner / Math.SQRT2, m = s.middle / 2;
    const seg = [];
    const S = (x1, y1, x2, y2, kind) => seg.push({ x1, y1, x2, y2, kind });
    // straight cushions
    S(a, 0, L / 2 - m, 0, 'c'); S(L / 2 + m, 0, L - a, 0, 'c');
    S(a, W, L / 2 - m, W, 'c'); S(L / 2 + m, W, L - a, W, 'c');
    S(0, a, 0, W - a, 'c'); S(L, a, L, W - a, 'c');
    const pockets = [];
    // corner pockets: jaws run parallel to the diagonal into the pocket
    for (const [cx, cy] of [[0, 0], [L, 0], [0, W], [L, W]]) {
      const sx = cx ? -1 : 1, sy = cy ? -1 : 1, P = (u, v) => [cx + sx * u, cy + sy * v];
      const n1 = P(a, 0), j1 = P(a - J, -J), n2 = P(0, a), j2 = P(-J, a - J);
      S(...n1, ...j1, 'j'); S(...n2, ...j2, 'j');
      const lim = a - J;
      pockets.push({
        corner: true, x: cx - sx * J * 0.55, y: cy - sy * J * 0.55, r: s.corner * 0.62,
        aim: P(a * 0.42, a * 0.42), poly: [n1, j1, P(-J * 1.25, -J * 1.25), j2, n2],
        fall: b => sx * (b.x - cx) + sy * (b.y - cy) < lim
      });
    }
    // middle pockets: short jaws, slightly flared
    for (const cy of [0, W]) {
      const sy = cy ? -1 : 1, P = (x, v) => [x, cy - sy * v];
      const n1 = [L / 2 - m, cy], j1 = P(L / 2 - m - f, J), n2 = [L / 2 + m, cy], j2 = P(L / 2 + m + f, J);
      S(...n1, ...j1, 'j'); S(...n2, ...j2, 'j');
      pockets.push({
        corner: false, x: L / 2, y: cy - sy * J * 0.75, r: s.middle * 0.56,
        aim: [L / 2, cy + sy * 0.004], poly: [n1, j1, P(L / 2, J * 1.45), j2, n2],
        fall: b => sy * (cy - b.y) > s.R * 0.85 && Math.abs(b.x - L / 2) < m + f + s.R
      });
    }
    s.seg = seg; s.pockets = pockets;
    return s;
  }

  function mkBall(x, y, o) { return Object.assign({ x, y, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0, pot: false, moving: false }, o); }

  /* ---------- cue strike ---------- */
  // ang: direction on table; V: desired horizontal speed (m/s); a: side (-1..1, + = shooter's right);
  // b: height (-1..1, + = top); elev: cue elevation (rad). Returns {miscue}
  function strike(T, ball, ang, V, a, b, elev, rnd) {
    rnd = rnd || Math.random;
    const R = T.R; let miscue = false;
    const off = Math.hypot(a, b);
    if (off > 0.62) { miscue = true; V *= 0.25 + 0.2 * rnd(); ang += (rnd() - 0.5) * 0.25; a *= 0.3; b *= 0.3; }
    ang -= a * T.squirt;                                     // squirt: side pushes cue ball off line
    const ce = Math.cos(elev), se = Math.sin(elev);
    const u = [ce * Math.cos(ang), ce * Math.sin(ang), -se];   // cue direction (into ball)
    const sv = [-Math.sin(ang), Math.cos(ang), 0];            // shooter's right
    const up = cross(u, sv);                                   // tilted "up" across the tip face
    const k = Math.sqrt(Math.max(0, 1 - a * a - b * b));
    const P = [0, 1, 2].map(i => R * (a * sv[i] + b * up[i] - k * u[i]));
    const Jm = V / ce;                                         // impulse / mass
    const w = cross(P, u).map(c => c * 2.5 / (R * R) * Jm);
    ball.vx = u[0] * Jm; ball.vy = u[1] * Jm;                   // vertical part goes into the cloth
    ball.wx = w[0]; ball.wy = w[1]; ball.wz = w[2]; ball.moving = true;
    return { miscue };
  }

  /* ---------- simulation ---------- */
  function cross(p, q) { return [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]; }

  function cloth(T, b, dt) {
    const R = T.R;
    let ux = b.vx - R * b.wy, uy = b.vy + R * b.wx, us = Math.hypot(ux, uy);
    let t = dt;
    if (us > 1e-4) {                                           // sliding
      const ax = -T.mu_s * g * ux / us, ay = -T.mu_s * g * uy / us;
      const ts = Math.min(dt, us / (3.5 * T.mu_s * g));
      b.vx += ax * ts; b.vy += ay * ts;
      b.wx += ay * 2.5 / R * ts; b.wy += -ax * 2.5 / R * ts;
      t = dt - ts;
      if (t > 0) { b.wx = -b.vy / R; b.wy = b.vx / R; }        // slip gone → natural roll
    }
    if (t > 0) {                                               // rolling
      const v = Math.hypot(b.vx, b.vy);
      if (v > 0) { const nv = Math.max(0, v - T.mu_r * g * t); b.vx *= nv / v; b.vy *= nv / v; }
      b.wx = -b.vy / R; b.wy = b.vx / R;
    }
    const dw = 5 * T.mu_sp * g / (2 * R) * dt;
    b.wz = Math.abs(b.wz) <= dw ? 0 : b.wz - Math.sign(b.wz) * dw;
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.rot) spinOrient(b, dt);
    const v = Math.hypot(b.vx, b.vy);
    ux = b.vx - R * b.wy; uy = b.vy + R * b.wx;
    if (v < 0.004 && Math.hypot(ux, uy) < 0.004 && Math.abs(b.wz) < 0.4) { b.vx = b.vy = b.wx = b.wy = b.wz = 0; b.moving = false; }
  }

  // orientation for drawing numbers/stripes: 3x3 rotation matrix rows
  function spinOrient(b, dt) {
    const wx = b.wx * dt, wy = b.wy * dt, wz = b.wz * dt, th = Math.hypot(wx, wy, wz);
    if (th < 1e-9) return;
    const kx = wx / th, ky = wy / th, kz = wz / th, c = Math.cos(th), s = Math.sin(th), C = 1 - c;
    const Rm = [[c + kx * kx * C, kx * ky * C - kz * s, kx * kz * C + ky * s],
                [ky * kx * C + kz * s, c + ky * ky * C, ky * kz * C - kx * s],
                [kz * kx * C - ky * s, kz * ky * C + kx * s, c + kz * kz * C]];
    const o = b.rot, n = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) n[i][j] = Rm[i][0] * o[0][j] + Rm[i][1] * o[1][j] + Rm[i][2] * o[2][j];
    b.rot = n;
  }

  function ballBall(T, A, B, ev) {
    const R = T.R, dx = B.x - A.x, dy = B.y - A.y, d2 = dx * dx + dy * dy, m2 = 4 * R * R;
    if (d2 >= m2 || d2 < 1e-12) return;
    const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, ov = (2 * R - d) / 2;
    A.x -= nx * ov; A.y -= ny * ov; B.x += nx * ov; B.y += ny * ov;
    const vn = (A.vx - B.vx) * nx + (A.vy - B.vy) * ny;
    if (vn <= 0) return;
    const Jn = (1 + T.e_b) * vn / 2;                           // per unit mass
    A.vx -= Jn * nx; A.vy -= Jn * ny; B.vx += Jn * nx; B.vy += Jn * ny;
    // friction at the contact (throw + spin transfer)
    const n = [nx, ny, 0], ra = [R * nx, R * ny, 0], rb = [-R * nx, -R * ny, 0];
    const ca = cross([A.wx, A.wy, A.wz], ra), cb = cross([B.wx, B.wy, B.wz], rb);
    const s = [A.vx + ca[0] - B.vx - cb[0], A.vy + ca[1] - B.vy - cb[1], ca[2] - cb[2]];
    const sn = s[0] * nx + s[1] * ny, st = [s[0] - sn * nx, s[1] - sn * ny, s[2]], sm = Math.hypot(...st);
    if (sm > 1e-6) {
      const Jt = Math.min(T.mu_b * Jn, sm / 7), t = st.map(c => c / sm);
      A.vx -= Jt * t[0]; A.vy -= Jt * t[1]; B.vx += Jt * t[0]; B.vy += Jt * t[1];
      const ta = cross(ra, t.map(c => -Jt * c)), tb = cross(rb, t.map(c => Jt * c));
      const k = 2.5 / (R * R);
      A.wx += ta[0] * k; A.wy += ta[1] * k; A.wz += ta[2] * k;
      B.wx += tb[0] * k; B.wy += tb[1] * k; B.wz += tb[2] * k;
    }
    A.moving = B.moving = true;
    ev.push({ t: 'bb', a: A, b: B, j: Jn });
  }

  function ballSeg(T, b, sg, ev) {
    const R = T.R, ex = sg.x2 - sg.x1, ey = sg.y2 - sg.y1, l2 = ex * ex + ey * ey;
    let u = ((b.x - sg.x1) * ex + (b.y - sg.y1) * ey) / l2; u = u < 0 ? 0 : u > 1 ? 1 : u;
    const px = sg.x1 + u * ex, py = sg.y1 + u * ey, dx = b.x - px, dy = b.y - py, d2 = dx * dx + dy * dy;
    if (d2 >= R * R || d2 < 1e-14) return;
    const d = Math.sqrt(d2), Nx = dx / d, Ny = dy / d;
    b.x = px + Nx * R; b.y = py + Ny * R;
    const vn = b.vx * Nx + b.vy * Ny;
    if (vn >= 0) return;
    const Jn = -(1 + T.e_c) * vn;
    b.vx += Jn * Nx; b.vy += Jn * Ny;
    // contact on the cushion nose, above the ball's centre
    const sphi = Math.min(0.6, T.hc - 1), cphi = Math.sqrt(1 - sphi * sphi);
    const r = [-R * cphi * Nx, -R * cphi * Ny, R * sphi], nc = [cphi * Nx, cphi * Ny, -sphi];
    const cw = cross([b.wx, b.wy, b.wz], r);
    const s = [b.vx + cw[0], b.vy + cw[1], cw[2]], sn = s[0] * nc[0] + s[1] * nc[1] + s[2] * nc[2];
    const st = [s[0] - sn * nc[0], s[1] - sn * nc[1], s[2] - sn * nc[2]], sm = Math.hypot(...st);
    if (sm > 1e-6) {
      const Jt = Math.min(T.mu_c * Jn, sm / 3.5), t = st.map(c => c / sm);
      b.vx -= Jt * t[0]; b.vy -= Jt * t[1];
      const tq = cross(r, t.map(c => -Jt * c)), k = 2.5 / (R * R);
      b.wx += tq[0] * k; b.wy += tq[1] * k; b.wz += tq[2] * k;
    }
    ev.push({ t: 'cush', b, j: Jn, jaw: sg.kind === 'j' });
  }

  // advance the whole table by `steps` fixed steps; returns {moving, events}
  function step(T, balls, steps) {
    const ev = [];
    const live = balls.filter(b => !b.pot);
    for (let n = 0; n < steps; n++) {
      let any = false;
      for (const b of live) if (b.moving && !b.pot) { cloth(T, b, DT); any = true; }
      if (!any) break;
      for (let i = 0; i < live.length; i++) {
        const A = live[i]; if (A.pot) continue;
        for (let j = i + 1; j < live.length; j++) {
          const B = live[j]; if (B.pot || (!A.moving && !B.moving)) continue;
          ballBall(T, A, B, ev);
        }
      }
      for (const b of live) {
        if (b.pot || !b.moving) continue;
        if (b.x < 0.15 || b.x > T.L - 0.15 || b.y < 0.15 || b.y > T.W - 0.15)
          for (const sg of T.seg) ballSeg(T, b, sg, ev);
        for (const p of T.pockets) if (p.fall(b)) { b.pot = true; b.moving = false; b.vx = b.vy = b.wx = b.wy = b.wz = 0; b.potIn = T.pockets.indexOf(p); ev.push({ t: 'pot', b, p }); break; }
        if (!b.pot && (b.x < -0.2 || b.x > T.L + 0.2 || b.y < -0.2 || b.y > T.W + 0.2)) { b.pot = true; b.moving = false; ev.push({ t: 'pot', b }); }
      }
    }
    return { moving: live.some(b => b.moving && !b.pot), events: ev };
  }

  root.Phys = { SPECS, buildTable, mkBall, strike, step, DT, g };
  if (typeof module !== 'undefined') module.exports = root.Phys;
})(typeof window !== 'undefined' ? window : globalThis);
