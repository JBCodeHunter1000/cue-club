/* 2BaD Cue Club — online backends.
   SupaNet: Supabase (anonymous sign-in + RPC functions in schema.sql + realtime).
   MockNet: same API inside one browser (localStorage + BroadcastChannel) — used for testing two "phones" as two tabs. */
(function (root) {
  const RPC_ERR = e => new Error((e && (e.message || e.error_description)) || String(e));

  function SupaNet(url, key) {
    const sb = root.supabase.createClient(url, key, { auth: { persistSession: true, storageKey: 'cue-auth', autoRefreshToken: true } });
    const api = { kind: 'supabase', uid: null };
    async function rpc(fn, args) { const { data, error } = await sb.rpc(fn, args); if (error) throw RPC_ERR(error); return data; }
    api.init = async () => {
      let { data: { session } } = await sb.auth.getSession();
      if (!session) {
        const { data, error } = await sb.auth.signInAnonymously();
        if (error) throw new Error('Could not sign in anonymously — is "Allow anonymous sign-ins" enabled in Supabase? (' + error.message + ')');
        session = data.session;
      }
      api.uid = session.user.id; return api.uid;
    };
    api.createRoom = (nick, s) => rpc('cue_create_room', { p_nick: nick, p_settings: s });
    api.joinRoom = (code, nick) => rpc('cue_join_room', { p_code: code, p_nick: nick });
    api.leaveLobby = id => rpc('cue_leave_lobby', { p_room: id });
    api.advance = (id, v, st, ms) => rpc('cue_advance', { p_room: id, p_version: v, p_state: st, p_matches: ms });
    api.submitShot = (mid, seq, shot, frame, w) => rpc('cue_submit_shot', { p_match: mid, p_seq: seq, p_shot: shot, p_frame: frame, p_winner_seat: w });
    api.concede = mid => rpc('cue_concede', { p_match: mid });
    api.claimTimeout = mid => rpc('cue_claim_timeout', { p_match: mid });
    api.load = async id => {
      const [r, p, m] = await Promise.all([
        sb.from('cue_rooms').select('*').eq('id', id).maybeSingle(),
        sb.from('cue_players').select('*').eq('room_id', id).order('seat'),
        sb.from('cue_matches').select('*').eq('room_id', id).order('round').order('slot')]);
      for (const x of [r, p, m]) if (x.error) throw RPC_ERR(x.error);
      if (!r.data) throw new Error('Room not found (or you are not in it)');
      return { room: r.data, players: p.data, matches: m.data };
    };
    api.subscribe = (id, cb) => {
      const ch = sb.channel('cue-' + id)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'cue_rooms', filter: 'id=eq.' + id }, cb)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'cue_players', filter: 'room_id=eq.' + id }, cb)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'cue_matches', filter: 'room_id=eq.' + id }, cb)
        .subscribe(st => { if (st === 'SUBSCRIBED') cb({ resubscribed: true }); });
      return () => sb.removeChannel(ch);
    };
    return api;
  }

  /* ---------- mock: one browser, many tabs ---------- */
  function MockNet() {
    const KEY = 'cueMockDB', bc = new BroadcastChannel('cueMock');
    const api = { kind: 'mock', uid: null }, subs = new Set();
    const db = () => JSON.parse(localStorage.getItem(KEY) || '{"rooms":[],"players":[],"matches":[]}');
    const save = (d, roomId) => { localStorage.setItem(KEY, JSON.stringify(d)); bc.postMessage(roomId); setTimeout(() => fire(roomId), 0); };
    const fire = rid => subs.forEach(s => s.id === rid && s.cb({}));
    bc.onmessage = e => fire(e.data);
    const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
    const err = m => { throw new Error(m); };
    const wait = () => new Promise(r => setTimeout(r, 40 + Math.random() * 60));
    const clean = n => { n = String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim(); if (n.length < 1 || n.length > 16) err('Nickname must be 1–16 characters'); return n; };
    const minP = m => ({ '1v1': 2, ko: 3, lms_cpu: 2, lms_h2h: 3 })[m] || 99;
    const member = (d, rid) => d.players.some(p => p.room_id === rid && p.user_id === api.uid);
    api.init = async () => { let u = sessionStorage.getItem('cueMockUid'); if (!u) { u = uuid(); sessionStorage.setItem('cueMockUid', u); } api.uid = u; return u; };
    api.createRoom = async (nick, s) => {
      await wait(); const d = db(), n = clean(nick), A = 'ABCDEFGHJKMNPQRSTUVWXYZ'; let code;
      do { code = Array.from({ length: 5 }, () => A[Math.random() * 23 | 0]).join(''); } while (d.rooms.some(r => r.code === code));
      const id = uuid();
      d.rooms.push({ id, code, host: api.uid, settings: { game: s.game, mode: s.mode, reds: s.reds || 15, cpu_level: Math.min(5, Math.max(1, s.cpu_level || 3)) }, status: 'lobby', state: {}, version: 0 });
      d.players.push({ room_id: id, user_id: api.uid, nickname: n, seat: 0 }); save(d, id); return id;
    };
    api.joinRoom = async (code, nick) => {
      await wait(); const d = db(), r = d.rooms.find(x => x.code === String(code).trim().toUpperCase()); if (!r) err('No room with that code');
      if (member(d, r.id)) return r.id;
      if (r.status !== 'lobby') err('That game has already started');
      const ps = d.players.filter(p => p.room_id === r.id); if (ps.length >= (r.settings.mode === '1v1' ? 2 : 16)) err('Room is full');
      const n = clean(nick); if (ps.some(p => p.nickname.toLowerCase() === n.toLowerCase())) err('Nickname already taken in this room');
      d.players.push({ room_id: r.id, user_id: api.uid, nickname: n, seat: ps.length }); r.version++; save(d, r.id); return r.id;
    };
    api.leaveLobby = async id => {
      await wait(); const d = db(), r = d.rooms.find(x => x.id === id); if (!r || r.status !== 'lobby') err('Can only leave before the game starts');
      if (r.host === api.uid) { d.rooms = d.rooms.filter(x => x.id !== id); d.players = d.players.filter(p => p.room_id !== id); }
      else { d.players = d.players.filter(p => !(p.room_id === id && p.user_id === api.uid)); r.version++; }
      save(d, id);
    };
    api.advance = async (id, v, st, ms) => {
      await wait(); const d = db(), r = d.rooms.find(x => x.id === id); if (!r) err('Room not found'); if (!member(d, id)) err('Not in this room');
      if (r.version !== v) err('stale'); if (r.status === 'finished') err('Tournament finished');
      if (r.status === 'lobby') { if (r.host !== api.uid) err('Only the host can start'); if (d.players.filter(p => p.room_id === id).length < minP(r.settings.mode)) err('Not enough players yet'); }
      else if (d.matches.some(m => m.room_id === id && m.status === 'playing')) err('Matches still in progress');
      for (const m of ms) {
        if (!d.players.some(p => p.room_id === id && p.user_id === m.seat0) || (m.seat1 && !d.players.some(p => p.room_id === id && p.user_id === m.seat1))) err('Seat is not a player in this room');
        d.matches.push({ id: uuid(), room_id: id, round: m.round, slot: m.slot, seat0: m.seat0, seat1: m.seat1 || null, cpu_level: m.cpu_level || null, status: 'playing', winner_seat: null, frame: m.frame, seq: 0, last_shot: null, updated_at: new Date().toISOString() });
      }
      r.state = st; r.version++; r.status = st.finished ? 'finished' : 'playing'; save(d, id); return r.version;
    };
    api.submitShot = async (mid, seq, shot, frame, w) => {
      await wait(); const d = db(), m = d.matches.find(x => x.id === mid); if (!m) err('Match not found');
      if (m.status !== 'playing') err('Match is over'); if (m.seq !== seq) err('stale');
      const cur = m.frame.cur || 0, exp = cur === 1 ? (m.seat1 || m.seat0) : m.seat0; if (exp !== api.uid) err('Not your turn');
      Object.assign(m, { frame, last_shot: shot, seq: seq + 1, updated_at: new Date().toISOString(), status: w == null ? 'playing' : 'done', winner_seat: w == null ? null : w });
      save(d, m.room_id); return m.seq;
    };
    api.concede = async mid => {
      await wait(); const d = db(), m = d.matches.find(x => x.id === mid); if (!m || m.status !== 'playing') err('Match is not in progress');
      const s = m.seat0 === api.uid ? 0 : m.seat1 === api.uid ? 1 : err('You are not playing in this match');
      Object.assign(m, { status: 'done', winner_seat: 1 - s, seq: m.seq + 1, last_shot: { concede: s } }); save(d, m.room_id);
    };
    api.claimTimeout = async mid => {
      await wait(); const d = db(), m = d.matches.find(x => x.id === mid); if (!m || m.status !== 'playing') err('Match is not in progress');
      const cur = m.frame.cur || 0, idle = Date.now() - Date.parse(m.updated_at), opp = cur === 1 ? m.seat0 : m.seat1;
      if (!((api.uid === opp && idle > 180000) || idle > 600000)) err('Too early to claim');
      Object.assign(m, { status: 'done', winner_seat: 1 - cur, seq: m.seq + 1, last_shot: { timeout: cur } }); save(d, m.room_id);
    };
    api.load = async id => {
      const d = db(), room = d.rooms.find(r => r.id === id); if (!room || !member(d, id)) err('Room not found (or you are not in it)');
      return { room: JSON.parse(JSON.stringify(room)), players: d.players.filter(p => p.room_id === id).sort((a, b) => a.seat - b.seat), matches: d.matches.filter(m => m.room_id === id).sort((a, b) => a.round - b.round || a.slot - b.slot) };
    };
    api.subscribe = (id, cb) => { const s = { id, cb }; subs.add(s); return () => subs.delete(s); };
    return api;
  }

  root.CueNet = { SupaNet, MockNet };
})(window);
