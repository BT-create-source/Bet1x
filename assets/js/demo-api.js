/**
 * Client-side Demo API layer for the standalone UI showcase branch (`ui-demo`).
 *
 * Intercepts `fetch('api/...')` calls in the browser and serves realistic demo
 * responses backed by `localStorage` so every game and page works without a
 * server, database, `.env` keys, or authentication setup.
 */
(function () {
  'use strict';

  const nativeFetch = window.fetch.bind(window);

  const KEYS = {
    USER: 'bet1x_current_user',
    TOKEN: 'bet1x_auth_token',
    WALLET: 'bet1x_demo_wallet',
    TX: 'bet1x_transactions',
    HIST: 'bet1x_demo_history',
    CHAT: 'bet1x_local_chat_messages',
    LOGGED_OUT: 'bet1x_demo_logged_out',
    ASTRO: 'bet1x_demo_astro',
    AVIATOR: 'bet1x_demo_aviator',
    COLOR: 'bet1x_demo_color',
    MINES: 'bet1x_demo_mines',
    CROAD: 'bet1x_demo_croad',
    TOWER: 'bet1x_demo_tower',
    TP: 'bet1x_demo_tp',
    ORIG_SEED: 'bet1x_demo_orig_seed',
    ORIG_ROUNDS: 'bet1x_demo_orig_rounds',
  };

  const DEFAULT_BAL = 99999999;
  const MIN_DEMO_FLOOR = 1000000;
  const BAL_VERSION_KEY = 'bet1x_demo_bal_v2';
  const DEMO_USERNAME = 'DemoPlayer';

  // ---------------------------------------------------------------------------
  // Utilities & Wallet / Session state
  // ---------------------------------------------------------------------------
  const nowMs = () => Date.now();
  const round2 = (n) => Math.floor(Number(n || 0) * 100 + 1e-7) / 100;
  const moneyRound = (n) => Math.round(Number(n || 0) * 100) / 100;

  function randHex(bytes) {
    const a = new Uint8Array(bytes);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function lsGet(k, fallback) {
    try {
      const raw = localStorage.getItem(k);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function lsSet(k, val) {
    try { localStorage.setItem(k, JSON.stringify(val)); } catch (e) {}
  }

  function ensureDemoSession() {
    if (localStorage.getItem(KEYS.LOGGED_OUT) === '1') return;
    let user = lsGet(KEYS.USER, null);
    if (!user || !user.username) {
      user = { username: DEMO_USERNAME, email: 'demo@bet1x.local', phone: '9999999999', role: 'player' };
      lsSet(KEYS.USER, user);
    }
    if (!localStorage.getItem(KEYS.TOKEN)) {
      localStorage.setItem(KEYS.TOKEN, 'demo-token-' + user.username);
    }
    if (localStorage.getItem(BAL_VERSION_KEY) !== '1' || localStorage.getItem(KEYS.WALLET) === null) {
      localStorage.setItem(BAL_VERSION_KEY, '1');
      localStorage.setItem(KEYS.WALLET, DEFAULT_BAL.toFixed(2));
    }
    const existingBal = parseFloat(localStorage.getItem(KEYS.WALLET));
    if (!Number.isFinite(existingBal) || existingBal < MIN_DEMO_FLOOR) {
      localStorage.setItem(KEYS.WALLET, DEFAULT_BAL.toFixed(2));
    }
  }

  function currentUser() {
    if (localStorage.getItem(KEYS.LOGGED_OUT) === '1') return null;
    ensureDemoSession();
    return lsGet(KEYS.USER, null);
  }

  function getBal() {
    const v = parseFloat(localStorage.getItem(KEYS.WALLET));
    if (!Number.isFinite(v) || v < MIN_DEMO_FLOOR) {
      return setBal(DEFAULT_BAL);
    }
    return moneyRound(v);
  }

  function setBal(v) {
    const clean = Math.max(0, moneyRound(v));
    localStorage.setItem(KEYS.WALLET, clean.toFixed(2));
    const u = lsGet(KEYS.USER, null);
    if (u) { u.wallet_balance = clean; lsSet(KEYS.USER, u); }
    if (typeof window.bet1xSetWallet === 'function') window.bet1xSetWallet(clean);
    return clean;
  }

  function recordTx(type, amount, details) {
    const list = lsGet(KEYS.TX, []);
    list.unshift({
      id: 'TX_' + randHex(4).toUpperCase(),
      user: (currentUser() && currentUser().username) || DEMO_USERNAME,
      type,
      amount: moneyRound(amount),
      details,
      status: 'Completed',
      timestamp: new Date().toLocaleString(),
      created_at: new Date().toISOString(),
    });
    lsSet(KEYS.TX, list.slice(0, 100));
  }

  function debitBal(amt, reason) {
    const a = moneyRound(amt);
    if (!(a > 0)) return null;
    let cur = getBal();
    if (cur < a + MIN_DEMO_FLOOR) {
      cur = setBal(DEFAULT_BAL + a);
    }
    const next = setBal(cur - a);
    if (reason) recordTx('Withdrawal', a, reason);
    return next;
  }

  function creditBal(amt, reason) {
    const a = round2(amt);
    if (a <= 0) return getBal();
    const next = setBal(getBal() + a);
    if (reason) recordTx('Deposit', a, reason);
    return next;
  }

  function jsonRes(obj, status) {
    return new Response(JSON.stringify(obj), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  async function parseBody(init) {
    if (!init || !init.body) return {};
    const b = init.body;
    if (typeof b === 'string') {
      const s = b.trim();
      if (s.startsWith('{') || s.startsWith('[')) {
        try { return JSON.parse(s); } catch (e) {}
      }
      const p = new URLSearchParams(s);
      const out = {};
      p.forEach((v, k) => { out[k] = v; });
      return out;
    }
    if (b instanceof URLSearchParams) {
      const out = {};
      b.forEach((v, k) => { out[k] = v; });
      return out;
    }
    if (b instanceof FormData) {
      const out = {};
      b.forEach((v, k) => { out[k] = v; });
      return out;
    }
    return {};
  }

  // ---------------------------------------------------------------------------
  // WebCrypto HMAC-SHA256 RNG + Synchronous Fallback
  // ---------------------------------------------------------------------------
  async function sha256Hex(str) {
    if (window.crypto && window.crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return (h >>> 0).toString(16).padStart(64, '0');
  }

  async function hmacBytes(key, msg) {
    if (window.crypto && window.crypto.subtle) {
      const enc = new TextEncoder();
      const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
    }
    const out = new Uint8Array(32);
    let seed = 0x9e3779b9;
    const combined = key + '|' + msg;
    for (let i = 0; i < combined.length; i++) seed = Math.imul(seed ^ combined.charCodeAt(i), 2246822519);
    for (let i = 0; i < 32; i++) {
      seed = Math.imul(seed ^ (seed >>> 13), 3266489917);
      out[i] = (seed >>> ((i % 4) * 8)) & 255;
    }
    return out;
  }

  class DemoRng {
    constructor(serverSeed, clientSeed, nonce, cursorStart) {
      this.serverSeed = serverSeed;
      this.clientSeed = clientSeed;
      this.nonce = nonce;
      this.idx = cursorStart || 0;
      this.pool = [];
    }
    async ensure(count) {
      while (this.pool.length < count) {
        const c = Math.floor(this.pool.length / 8);
        const h = await hmacBytes(this.serverSeed, this.clientSeed + ':' + this.nonce + ':' + c);
        for (let i = 0; i < 32; i += 4) {
          this.pool.push(h[i] / 256 + h[i + 1] / 65536 + h[i + 2] / 16777216 + h[i + 3] / 4294967296);
        }
      }
    }
    async float() {
      await this.ensure(this.idx + 1);
      return this.pool[this.idx++];
    }
    async int(n) {
      return Math.floor((await this.float()) * n);
    }
    async shuffle(arr) {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = await this.int(i + 1);
        const t = a[i]; a[i] = a[j]; a[j] = t;
      }
      return a;
    }
  }

  async function hmacUnit(serverSeed, message) {
    const h = await hmacBytes(serverSeed, message);
    return h[0] / 256 + h[1] / 65536 + h[2] / 16777216 + h[3] / 4294967296;
  }

  // ---------------------------------------------------------------------------
  // Originals Engine (all 12 games)
  // ---------------------------------------------------------------------------
  const ORIG_CAT = {
    dice:        { label: 'Dice',         rtp: 0.99,   multi: false, rtp_fixed: false },
    coinflip:    { label: 'Coinflip',     rtp: 0.99,   multi: true,  rtp_fixed: false },
    wheel:       { label: 'Wheel',        rtp: 0.97,   multi: false, rtp_fixed: false },
    plinko:      { label: 'Plinko',       rtp: 0.99,   multi: false, rtp_fixed: false },
    keno:        { label: 'Keno',         rtp: 0.98,   multi: false, rtp_fixed: false },
    roulette:    { label: 'Roulette',     rtp: 36 / 37,multi: false, rtp_fixed: true  },
    baccarat:    { label: 'Baccarat',     rtp: 0.9894, multi: false, rtp_fixed: true  },
    dragontiger: { label: 'Dragon Tiger', rtp: 25 / 26,multi: false, rtp_fixed: true  },
    andarbahar:  { label: 'Andar Bahar',  rtp: 0.97,   multi: false, rtp_fixed: false },
    slots:       { label: 'Slots',        rtp: 0.96,   multi: false, rtp_fixed: false },
    blackjack:   { label: 'Blackjack',    rtp: 0.995,  multi: true,  rtp_fixed: true  },
    matka:       { label: 'Matka',        rtp: 0.95,   multi: false, rtp_fixed: false },
  };

  function origChoose(n, k) {
    if (k < 0 || k > n) return 0;
    let r = 1;
    for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
    return r;
  }

  function origScaleToRtp(probs, shape, rtp, cap = 1000, dp = 2) {
    const f = Math.pow(10, dp);
    const build = (k) => shape.map((s) => (s <= 0 ? 0 : Math.min(cap, Math.floor(s * k * f + 1e-9) / f)));
    const ev = (m) => m.reduce((acc, v, i) => acc + probs[i] * v, 0);
    let lo = 0, hi = 1;
    while (ev(build(hi)) < rtp && hi < 1e12) hi *= 2;
    for (let it = 0; it < 120; it++) {
      const mid = (lo + hi) / 2;
      if (ev(build(mid)) <= rtp) lo = mid; else hi = mid;
    }
    const out = build(lo);
    const groups = {};
    shape.forEach((s, i) => {
      if (s > 0) {
        const key = String(Math.round(s * 1e9));
        (groups[key] = groups[key] || []).push(i);
      }
    });
    const ordered = Object.values(groups).sort((a, b) => {
      const pa = a.reduce((s, i) => s + probs[i], 0);
      const pb = b.reduce((s, i) => s + probs[i], 0);
      return pb - pa;
    });
    const step = 1 / f;
    let cur = ev(out);
    for (let round = 0; round < 500; round++) {
      let moved = false;
      for (const idx of ordered) {
        const gp = idx.reduce((s, i) => s + probs[i], 0);
        if (out[idx[0]] + step > cap + 1e-9) continue;
        if (cur + gp * step <= rtp + 1e-12) {
          idx.forEach((i) => { out[i] = Number((out[i] + step).toFixed(dp)); });
          cur += gp * step;
          moved = true;
        }
      }
      if (!moved) break;
    }
    return out;
  }

  function origCard(idx) {
    const r = Math.floor(idx / 4) + 1;
    const s = idx % 4;
    const ranks = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    return { r, s, c: ranks[r] + 'SHDC'[s] };
  }

  const origCache = {};

  function wheelTable(risk, n, rtp) {
    const k = `w|${risk}|${n}|${rtp}`;
    if (origCache[k]) return origCache[k];
    const base = {
      low: [1.5, 1.2, 1.2, 1.2, 0, 1.5, 1.2, 1.2, 1.2, 0],
      medium: [5, 0, 1.5, 0, 2, 0, 1.5, 0, 3, 0],
      high: [10, 0, 0, 0, 0, 2, 0, 0, 0, 0],
    }[risk];
    const shape = [];
    for (let i = 0; i < n; i++) shape.push(base[i % 10]);
    if (n >= 20) {
      if (risk === 'low') shape[0] = 2;
      if (risk === 'medium') shape[0] = n === 30 ? 15 : 10;
      if (risk === 'high') shape[0] = n === 30 ? 45 : 25;
    }
    return (origCache[k] = origScaleToRtp(Array(n).fill(1 / n), shape, rtp, 1000, 2));
  }

  function plinkoTable(risk, rows, rtp) {
    const k = `p|${risk}|${rows}|${rtp}`;
    if (origCache[k]) return origCache[k];
    const [centre, top8, top16, steep] = {
      low: [0.5, 5.6, 16, 3.0],
      medium: [0.4, 13, 110, 6.0],
      high: [0.2, 29, 1000, 10.0],
    }[risk];
    const top = top8 * Math.pow(top16 / top8, (rows - 8) / 8);
    const half = rows / 2;
    const shape = [];
    const probs = [];
    const denom = Math.pow(2, rows);
    for (let i = 0; i <= rows; i++) {
      shape.push(centre + (top - centre) * Math.pow(Math.abs(i - half) / half, steep));
      probs.push(origChoose(rows, i) / denom);
    }
    return (origCache[k] = origScaleToRtp(probs, shape, rtp, 1000, 2));
  }

  function kenoTable(n, rtp) {
    const k = `k|${n}|${rtp}`;
    if (origCache[k]) return origCache[k];
    const total = origChoose(40, 10);
    const minHits = { 1: 1, 2: 1, 3: 2, 4: 2, 5: 2, 6: 3, 7: 3, 8: 3, 9: 4, 10: 4 }[n];
    const probs = [], shape = [];
    for (let h = 0; h <= n; h++) {
      const ph = (origChoose(n, h) * origChoose(40 - n, 10 - h)) / total;
      probs.push(ph);
      shape.push(h < minHits || ph <= 0 ? 0 : Math.pow(ph, -0.6));
    }
    return (origCache[k] = origScaleToRtp(probs, shape, rtp, 1000, 2));
  }

  const ROULETTE_REDS = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
  function rouletteCover(type, value) {
    const v = String(value == null ? '' : value).trim();
    if (type === 'straight') return [parseInt(v, 10)];
    if (type === 'red') return ROULETTE_REDS;
    if (type === 'black') return Array.from({ length: 36 }, (_, i) => i + 1).filter((n) => !ROULETTE_REDS.includes(n));
    if (type === 'odd') return Array.from({ length: 18 }, (_, i) => 2 * i + 1);
    if (type === 'even') return Array.from({ length: 18 }, (_, i) => 2 * i + 2);
    if (type === 'low') return Array.from({ length: 18 }, (_, i) => i + 1);
    if (type === 'high') return Array.from({ length: 18 }, (_, i) => i + 19);
    if (type === 'dozen') {
      const d = parseInt(v, 10);
      return Array.from({ length: 12 }, (_, i) => 12 * (d - 1) + i + 1);
    }
    if (type === 'column') {
      const c = parseInt(v, 10);
      return Array.from({ length: 36 }, (_, i) => i + 1).filter((n) => ((n - 1) % 3) + 1 === c);
    }
    if (type === 'street') {
      const r = parseInt(v, 10);
      return [3 * r - 2, 3 * r - 1, 3 * r];
    }
    if (type === 'line') {
      const r = parseInt(v, 10);
      return Array.from({ length: 6 }, (_, i) => 3 * r - 2 + i);
    }
    if (type === 'split') return v.split('-').map((x) => parseInt(x, 10));
    if (type === 'corner') {
      const a = parseInt(v, 10);
      return [a, a + 1, a + 3, a + 4];
    }
    return [];
  }

  const AB_BUCKETS = {
    '1-5': [1, 5], '6-10': [6, 10], '11-15': [11, 15], '16-25': [16, 25],
    '26-30': [26, 30], '31-35': [31, 35], '36-40': [36, 40], '41-49': [41, 49],
  };

  function abPays(rtp) {
    const k = `ab|${rtp}`;
    if (origCache[k]) return origCache[k];
    const p = {};
    let andar = 0, bahar = 0;
    for (let i = 1; i <= 49; i++) {
      p[i] = (origChoose(48, i - 1) / origChoose(51, i - 1)) * (3 / (52 - i));
      if (i % 2 === 1) andar += p[i]; else bahar += p[i];
    }
    const pay = (prob) => Math.floor((rtp / prob) * 100 + 1e-9) / 100;
    const cards = {};
    for (const [bk, [lo, hi]] of Object.entries(AB_BUCKETS)) {
      let s = 0;
      for (let i = lo; i <= hi; i++) s += p[i];
      cards[bk] = { prob: s, pays: pay(s) };
    }
    return (origCache[k] = { andar: { prob: andar, pays: pay(andar) }, bahar: { prob: bahar, pays: pay(bahar) }, cards });
  }

  const MATKA_MARKETS = ['Kalyan', 'Worli Mumbai', 'Milan Night', 'Rajdhani Night', 'Main Mumbai'];
  const matkaSort = (arr) => arr.slice().sort((a, b) => (a === 0 ? 10 : a) - (b === 0 ? 10 : b));
  const matkaPay = (prob, rtp) => Math.floor((rtp / prob) * 100 + 1e-9) / 100;

  const SLOTS_WEIGHTS = { ten: 24.6, jack: 22, queen: 20, king: 14, gem: 7, crown: 4.5, seven: 2.5, wild: 1.8, scatter: 3.6 };
  const SLOTS_SHAPE = { ten: [1, 3, 8], jack: [1.2, 3.5, 10], queen: [1.5, 4, 12], king: [2, 6, 20], gem: [4, 12, 50], crown: [6, 20, 100], seven: [10, 40, 250], wild: [15, 60, 500] };
  const SLOTS_LINES = [
    [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2],
    [0, 0, 1, 2, 2], [2, 2, 1, 0, 0], [1, 0, 0, 0, 1], [1, 2, 2, 2, 1], [0, 1, 1, 1, 0],
  ];

  function slotsTable(rtp) {
    const k = `sl|${rtp}`;
    if (origCache[k]) return origCache[k];
    const total = Object.values(SLOTS_WEIGHTS).reduce((a, b) => a + b, 0);
    const p = {};
    for (const [s, w] of Object.entries(SLOTS_WEIGHTS)) p[s] = w / total;
    const pw = p.wild;
    const outcomes = [[Math.pow(pw, 5), 'wild', 5, 5]];
    for (let w = 0; w <= 4; w++) {
      for (const [sym, px] of Object.entries(p)) {
        if (sym === 'wild') continue;
        const base = Math.pow(pw, w) * px;
        if (sym === 'scatter') { outcomes.push([base, 'scatter', 0, w]); continue; }
        const q = px + pw, rest = 5 - w - 1;
        for (let j = 0; j <= rest; j++) {
          const pj = j < rest ? Math.pow(q, j) * (1 - q) : Math.pow(q, j);
          outcomes.push([base * pj, sym, w + 1 + j, w]);
        }
      }
    }
    let trig = 0;
    for (let m = 3; m <= 15; m++) trig += origChoose(15, m) * Math.pow(p.scatter, m) * Math.pow(1 - p.scatter, 15 - m);
    const payFor = (tbl, sym, count) => (sym === 'scatter' || count < 3 ? 0 : tbl[sym][count - 3]);
    const build = (f) => {
      const t = {};
      for (const [sym, v] of Object.entries(SLOTS_SHAPE)) t[sym] = v.map((x) => Math.floor(x * f * 100 + 1e-9) / 100);
      return t;
    };
    const rtpOf = (tbl) => {
      let e = 0;
      for (const [prob, sym, c, w] of outcomes) e += prob * Math.max(payFor(tbl, sym, c), payFor(tbl, 'wild', w));
      return e * (1 + 15 * trig);
    };
    let lo = 0, hi = 1;
    while (rtpOf(build(hi)) < rtp) hi *= 2;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (rtpOf(build(mid)) <= rtp) lo = mid; else hi = mid;
    }
    return (origCache[k] = build(lo));
  }

  function origInfo(game, rtp) {
    if (game === 'dice') return { rtp, min_chance: 2, max_chance: 98 };
    if (game === 'coinflip') {
      const ladder = [];
      for (let s = 1; s <= 10; s++) ladder.push(Math.floor(rtp * Math.pow(2, s) * 100 + 1e-9) / 100);
      return { rtp, ladder };
    }
    if (game === 'wheel') {
      const tables = {};
      for (const r of ['low', 'medium', 'high']) { tables[r] = {}; for (const n of [10, 20, 30]) tables[r][n] = wheelTable(r, n, rtp); }
      return { rtp, tables };
    }
    if (game === 'plinko') {
      const tables = {};
      for (const r of ['low', 'medium', 'high']) { tables[r] = {}; for (let n = 8; n <= 16; n++) tables[r][n] = plinkoTable(r, n, rtp); }
      return { rtp, tables };
    }
    if (game === 'keno') {
      const tables = {};
      for (let n = 1; n <= 10; n++) tables[n] = kenoTable(n, rtp);
      return { rtp, board: 40, drawn: 10, tables };
    }
    if (game === 'roulette') return { rtp, reds: ROULETTE_REDS };
    if (game === 'baccarat') return { rtp, pays: { player: 2.0, banker: 1.95, tie: 9.0, player_pair: 12.0, banker_pair: 12.0 } };
    if (game === 'dragontiger') return { pays: { dragon: 2.0, tiger: 2.0, tie: 12.0 }, tie_main_return: 0.5, rtp_by_bet: { dragon: 25 / 26, tiger: 25 / 26, tie: 12 / 13 } };
    if (game === 'andarbahar') return { rtp, pays: abPays(rtp) };
    if (game === 'slots') return { rtp, paytable: slotsTable(rtp), lines: SLOTS_LINES, free_spins: 5, free_multiplier: 3 };
    if (game === 'blackjack') return { rtp, rules: { dealer_stands: 'all 17s', blackjack_pays: '3:2', insurance: '2:1', splits: 1 } };
    if (game === 'matka') {
      return {
        rtp, markets: MATKA_MARKETS,
        pays: {
          single: matkaPay(0.1, rtp), jodi: matkaPay(0.01, rtp), oddeven: matkaPay(0.5, rtp),
          panna_single: matkaPay(0.006, rtp), panna_double: matkaPay(0.003, rtp), panna_triple: matkaPay(0.001, rtp),
        },
      };
    }
    return {};
  }

  async function ensureOrigSeed() {
    let s = lsGet(KEYS.ORIG_SEED, null);
    if (!s || !s.server_seed) {
      const server_seed = randHex(32);
      s = {
        server_seed,
        server_seed_hash: await sha256Hex(server_seed),
        client_seed: randHex(8),
        nonce: 0,
        previous: null,
      };
      lsSet(KEYS.ORIG_SEED, s);
    }
    return s;
  }

  function seedPublicView(s) {
    return {
      server_seed_hash: s.server_seed_hash,
      client_seed: s.client_seed,
      nonce: s.nonce,
      previous: s.previous || null,
    };
  }

  function origClock() {
    const now = nowMs();
    const cycle = 30000;
    const start = Math.floor(now / cycle) * cycle;
    return {
      round_id: Math.floor(start / cycle),
      server_time: now,
      phase: 'betting',
      betting_opens_at: start,
      betting_closes_at: start + cycle,
      next_round_at: start + cycle,
      phase_ends_at: start + cycle,
    };
  }

  // Blackjack helpers
  const bjRank = (code) => code.slice(0, -1);
  const bjVal = (code) => { const r = bjRank(code); return r === 'A' ? 1 : (['10', 'J', 'Q', 'K'].includes(r) ? 10 : parseInt(r, 10)); };
  function bjTotal(cards) {
    let t = 0, aces = 0;
    for (const c of cards) { const v = bjVal(c); t += v; if (v === 1) aces++; }
    return aces && t + 10 <= 21 ? [t + 10, true] : [t, false];
  }
  const bjIsBj = (cards, fromSplit) => !fromSplit && cards.length === 2 && bjTotal(cards)[0] === 21;
  function bjActions(s) {
    if (s.phase === 'insurance') return ['insurance', 'no_insurance'];
    if (s.phase !== 'player') return [];
    const h = s.hands[s.active];
    const a = ['hit', 'stand'];
    if (h.cards.length === 2 && !h.aces_split) a.push('double');
    if (s.hands.length === 1 && h.cards.length === 2 && bjRank(h.cards[0]) === bjRank(h.cards[1])) a.push('split');
    return a;
  }
  function bjPublic(s) {
    const done = s.phase === 'done';
    return {
      phase: s.phase, active: s.active,
      hands: s.hands.map((h) => {
        const [t, soft] = bjTotal(h.cards);
        return { cards: h.cards, total: t, soft, bet: h.bet, doubled: !!h.doubled, done: !!h.done, outcome: h.outcome || null, payout: h.payout != null ? h.payout : null };
      }),
      dealer: done ? s.dealer : [s.dealer[0], '??'],
      dealer_total: done ? bjTotal(s.dealer)[0] : bjTotal([s.dealer[0]])[0],
      insurance: s.insurance, insurance_payout: s.insurance_payout != null ? s.insurance_payout : null,
      actions: bjActions(s),
    };
  }
  async function bjSettle(s, rng, dealerPlays) {
    const anyLive = s.hands.some((h) => bjTotal(h.cards)[0] <= 21);
    const single = s.hands.length === 1;
    if (dealerPlays && anyLive && !(single && bjIsBj(s.hands[0].cards, false))) {
      while (bjTotal(s.dealer)[0] < 17) s.dealer.push(origCard(await rng.int(52)).c);
    }
    const dTotal = bjTotal(s.dealer)[0], dBj = bjIsBj(s.dealer, false);
    s.hands.forEach((h) => {
      const t = bjTotal(h.cards)[0], pBj = bjIsBj(h.cards, !!h.from_split);
      let o, m;
      if (t > 21) { o = 'bust'; m = 0; }
      else if (pBj && !dBj) { o = 'blackjack'; m = 2.5; }
      else if (dBj && !pBj) { o = 'lose'; m = 0; }
      else if (pBj && dBj) { o = 'push'; m = 1; }
      else if (dTotal > 21 || t > dTotal) { o = 'win'; m = 2; }
      else if (t === dTotal) { o = 'push'; m = 1; }
      else { o = 'lose'; m = 0; }
      h.outcome = o;
      h.payout = round2(h.bet * m);
      h.done = true;
    });
    s.phase = 'done';
    return s;
  }
  async function bjAfterPeek(s, rng) {
    const dBj = bjIsBj(s.dealer, false), pBj = bjIsBj(s.hands[0].cards, false);
    const up = bjVal(s.dealer[0]);
    if (s.insurance !== null) s.insurance_payout = dBj ? s.insurance * 3 : 0;
    if ((up === 1 || up === 10) && dBj) return bjSettle(s, rng, false);
    if (pBj) return bjSettle(s, rng, false);
    s.phase = 'player';
    return s;
  }

  async function runOrigPlay(game, body, seed) {
    const meta = ORIG_CAT[game];
    const rtp = meta.rtp;
    const rng = new DemoRng(seed.server_seed, seed.client_seed, seed.nonce, 0);
    let stake = 0, params = {}, status = 'settled', payout = 0, result = {}, state = null;

    const readChips = () => {
      const raw = Array.isArray(body.bets) ? body.bets : [];
      let sum = 0;
      const clean = raw.map((b) => {
        const a = round2(b.amount);
        sum += a;
        return { type: String(b.type || '').toLowerCase(), value: String(b.value == null ? '' : b.value), amount: a };
      }).filter((b) => b.amount > 0);
      return [clean, round2(sum)];
    };

    if (game === 'dice') {
      stake = round2(body.bet_amount);
      const chance = Math.max(2, Math.min(98, Number(body.chance || 50)));
      const dir = body.direction === 'under' ? 'under' : 'over';
      const roll = Math.floor((await rng.float()) * 10000) / 100;
      const win = dir === 'under' ? roll < chance - 1e-9 : roll >= 100 - chance - 1e-9;
      const mult = Math.floor((rtp * 100 / chance) * 10000 + 1e-9) / 10000;
      payout = win ? round2(stake * mult) : 0;
      params = { chance, direction: dir };
      result = { roll, win, multiplier: mult, target: dir === 'under' ? chance : Number((100 - chance).toFixed(2)) };
    } else if (game === 'wheel') {
      stake = round2(body.bet_amount);
      const risk = ['low', 'medium', 'high'].includes(body.risk) ? body.risk : 'medium';
      const segments = [10, 20, 30].includes(+body.segments) ? +body.segments : 10;
      const idx = await rng.int(segments);
      const mult = wheelTable(risk, segments, rtp)[idx];
      payout = round2(stake * mult);
      params = { risk, segments };
      result = { index: idx, multiplier: mult, position_degrees: (idx / segments) * 360 + 5 };
    } else if (game === 'plinko') {
      stake = round2(body.bet_amount);
      const risk = ['low', 'medium', 'high'].includes(body.risk) ? body.risk : 'medium';
      const rows = Math.max(8, Math.min(16, parseInt(body.rows || 16, 10)));
      const path = [];
      let bucket = 0;
      for (let i = 0; i < rows; i++) {
        const r = (await rng.float()) >= 0.5 ? 1 : 0;
        path.push(r);
        bucket += r;
      }
      const mult = plinkoTable(risk, rows, rtp)[bucket];
      payout = round2(stake * mult);
      params = { risk, rows };
      result = { path, bucket, multiplier: mult };
    } else if (game === 'keno') {
      stake = round2(body.bet_amount);
      const picks = (Array.isArray(body.picks) ? body.picks : []).map(Number).filter((n) => n >= 1 && n <= 40);
      const board = Array.from({ length: 40 }, (_, i) => i + 1);
      const drawn = [];
      for (let i = 0; i < 10; i++) {
        const j = await rng.int(board.length);
        drawn.push(board.splice(j, 1)[0]);
      }
      const hits = picks.filter((n) => drawn.includes(n));
      const mult = kenoTable(picks.length, rtp)[hits.length];
      payout = round2(stake * mult);
      params = { picks };
      result = { drawn, hits, multiplier: mult };
    } else if (game === 'roulette') {
      const [chips, sum] = readChips();
      stake = sum;
      const n = await rng.int(37);
      const winning = [];
      chips.forEach((b, i) => {
        const cov = rouletteCover(b.type, b.value);
        if (cov.includes(n)) { payout += b.amount * (36 / cov.length); winning.push(i); }
      });
      payout = round2(payout);
      params = { bets: chips };
      result = { number: n, color: n === 0 ? 'green' : (ROULETTE_REDS.includes(n) ? 'red' : 'black'), winning_bets: winning };
    } else if (game === 'dragontiger') {
      const [chips, sum] = readChips();
      stake = sum;
      const d = origCard(await rng.int(52)), t = origCard(await rng.int(52));
      const winner = d.r > t.r ? 'dragon' : (d.r < t.r ? 'tiger' : 'tie');
      const pays = { dragon: 2, tiger: 2, tie: 12 };
      chips.forEach((b) => {
        if (b.type === winner) payout += b.amount * pays[winner];
        else if (winner === 'tie' && b.type !== 'tie') payout += b.amount * 0.5;
      });
      payout = round2(payout);
      params = { bets: chips };
      result = { dragon: d.c, tiger: t.c, dragon_rank: d.r, tiger_rank: t.r, winner };
    } else if (game === 'baccarat') {
      const [chips, sum] = readChips();
      stake = sum;
      const draw = async () => origCard(await rng.int(52));
      const val = (c) => (c.r >= 10 ? 0 : c.r);
      const tot = (cs) => cs.reduce((a, c) => a + val(c), 0) % 10;
      const pc = [await draw(), null], bc = [await draw(), null];
      pc[1] = await draw(); bc[1] = await draw();
      let pt = tot(pc), bt = tot(bc);
      if (pt < 8 && bt < 8) {
        let p3 = null;
        if (pt <= 5) { const c = await draw(); pc.push(c); p3 = val(c); }
        const bDraws = p3 === null ? bt <= 5 : (bt <= 2 || (bt === 3 && p3 !== 8) || (bt === 4 && p3 >= 2 && p3 <= 7) || (bt === 5 && p3 >= 4 && p3 <= 7) || (bt === 6 && (p3 === 6 || p3 === 7)));
        if (bDraws) bc.push(await draw());
        pt = tot(pc); bt = tot(bc);
      }
      const winner = pt > bt ? 'player' : (bt > pt ? 'banker' : 'tie');
      const pPair = pc[0].r === pc[1].r, bPair = bc[0].r === bc[1].r;
      chips.forEach((b) => {
        if (b.type === 'player' || b.type === 'banker') {
          if (winner === 'tie') payout += b.amount;
          else if (winner === b.type) payout += b.amount * (b.type === 'player' ? 2.0 : 1.95);
        } else if (b.type === 'tie' && winner === 'tie') payout += b.amount * 9;
        else if (b.type === 'player_pair' && pPair) payout += b.amount * 12;
        else if (b.type === 'banker_pair' && bPair) payout += b.amount * 12;
      });
      payout = round2(payout);
      params = { bets: chips };
      result = { player: pc.map((c) => c.c), banker: bc.map((c) => c.c), player_total: pt, banker_total: bt, winner, player_pair: pPair, banker_pair: bPair };
    } else if (game === 'andarbahar') {
      const [chips, sum] = readChips();
      stake = sum;
      const deck = await rng.shuffle(Array.from({ length: 52 }, (_, i) => i));
      const joker = origCard(deck[0]);
      const andar = [], bahar = [];
      let pos = 0, winner = 'andar';
      for (let k = 1; k < 52; k++) {
        const c = origCard(deck[k]);
        pos++;
        if (pos % 2 === 1) andar.push(c.c); else bahar.push(c.c);
        if (c.r === joker.r) { winner = pos % 2 === 1 ? 'andar' : 'bahar'; break; }
      }
      const pays = abPays(rtp);
      chips.forEach((b) => {
        if (b.type === winner) payout += b.amount * pays[winner].pays;
        if (b.type === 'cards' && AB_BUCKETS[b.value]) {
          const [lo, hi] = AB_BUCKETS[b.value];
          if (pos >= lo && pos <= hi) payout += b.amount * pays.cards[b.value].pays;
        }
      });
      payout = round2(payout);
      params = { bets: chips };
      result = { joker: joker.c, andar, bahar, winner, cards_dealt: pos };
    } else if (game === 'matka') {
      const [chips, sum] = readChips();
      stake = sum;
      const open = [await rng.int(10), await rng.int(10), await rng.int(10)];
      const close = [await rng.int(10), await rng.int(10), await rng.int(10)];
      const openPanna = matkaSort(open).join(''), closePanna = matkaSort(close).join('');
      const openAnk = (open[0] + open[1] + open[2]) % 10;
      const closeAnk = (close[0] + close[1] + close[2]) % 10;
      const jodi = String(openAnk) + String(closeAnk);
      const winning = [];
      chips.forEach((b, i) => {
        let win = false, prob = 1;
        if (b.type === 'single') { win = parseInt(b.value, 10) === openAnk; prob = 0.1; }
        else if (b.type === 'jodi') { win = b.value === jodi; prob = 0.01; }
        else if (b.type === 'oddeven') { win = (openAnk % 2 === 1) === (b.value === 'odd'); prob = 0.5; }
        else if (b.type === 'panna') {
          win = b.value === openPanna;
          const u = new Set(b.value.split('')).size;
          prob = u === 1 ? 0.001 : (u === 2 ? 0.003 : 0.006);
        }
        if (win) { payout += b.amount * matkaPay(prob, rtp); winning.push(i); }
      });
      payout = round2(payout);
      const market = MATKA_MARKETS.includes(body.market) ? body.market : MATKA_MARKETS[0];
      params = { bets: chips, market };
      result = { market, open_panna: openPanna, close_panna: closePanna, open_ank: openAnk, close_ank: closeAnk, jodi, display: `${openPanna}-${jodi}-${closePanna}`, winning_bets: winning };
    } else if (game === 'slots') {
      stake = round2(body.bet_amount);
      const table = slotsTable(rtp);
      const totalW = Object.values(SLOTS_WEIGHTS).reduce((a, b) => a + b, 0);
      const spinGrid = async () => {
        const g = [];
        for (let c = 0; c < 5; c++) {
          g[c] = [];
          for (let r = 0; r < 3; r++) {
            let x = (await rng.float()) * totalW;
            let chosen = 'ten';
            for (const [sym, wt] of Object.entries(SLOTS_WEIGHTS)) {
              if (x < wt) { chosen = sym; break; }
              x -= wt;
            }
            g[c][r] = chosen;
          }
        }
        return g;
      };
      const evalGrid = (g) => {
        let lineWin = 0; const wins = [];
        const pay = (sym, cnt) => (sym === 'scatter' || cnt < 3 ? 0 : table[sym][cnt - 3]);
        SLOTS_LINES.forEach((rows, li) => {
          const cells = rows.map((r, c) => g[c][r]);
          let w = 0;
          while (w < 5 && cells[w] === 'wild') w++;
          let sym = 'wild', cnt = 5;
          if (w < 5) {
            sym = cells[w]; cnt = w + 1;
            if (sym !== 'scatter') while (cnt < 5 && (cells[cnt] === sym || cells[cnt] === 'wild')) cnt++;
          }
          const pSym = pay(sym, cnt), pWild = pay('wild', w), best = Math.max(pSym, pWild);
          if (best > 0) {
            const useWild = pWild >= pSym && w >= 3;
            wins.push({ line: li, symbol: useWild ? 'wild' : sym, count: useWild ? w : cnt, pays: best });
            lineWin += best;
          }
        });
        let scatters = 0;
        g.forEach((col) => col.forEach((s) => { if (s === 'scatter') scatters++; }));
        return { lineWin, wins, scatters };
      };
      const lineBet = stake / 10;
      const grid = await spinGrid();
      const ev = evalGrid(grid);
      payout = ev.lineWin * lineBet;
      const free = [];
      if (ev.scatters >= 3) {
        for (let i = 0; i < 5; i++) {
          const g = await spinGrid();
          const e = evalGrid(g);
          const win = round2(e.lineWin * lineBet * 3);
          payout += win;
          free.push({ grid: g, wins: e.wins, win });
        }
      }
      payout = round2(payout);
      result = { grid, wins: ev.wins, scatters: ev.scatters, base_win: round2(ev.lineWin * lineBet), free_spins: free };
    } else if (game === 'coinflip') {
      stake = round2(body.bet_amount);
      const call = body.side === 'tails' ? 'tails' : 'heads';
      const side = (await rng.float()) < 0.5 ? 'heads' : 'tails';
      const win = side === call;
      const flips = [{ call, side, win }];
      const mult = win ? Math.floor(rtp * 2 * 100 + 1e-9) / 100 : 0;
      const nextMult = Math.floor(rtp * 4 * 100 + 1e-9) / 100;
      status = win ? 'open' : 'settled';
      payout = 0;
      params = { side: call };
      state = { flips, cursor: rng.idx, step: 0 };
      result = { flips, streak: win ? 1 : 0, multiplier: mult, next_multiplier: nextMult, max_streak: 10, ended: win ? undefined : 'lost' };
    } else if (game === 'blackjack') {
      stake = round2(body.bet_amount);
      const p1 = origCard(await rng.int(52)).c, d1 = origCard(await rng.int(52)).c;
      const p2 = origCard(await rng.int(52)).c, d2 = origCard(await rng.int(52)).c;
      let s = { hands: [{ cards: [p1, p2], bet: stake, done: false }], active: 0, dealer: [d1, d2], phase: 'player', insurance: null };
      if (bjVal(d1) === 1) s.phase = 'insurance';
      else s = await bjAfterPeek(s, rng);
      status = s.phase === 'done' ? 'settled' : 'open';
      if (status === 'settled') payout = s.hands.reduce((a, h) => a + (h.payout || 0), s.insurance_payout || 0);
      state = { bj: s, cursor: rng.idx, step: 0 };
      result = bjPublic(s);
    }

    return { stake, params, status, payout: Math.min(1000000, round2(payout)), result, state, cursor: rng.idx };
  }

  async function runOrigAction(game, round, action, body, seed) {
    const meta = ORIG_CAT[game];
    const rtp = meta.rtp;
    const st = round._state;
    const rng = new DemoRng(round._server_seed, round.client_seed, round.nonce, st.cursor || 0);
    let extra = 0, status = 'settled', payout = 0, result = {};

    if (game === 'coinflip') {
      const flips = st.flips || [];
      let streak = flips.filter((f) => f.win).length;
      if (action === 'cashout') {
        const mult = Math.floor(rtp * Math.pow(2, streak) * 100 + 1e-9) / 100;
        payout = round2(round.bet * mult);
        result = { flips, streak, multiplier: mult, ended: 'cashout', next_multiplier: null, max_streak: 10 };
      } else {
        const call = body.side === 'tails' ? 'tails' : 'heads';
        const side = (await rng.float()) < 0.5 ? 'heads' : 'tails';
        const win = side === call;
        flips.push({ call, side, win });
        if (win) streak++;
        const mult = win ? Math.floor(rtp * Math.pow(2, streak) * 100 + 1e-9) / 100 : 0;
        const nextMult = Math.floor(rtp * Math.pow(2, streak + 1) * 100 + 1e-9) / 100;
        if (!win) {
          status = 'settled'; payout = 0;
          result = { flips, streak, multiplier: 0, next_multiplier: nextMult, max_streak: 10, ended: 'lost' };
        } else if (streak >= 10) {
          status = 'settled'; payout = round2(round.bet * mult);
          result = { flips, streak, multiplier: mult, next_multiplier: null, max_streak: 10, ended: 'max_streak' };
        } else {
          status = 'open';
          result = { flips, streak, multiplier: mult, next_multiplier: nextMult, max_streak: 10 };
        }
      }
      st.flips = flips;
      st.cursor = rng.idx;
      st.step = (st.step || 0) + 1;
    } else if (game === 'blackjack') {
      let s = st.bj;
      if (action === 'insurance' || action === 'no_insurance') {
        if (action === 'insurance') { extra = round2(s.hands[0].bet / 2); s.insurance = extra; }
        s = await bjAfterPeek(s, rng);
      } else {
        const h = s.hands[s.active];
        if (action === 'hit') {
          h.cards.push(origCard(await rng.int(52)).c);
          if (bjTotal(h.cards)[0] >= 21) h.done = true;
        } else if (action === 'stand') {
          h.done = true;
        } else if (action === 'double') {
          extra = h.bet;
          h.bet = round2(h.bet * 2);
          h.doubled = true;
          h.cards.push(origCard(await rng.int(52)).c);
          h.done = true;
        } else if (action === 'split') {
          extra = h.bet;
          const aces = bjRank(h.cards[0]) === 'A';
          const a = { cards: [h.cards[0], origCard(await rng.int(52)).c], bet: h.bet, from_split: true, aces_split: aces, done: aces };
          const b = { cards: [h.cards[1], origCard(await rng.int(52)).c], bet: h.bet, from_split: true, aces_split: aces, done: aces };
          if (!aces && bjTotal(a.cards)[0] === 21) a.done = true;
          if (!aces && bjTotal(b.cards)[0] === 21) b.done = true;
          s.hands = [a, b];
          s.active = 0;
        }
        const nextIdx = s.hands.findIndex((x) => !x.done);
        if (nextIdx >= 0) { s.active = nextIdx; s.phase = 'player'; }
        else s = await bjSettle(s, rng, true);
      }
      st.bj = s;
      st.cursor = rng.idx;
      st.step = (st.step || 0) + 1;
      status = s.phase === 'done' ? 'settled' : 'open';
      if (status === 'settled') payout = s.hands.reduce((a, h) => a + (h.payout || 0), s.insurance_payout || 0);
      result = bjPublic(s);
    }
    return { extra, status, payout: Math.min(1000000, round2(payout)), result, state: st };
  }

  async function handleOriginals(path, method, body) {
    const sub = path.replace(/^api\/originals\/?/, '');
    const clock = origClock();
    const seed = await ensureOrigSeed();
    const store = lsGet(KEYS.ORIG_ROUNDS, {});

    if (sub === 'clock') return jsonRes({ ok: true, clock });
    if (sub === 'catalogue') {
      return jsonRes({
        ok: true,
        games: Object.entries(ORIG_CAT).map(([k, v]) => ({ key: k, label: v.label, enabled: true, rtp: v.rtp, page: k + '.html' })),
      });
    }
    if (sub === 'seed') return jsonRes({ ok: true, seed: seedPublicView(seed) });
    if (sub === 'seed/rotate' && method === 'POST') {
      const prev = { server_seed: seed.server_seed, server_seed_hash: seed.server_seed_hash, client_seed: seed.client_seed, last_nonce: seed.nonce };
      // Reveal server seed on settled rounds created with old seed
      Object.values(store).forEach((arr) => arr.forEach((r) => {
        if (r.status === 'settled' && r.server_seed_hash === seed.server_seed_hash) r.server_seed = r._server_seed;
      }));
      lsSet(KEYS.ORIG_ROUNDS, store);
      const nextServer = randHex(32);
      const updated = {
        server_seed: nextServer,
        server_seed_hash: await sha256Hex(nextServer),
        client_seed: (body.client_seed && String(body.client_seed).trim()) || randHex(8),
        nonce: 0,
        previous: prev,
      };
      lsSet(KEYS.ORIG_SEED, updated);
      return jsonRes({ ok: true, seed: seedPublicView(updated) });
    }

    const parts = sub.split('/');
    const game = parts[0];
    const ep = parts[1];
    if (!ORIG_CAT[game]) return jsonRes({ ok: false, error: 'Unknown game.' }, 404);
    const meta = ORIG_CAT[game];
    const pubRounds = { clock, current: { round_id: clock.round_id, server_seed_hash: seed.server_seed_hash }, history: [] };

    if (ep === 'public') return jsonRes({ ok: true, clock, public_rounds: pubRounds });

    const gameList = store[game] || [];
    const stripPrivate = (r) => {
      const c = Object.assign({}, r);
      delete c._state; delete c._server_seed;
      return c;
    };

    if (ep === 'state') {
      const openRow = gameList.find((r) => r.status === 'open') || null;
      const recent = gameList.filter((r) => r.status === 'settled').slice(0, 20).map(stripPrivate);
      return jsonRes({
        ok: true, clock, game, label: meta.label,
        config: { enabled: true, rtp: meta.rtp, rtp_fixed: meta.rtp_fixed, min_bet: 1, max_bet: 10000, max_win: 1000000 },
        signed_in: true, public_rounds: pubRounds, pending: [],
        open_round: openRow ? Object.assign(stripPrivate(openRow), { step: openRow._state ? openRow._state.step || 0 : 0 }) : null,
        recent, seed: seedPublicView(seed), balance: getBal(), info: origInfo(game, meta.rtp),
      });
    }

    if (ep === 'play' && method === 'POST') {
      if (meta.multi && gameList.some((r) => r.status === 'open')) {
        return jsonRes({ ok: false, code: 'round_open', error: 'Finish your current round first.' }, 409);
      }
      const resPlay = await runOrigPlay(game, body, seed);
      if (!(resPlay.stake >= 1 && resPlay.stake <= 10000)) {
        return jsonRes({ ok: false, error: 'Bet must be between ₹1 and ₹10,000.' }, 400);
      }
      if (debitBal(resPlay.stake, `${meta.label} Bet`) === null) {
        return jsonRes({ ok: false, code: 'insufficient_balance', error: 'Insufficient demo balance. Top up in Cashier or reset demo.' }, 400);
      }
      const nonce = seed.nonce;
      seed.nonce += 1;
      lsSet(KEYS.ORIG_SEED, seed);

      if (resPlay.status === 'settled' && resPlay.payout > 0) {
        creditBal(resPlay.payout, `${meta.label} Win`);
      }
      const round = {
        round_ref: 'OR' + randHex(7).toUpperCase(),
        game, status: resPlay.status,
        bet: resPlay.stake, payout: resPlay.payout,
        multiplier: resPlay.stake > 0 ? Number((resPlay.payout / resPlay.stake).toFixed(6)) : 0,
        params: resPlay.params, result: resPlay.result,
        server_seed_hash: seed.server_seed_hash, client_seed: seed.client_seed, nonce,
        created_at: new Date().toISOString(),
        step: resPlay.state ? resPlay.state.step || 0 : 0,
        _state: resPlay.state, _server_seed: seed.server_seed,
      };
      gameList.unshift(round);
      store[game] = gameList.slice(0, 30);
      lsSet(KEYS.ORIG_ROUNDS, store);
      return jsonRes({ ok: true, round: stripPrivate(round), balance: getBal(), replayed: false });
    }

    if (ep === 'action' && method === 'POST') {
      const idx = gameList.findIndex((r) => r.round_ref === body.round_ref && r.status === 'open');
      if (idx === -1) return jsonRes({ ok: false, code: 'round_closed', error: 'This round is already finished.' }, 409);
      const round = gameList[idx];
      const actRes = await runOrigAction(game, round, String(body.action || '').toLowerCase(), body, seed);
      if (actRes.extra > 0) {
        if (debitBal(actRes.extra, `${meta.label} (${body.action})`) === null) {
          return jsonRes({ ok: false, code: 'insufficient_balance', error: 'Insufficient demo balance.' }, 400);
        }
        round.bet = round2(round.bet + actRes.extra);
      }
      round.status = actRes.status;
      round.payout = actRes.payout;
      round.multiplier = round.bet > 0 ? Number((round.payout / round.bet).toFixed(6)) : 0;
      round.result = actRes.result;
      round._state = actRes.state;
      round.step = actRes.state ? actRes.state.step || 0 : 0;
      if (round.status === 'settled' && round.payout > 0) {
        creditBal(round.payout, `${meta.label} Win`);
      }
      store[game] = gameList;
      lsSet(KEYS.ORIG_ROUNDS, store);
      return jsonRes({ ok: true, round: stripPrivate(round), balance: getBal() });
    }

    return jsonRes({ ok: false, error: 'Unknown Originals endpoint.' }, 404);
  }

  // ---------------------------------------------------------------------------
  // Chicken Road
  // ---------------------------------------------------------------------------
  const CR_DIFFS = {
    easy: { label: 'Easy', min_risk: 0.08, ladder: [1.01,1.03,1.06,1.10,1.15,1.19,1.24,1.30,1.35,1.42,1.48,1.56,1.65,1.75,1.85,1.98,2.12,2.28,2.47,2.70,2.96,3.28,3.70,4.11,4.64,5.39,6.50,8.36,12.08,23.24] },
    medium: { label: 'Medium', min_risk: 0, ladder: [1.08,1.21,1.37,1.56,1.78,2.05,2.37,2.77,3.24,3.85,4.62,5.61,6.91,8.64,10.99,14.29,18.96,25.82,36.27,52.97,80.91,132.45,239.08,510.86,1566.05] },
    hard: { label: 'Hard', min_risk: 0, ladder: [1.18,1.46,1.83,2.31,2.95,3.82,5.02,6.66,9.04,12.52,17.74,25.80,38.71,60.21,97.34,165.07,296.07,568.38,1183.30,2738.10,7569.80,30279.20] },
    hardcore: { label: 'Hardcore', min_risk: 0, ladder: [1.44,2.21,3.45,5.53,9.09,15.30,26.78,48.70,92.54,185.08,391.25,894.29,2235.72,6096.15,19507.68,78030.72,429168.96,3608855.25] },
  };
  const CR_RTP = 0.955;
  function crHitChance(diff, n) {
    const d = CR_DIFFS[diff];
    const prev = n <= 1 ? CR_RTP : d.ladder[n - 2];
    return Math.max(d.min_risk, 1 - prev / d.ladder[n - 1]);
  }
  function crConfig() {
    return {
      enabled: true, rtp: CR_RTP, max_win: 1000000, min_bet: 1, max_bet: 10000,
      difficulties: Object.entries(CR_DIFFS).map(([key, d]) => ({
        key, label: d.label, lanes: d.ladder.length, min_risk: d.min_risk, ladder: d.ladder, lane1_risk: Number(crHitChance(key, 1).toFixed(4)),
      })),
    };
  }
  function crPublic(s) {
    if (!s) return { status: 'idle', difficulty: 'easy', lanes: 30, bet_amount: 0, step: 0, multiplier: 1.0, next_multiplier: null, cashout_value: 0, payout: 0, fire_lane: null, seed_hash: null, server_seed: null, round_ref: null, balance: getBal() };
    const d = CR_DIFFS[s.difficulty] || CR_DIFFS.easy;
    const finished = s.status === 'busted' || s.status === 'cashed';
    const mult = s.step > 0 ? d.ladder[s.step - 1] : 1.0;
    const nextMult = s.status === 'active' && s.step < d.ladder.length ? d.ladder[s.step] : null;
    const cashVal = s.status === 'active' && s.step > 0 ? Math.min(1000000, round2(s.bet_amount * mult)) : 0;
    return {
      status: s.status, difficulty: s.difficulty, lanes: d.ladder.length, bet_amount: s.bet_amount,
      step: s.step, multiplier: mult, next_multiplier: nextMult, cashout_value: cashVal,
      payout: s.status === 'cashed' ? s.payout : 0, fire_lane: s.status === 'busted' ? s.step + 1 : null,
      seed_hash: s.seed_hash, server_seed: finished ? s.server_seed : null, round_ref: s.round_ref, balance: getBal(),
    };
  }

  async function handleChickenRoad(path, method, body) {
    const ep = path.replace(/^api\/chickenroad\/?/, '');
    const cfg = crConfig();
    if (ep === 'state') {
      return jsonRes({ ok: true, signed_in: true, config: cfg, state: crPublic(lsGet(KEYS.CROAD, null)) });
    }
    if (ep === 'live') {
      return jsonRes({
        ok: true, online: 18 + (Math.floor(nowMs() / 5000) % 9),
        wins: [{ player: 'r***9', amount: 480 }, { player: 'a***2', amount: 1250 }, { player: 'k***7', amount: 310 }],
      });
    }
    if (ep === 'start' && method === 'POST') {
      const diff = CR_DIFFS[body.difficulty] ? body.difficulty : 'easy';
      const bet = round2(body.bet_amount);
      if (!(bet >= 1 && bet <= 10000)) return jsonRes({ ok: false, error: 'Bet must be ₹1 – ₹10,000.' }, 400);
      if (debitBal(bet, `Chicken Road Bet — ${CR_DIFFS[diff].label}`) === null) {
        return jsonRes({ ok: false, error: 'Insufficient demo balance.' }, 400);
      }
      const seed = randHex(16);
      const lanes = CR_DIFFS[diff].ladder.length;
      let failStep = 0;
      for (let n = 1; n <= lanes; n++) {
        if ((await hmacUnit(seed, 'lane:' + n)) < crHitChance(diff, n)) { failStep = n; break; }
      }
      const s = {
        status: 'active', difficulty: diff, bet_amount: bet, step: 0, fail_step: failStep,
        server_seed: seed, seed_hash: await sha256Hex(seed), round_ref: randHex(6).toUpperCase(), payout: 0,
      };
      lsSet(KEYS.CROAD, s);
      return jsonRes({ ok: true, state: crPublic(s) });
    }
    if (ep === 'step' && method === 'POST') {
      const s = lsGet(KEYS.CROAD, null);
      if (!s || s.status !== 'active') return jsonRes({ ok: false, error: 'No active round.' }, 400);
      const to = s.step + 1;
      const ladder = CR_DIFFS[s.difficulty].ladder;
      if (s.fail_step === to) {
        s.status = 'busted';
        lsSet(KEYS.CROAD, s);
        return jsonRes({ ok: true, outcome: 'fire', state: crPublic(s) });
      }
      s.step = to;
      const mult = ladder[to - 1];
      const payout = Math.min(1000000, round2(s.bet_amount * mult));
      const goldenEgg = to === ladder.length;
      const capped = payout >= 1000000;
      if (goldenEgg || capped) {
        s.status = 'cashed'; s.payout = payout;
        creditBal(payout, `Chicken Road Cash Out — ${mult.toFixed(2)}x`);
      }
      lsSet(KEYS.CROAD, s);
      return jsonRes({ ok: true, outcome: goldenEgg ? 'golden_egg' : (capped ? 'max_win' : 'safe'), state: crPublic(s) });
    }
    if (ep === 'cashout' && method === 'POST') {
      const s = lsGet(KEYS.CROAD, null);
      if (!s || s.status !== 'active' || s.step < 1) return jsonRes({ ok: false, error: 'Cross at least one lane first.' }, 400);
      const mult = CR_DIFFS[s.difficulty].ladder[s.step - 1];
      const payout = Math.min(1000000, round2(s.bet_amount * mult));
      s.status = 'cashed'; s.payout = payout;
      creditBal(payout, `Chicken Road Cash Out — ${mult.toFixed(2)}x`);
      lsSet(KEYS.CROAD, s);
      return jsonRes({ ok: true, payout, state: crPublic(s) });
    }
    return jsonRes({ ok: false, error: 'Unknown endpoint.' }, 404);
  }

  // ---------------------------------------------------------------------------
  // Tower Rush
  // ---------------------------------------------------------------------------
  const TR_FACTORS = [[0.45,6],[0.7,13],[0.8,13],[0.85,13],[1.0,13],[1.35,12],[1.6,10],[2.0,5],[3.0,2.5],[5.0,0.5]];
  const TR_RTP = 0.97;
  const trMean = TR_FACTORS.reduce((a, [v, w]) => a + v * w, 0) / TR_FACTORS.reduce((a, [, w]) => a + w, 0);
  const trP0 = 1 - TR_RTP / trMean;

  function trConfig() {
    const totalW = TR_FACTORS.reduce((a, [, w]) => a + w, 0);
    const factors = [{ factor: 0, chance: Number(trP0.toFixed(4)) }].concat(
      TR_FACTORS.map(([v, w]) => ({ factor: v, chance: Number((((1 - trP0) * w) / totalW).toFixed(4)) }))
    );
    return { enabled: true, rtp: TR_RTP, max_win: 1000000, min_bet: 1, max_bet: 10000, factors, weights: TR_FACTORS };
  }
  function trPublic(s) {
    if (!s) return { status: 'idle', bet_amount: 0, floors: 0, factors: [], multiplier: 1, cashout_value: 0, payout: 0, seed_hash: null, server_seed: null, round_ref: null, rtp: TR_RTP, balance: getBal() };
    const finished = s.status === 'busted' || s.status === 'cashed';
    const cashVal = s.status === 'active' && s.floors > 0 ? Math.min(1000000, round2(s.bet_amount * s.multiplier)) : 0;
    return {
      status: s.status, bet_amount: s.bet_amount, floors: s.floors, factors: s.factors,
      multiplier: Number(s.multiplier.toFixed(6)), cashout_value: cashVal,
      payout: s.status === 'cashed' ? s.payout : 0, seed_hash: s.seed_hash,
      server_seed: finished ? s.server_seed : null, round_ref: s.round_ref, rtp: TR_RTP, balance: getBal(),
    };
  }
  async function handleTowerRush(path, method, body) {
    const ep = path.replace(/^api\/towerrush\/?/, '');
    if (ep === 'state') return jsonRes({ ok: true, signed_in: true, config: trConfig(), state: trPublic(lsGet(KEYS.TOWER, null)) });
    if (ep === 'build' && method === 'POST') {
      let s = lsGet(KEYS.TOWER, null);
      if (body.start) {
        const bet = round2(body.bet_amount);
        if (!(bet >= 1 && bet <= 10000)) return jsonRes({ ok: false, error: 'Bet must be ₹1 – ₹10,000.' }, 400);
        if (debitBal(bet, 'Tower Rush Bet') === null) return jsonRes({ ok: false, error: 'Insufficient demo balance.' }, 400);
        const seed = randHex(16);
        s = {
          status: 'active', bet_amount: bet, floors: 0, factors: [], multiplier: 1, payout: 0,
          server_seed: seed, seed_hash: await sha256Hex(seed), round_ref: randHex(6).toUpperCase(),
        };
      } else if (!s || s.status !== 'active') {
        return jsonRes({ ok: false, error: 'No active tower.' }, 409);
      }
      const n = s.floors + 1;
      const u = await hmacUnit(s.server_seed, 'floor:' + n);
      let f = 0;
      if (u >= trP0) {
        const x = (u - trP0) / (1 - trP0);
        const totalW = TR_FACTORS.reduce((a, [, w]) => a + w, 0);
        let acc = 0;
        f = TR_FACTORS[TR_FACTORS.length - 1][0];
        for (const [v, w] of TR_FACTORS) { acc += w / totalW; if (x < acc) { f = v; break; } }
      }
      if (f <= 0) {
        s.status = 'busted'; s.factors.push(0); s.multiplier = 0;
        lsSet(KEYS.TOWER, s);
        return jsonRes({ ok: true, outcome: 'collapse', factor: 0, state: trPublic(s) });
      }
      s.floors = n;
      s.factors.push(f);
      s.multiplier = s.factors.reduce((a, b) => a * b, 1);
      const val = Math.min(1000000, round2(s.bet_amount * s.multiplier));
      const capped = val >= 1000000;
      if (capped) {
        s.status = 'cashed'; s.payout = val;
        creditBal(val, `Tower Rush Cash Out — x${s.multiplier.toFixed(2)}`);
      }
      lsSet(KEYS.TOWER, s);
      return jsonRes({ ok: true, outcome: capped ? 'max_win' : 'floor', factor: f, state: trPublic(s) });
    }
    if (ep === 'cashout' && method === 'POST') {
      const s = lsGet(KEYS.TOWER, null);
      if (!s || s.status !== 'active' || s.floors < 1) return jsonRes({ ok: false, error: 'Build at least one floor first.' }, 400);
      const val = Math.min(1000000, round2(s.bet_amount * s.multiplier));
      s.status = 'cashed'; s.payout = val;
      creditBal(val, `Tower Rush Cash Out — x${s.multiplier.toFixed(2)}`);
      lsSet(KEYS.TOWER, s);
      return jsonRes({ ok: true, payout: val, state: trPublic(s) });
    }
    return jsonRes({ ok: false, error: 'Unknown endpoint.' }, 404);
  }

  // ---------------------------------------------------------------------------
  // Astronaut
  // ---------------------------------------------------------------------------
  const ASTRO_BETTING = 7000, ASTRO_CRASHED = 3000, ASTRO_GROWTH = 0.075;
  const astroCrashMs = (s) => s.phase_start + Math.ceil((Math.log(Math.max(1, s.crash_point)) / ASTRO_GROWTH) * 1000);
  const astroMultNow = (s, now) => {
    const m = Math.exp(ASTRO_GROWTH * Math.max(0, (now - s.phase_start) / 1000));
    return Math.min(Math.floor(m * 100 + 1e-7) / 100, s.crash_point);
  };
  function drawCrashPoint(rtp, maxM) {
    const u = Math.random();
    const c = Math.floor((100 * rtp) / Math.max(0.01, 1 - u)) / 100;
    return Math.max(1.0, Math.min(maxM, c));
  }
  async function tickAstronaut() {
    const now = nowMs();
    let s = lsGet(KEYS.ASTRO, null);
    if (!s || !s.phase) {
      const seed = randHex(16);
      s = {
        round_id: 101, phase: 'betting', phase_start: now, server_seed: seed,
        seed_hash: await sha256Hex(seed), crash_point: drawCrashPoint(0.97, 100),
        bets: [], history: [
          { round_id: 97, crash: 2.41, seed_hash: randHex(16), server_seed: randHex(16) },
          { round_id: 98, crash: 1.32, seed_hash: randHex(16), server_seed: randHex(16) },
          { round_id: 99, crash: 6.18, seed_hash: randHex(16), server_seed: randHex(16) },
          { round_id: 100, crash: 1.85, seed_hash: randHex(16), server_seed: randHex(16) },
        ],
      };
    }
    for (let g = 0; g < 10; g++) {
      if (s.phase === 'betting') {
        const end = s.phase_start + ASTRO_BETTING;
        if (now < end) break;
        s.phase = 'flying'; s.phase_start = end;
        continue;
      }
      if (s.phase === 'flying') {
        const crashAt = astroCrashMs(s);
        const curMult = now >= crashAt ? s.crash_point : astroMultNow(s, now);
        s.bets.forEach((b) => {
          if (b.status === 'pending' && b.auto_cashout && b.auto_cashout <= curMult) {
            b.status = 'won'; b.cashout_mult = b.auto_cashout;
            b.payout = Math.min(1000000, round2(b.amount * b.auto_cashout));
            creditBal(b.payout, `Astronaut Auto Cash Out @ ${b.cashout_mult.toFixed(2)}x`);
          }
        });
        if (now >= crashAt) {
          s.bets.forEach((b) => { if (b.status === 'pending') b.status = 'lost'; });
          s.history.push({ round_id: s.round_id, crash: s.crash_point, seed_hash: s.seed_hash, server_seed: s.server_seed });
          s.history = s.history.slice(-40);
          s.phase = 'crashed'; s.phase_start = crashAt;
          continue;
        }
        break;
      }
      if (s.phase === 'crashed') {
        const end = s.phase_start + ASTRO_CRASHED;
        if (now < end) break;
        const seed = randHex(16);
        s.round_id += 1;
        s.phase = 'betting';
        s.phase_start = now - end > ASTRO_BETTING ? now : end;
        s.server_seed = seed;
        s.seed_hash = await sha256Hex(seed);
        s.crash_point = drawCrashPoint(0.97, 100);
        s.bets = [];
        continue;
      }
    }
    lsSet(KEYS.ASTRO, s);
    return s;
  }

  async function handleAstronaut(path, method, body) {
    const ep = path.replace(/^api\/astronaut\/?/, '');
    const s = await tickAstronaut();
    const now = nowMs();
    const cfg = { enabled: true, rtp: 0.97, max_multiplier: 10000, max_win: 1000000, min_bet: 1, max_bet: 10000 };

    if (ep === 'state') {
      const crashed = s.phase === 'crashed';
      const mult = s.phase === 'flying' ? astroMultNow(s, now) : (crashed ? s.crash_point : 1.0);
      return jsonRes({
        ok: true, config: cfg,
        state: {
          round_id: s.round_id, phase: s.phase, phase_start: s.phase_start, server_time: now,
          betting_ms: ASTRO_BETTING, crashed_ms: ASTRO_CRASHED, growth: ASTRO_GROWTH,
          seed_hash: s.seed_hash, multiplier: mult,
          crash_point: crashed ? s.crash_point : null,
          server_seed: crashed ? s.server_seed : null,
          bets: s.bets.map((b) => Object.assign({ player: 'D***r' }, b)),
          bet_count: s.bets.length,
          total_stake: round2(s.bets.reduce((a, b) => a + b.amount, 0)),
          my_bets: s.bets,
          history: s.history.slice().reverse(),
          balance: getBal(),
        },
      });
    }
    if (ep === 'bet' && method === 'POST') {
      const panel = parseInt(body.panel, 10);
      const amount = round2(body.amount);
      const auto = body.auto_cashout ? Math.floor(parseFloat(body.auto_cashout) * 100) / 100 : null;
      if (s.phase !== 'betting') return jsonRes({ ok: false, error: 'Betting for this round has closed.' }, 400);
      if (s.bets.some((b) => b.panel === panel && b.status === 'pending')) return jsonRes({ ok: false, error: 'Already placed a bet on this panel.' }, 400);
      if (debitBal(amount, `Astronaut Bet #${s.round_id}`) === null) return jsonRes({ ok: false, error: 'Insufficient demo balance.' }, 400);
      s.bets.push({ panel, amount, auto_cashout: auto, status: 'pending', cashout_mult: null, payout: 0 });
      lsSet(KEYS.ASTRO, s);
      return jsonRes({ ok: true, round_id: s.round_id, panel, amount, auto_cashout: auto, balance: getBal() });
    }
    if (ep === 'cancel' && method === 'POST') {
      const panel = parseInt(body.panel, 10);
      if (s.phase !== 'betting') return jsonRes({ ok: false, error: 'The round has already launched.' }, 400);
      const idx = s.bets.findIndex((b) => b.panel === panel && b.status === 'pending');
      if (idx === -1) return jsonRes({ ok: false, error: 'No bet to cancel.' }, 400);
      const amt = s.bets[idx].amount;
      s.bets.splice(idx, 1);
      creditBal(amt, `Astronaut Bet Cancelled #${s.round_id}`);
      lsSet(KEYS.ASTRO, s);
      return jsonRes({ ok: true, panel, refund: amt, balance: getBal() });
    }
    if (ep === 'cashout' && method === 'POST') {
      const panel = parseInt(body.panel, 10);
      if (s.phase !== 'flying' || now >= astroCrashMs(s)) return jsonRes({ ok: false, error: 'Too late — the astronaut is gone.' }, 400);
      const b = s.bets.find((x) => x.panel === panel);
      if (!b || b.status !== 'pending') return jsonRes({ ok: false, error: 'No active bet on this panel.' }, 400);
      const mult = astroMultNow(s, now);
      b.status = 'won'; b.cashout_mult = mult;
      b.payout = Math.min(1000000, round2(b.amount * mult));
      creditBal(b.payout, `Astronaut Cash Out @ ${mult.toFixed(2)}x`);
      lsSet(KEYS.ASTRO, s);
      return jsonRes({ ok: true, panel, multiplier: mult, payout: b.payout, balance: getBal() });
    }
    if (ep === 'my-bets') return jsonRes({ ok: true, bets: [] });
    if (ep === 'top') return jsonRes({ ok: true, top: [{ player: 'a***9', amount: 500, cashout_mult: 14.2, payout: 7100, round_id: 99 }] });
    return jsonRes({ ok: false, error: 'Unknown endpoint.' }, 404);
  }

  // ---------------------------------------------------------------------------
  // Aviator & Colour Prediction (api/server_time + api/game_sync.php)
  // ---------------------------------------------------------------------------
  const AV_GROWTH = 0.06, AV_WAIT = 5000, AV_CRASH_PAUSE = 4000;
  function tickAviator() {
    const now = nowMs();
    let s = lsGet(KEYS.AVIATOR, null);
    if (!s || !s.phase) {
      s = { round_id: 10001, phase: 'waiting', phase_start: now, duration: 5, crash_point: drawCrashPoint(0.99, 50), bets: [], history: [1.25, 4.8, 1.05, 2.1, 1.62] };
    }
    for (let g = 0; g < 10; g++) {
      if (s.phase === 'waiting') {
        if (now < s.phase_start + AV_WAIT) break;
        s.phase = 'running'; s.phase_start += AV_WAIT;
        continue;
      }
      if (s.phase === 'running') {
        const crashMs = s.phase_start + Math.ceil((Math.log(Math.max(1, s.crash_point)) / AV_GROWTH) * 1000);
        if (now < crashMs) break;
        s.bets.forEach((b) => { if (b.status === 'pending') b.status = 'lost'; });
        s.history.push(s.crash_point);
        s.history = s.history.slice(-15);
        s.phase = 'crashed'; s.phase_start = crashMs;
        continue;
      }
      if (s.phase === 'crashed') {
        const end = s.phase_start + AV_CRASH_PAUSE;
        if (now < end) break;
        s.round_id += 1;
        s.phase = 'waiting';
        s.phase_start = now - end > AV_WAIT ? now : end;
        s.crash_point = drawCrashPoint(0.99, 50);
        s.bets = [];
        continue;
      }
    }
    lsSet(KEYS.AVIATOR, s);
    const elapsed = Math.max(0, (now - s.phase_start) / 1000);
    const mult = s.phase === 'running' ? Math.min(Math.floor(Math.exp(AV_GROWTH * elapsed) * 100) / 100, s.crash_point) : (s.phase === 'crashed' ? s.crash_point : 1.0);
    const timeLeft = s.phase === 'waiting' ? Math.max(0, (AV_WAIT - (now - s.phase_start)) / 1000) : 0;
    return { s, now, elapsed, mult, timeLeft };
  }

  const COLOR_DUR = { sapre: 30, becone: 60, emred: 180, vip: 300 };
  function colorRoundId(room, sec) {
    const dur = COLOR_DUR[room] || 30;
    const rs = Math.floor(sec / dur) * dur;
    const d = new Date(rs * 1000);
    const pad = (n, w) => String(n).padStart(w, '0');
    const bucket = Math.floor((rs % 3600) / dur);
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1, 2)}${pad(d.getUTCDate(), 2)}${pad(d.getUTCHours(), 2)}${pad(bucket, 3)}`;
  }
  function resolveColorNum(num) {
    if (num === 0) return { color: 'Violet', dotClass: 'violet', size: 'Small' };
    if (num === 5) return { color: 'Violet', dotClass: 'violet', size: 'Big' };
    if ([1, 3, 7, 9].includes(num)) return { color: 'Green', dotClass: 'green', size: num >= 5 ? 'Big' : 'Small' };
    return { color: 'Red', dotClass: 'red', size: num >= 5 ? 'Big' : 'Small' };
  }
  function deterministicNum(roundId) {
    let h = 2166136261;
    for (let i = 0; i < roundId.length; i++) h = Math.imul(h ^ roundId.charCodeAt(i), 16777619);
    return (h >>> 0) % 10;
  }
  function advanceColorRoom(room) {
    const dur = COLOR_DUR[room] || 30;
    const nowSec = Math.floor(nowMs() / 1000);
    const curId = colorRoundId(room, nowSec);
    const all = lsGet(KEYS.COLOR, {});
    if (!all[room]) {
      const hist = [];
      for (let i = 10; i >= 1; i--) {
        const id = colorRoundId(room, nowSec - i * dur);
        const num = deterministicNum(room + id);
        hist.push(Object.assign({ roundNumber: id, number: num }, resolveColorNum(num)));
      }
      all[room] = { history: hist, bets: {}, lastRound: curId };
    }
    const r = all[room];
    if (r.lastRound && r.lastRound !== curId) {
      const prevId = r.lastRound;
      if (!r.history.some((x) => x.roundNumber === prevId)) {
        const num = deterministicNum(room + prevId);
        const res = Object.assign({ roundNumber: prevId, number: num }, resolveColorNum(num));
        r.history.push(res);
        r.history = r.history.slice(-20);
        const prevBets = r.bets[prevId] || [];
        let payout = 0;
        prevBets.forEach((b) => {
          let mult = 0;
          if (b.category === 'number' && parseInt(b.value, 10) === num) mult = 8.96;
          else if (b.category === 'size' && b.value.toLowerCase() === res.size.toLowerCase()) mult = 1.96;
          else if (b.category === 'color' && b.value.toLowerCase() === res.color.toLowerCase()) {
            mult = res.color === 'Violet' ? 1.96 : (num === 0 || num === 5 ? 1.5 : 1.96);
          }
          if (mult > 0) payout += b.amount * mult;
        });
        if (payout > 0) creditBal(payout, `Color Room ${room} Win #${prevId}`);
        delete r.bets[prevId];
      }
      r.lastRound = curId;
    }
    lsSet(KEYS.COLOR, all);
    return { curId, timeLeft: dur - (nowSec % dur), dur, roomData: r, nowSec };
  }

  function serverTimePayload() {
    const { s, now, elapsed, mult, timeLeft } = tickAviator();
    const nowSec = Math.floor(now / 1000);
    const rooms = {};
    for (const [k, dur] of Object.entries(COLOR_DUR)) {
      rooms[k] = { duration: dur, time_left: dur - (nowSec % dur), round_id: colorRoundId(k, nowSec) };
    }
    return {
      server_time: now, server_time_sec: nowSec, iso: new Date(now).toISOString(), rooms,
      aviator: {
        round_id: s.round_id, phase: s.phase, phase_start: s.phase_start,
        time_elapsed: elapsed, time_left: timeLeft, duration: s.duration,
        current_multiplier: mult, crash_point: s.phase === 'crashed' ? s.crash_point : null,
      },
    };
  }

  function handleGameSync(urlObj, method, body) {
    const action = urlObj.searchParams.get('action') || body.action || '';
    if (action === 'server_time') return jsonRes(serverTimePayload());

    if (action === 'aviator_get_state') {
      const { s, now, elapsed, mult, timeLeft } = tickAviator();
      return jsonRes({
        server_time: now, server_time_sec: Math.floor(now / 1000),
        round_id: s.round_id, phase: s.phase, phase_start: s.phase_start,
        time_elapsed: elapsed, time_left: timeLeft, duration: s.duration,
        current_multiplier: mult, crash_point: s.phase === 'crashed' ? s.crash_point : null,
        bets: s.bets, history: s.history, wallet_balance: getBal(),
      });
    }
    if (action === 'aviator_place_bet' && method === 'POST') {
      const { s } = tickAviator();
      const amount = round2(body.amount);
      const cid = parseInt(body.console_id, 10);
      if (s.phase !== 'waiting') return jsonRes({ error: 'Betting for this round has closed.' }, 400);
      if (s.bets.some((b) => b.console_id === cid && b.status === 'pending')) return jsonRes({ error: 'Already placed a bet on this console.' }, 400);
      const newBal = debitBal(amount, `Aviator Wager #${s.round_id}`);
      if (newBal === null) return jsonRes({ error: 'Insufficient demo balance.' }, 400);
      s.bets.push({ username: DEMO_USERNAME, amount, status: 'pending', console_id: cid, cashed_multiplier: 0 });
      lsSet(KEYS.AVIATOR, s);
      return jsonRes({ success: true, new_balance: newBal });
    }
    if (action === 'aviator_cashout' && method === 'POST') {
      const { s, mult } = tickAviator();
      const cid = parseInt(body.console_id, 10);
      const b = s.bets.find((x) => x.console_id === cid && x.status === 'pending');
      if (!b || s.phase !== 'running') return jsonRes({ error: 'No active flight bet to cash out.' }, 400);
      b.status = 'won'; b.cashed_multiplier = mult;
      const payout = Math.min(1000000, round2(b.amount * mult));
      const newBal = creditBal(payout, `Aviator Cashout @ ${mult.toFixed(2)}x`);
      lsSet(KEYS.AVIATOR, s);
      return jsonRes({ success: true, multiplier: mult, payout, new_balance: newBal });
    }
    if (action === 'color_get_state') {
      const room = urlObj.searchParams.get('room') || 'sapre';
      const { curId, timeLeft, dur, roomData, nowSec } = advanceColorRoom(room);
      return jsonRes({
        server_time: nowMs(), server_time_sec: nowSec, round_id: curId, time_left: timeLeft,
        duration: dur, history: roomData.history, bets: roomData.bets[curId] || [],
        overrides: {}, wallet_balance: getBal(), active_users: 24,
      });
    }
    if (action === 'color_place_bet' && method === 'POST') {
      const room = body.room || 'sapre';
      const amount = round2(body.amount);
      const { curId } = advanceColorRoom(room);
      const newBal = debitBal(amount, `Color Room ${room} #${curId}`);
      if (newBal === null) return jsonRes({ error: 'Insufficient demo balance.' }, 400);
      const all = lsGet(KEYS.COLOR, {});
      all[room].bets[curId] = all[room].bets[curId] || [];
      all[room].bets[curId].push({ username: DEMO_USERNAME, category: body.category, value: body.value, amount });
      lsSet(KEYS.COLOR, all);
      return jsonRes({ success: true, new_balance: newBal });
    }
    return jsonRes({ ok: true });
  }

  // ---------------------------------------------------------------------------
  // Mines
  // ---------------------------------------------------------------------------
  const MINES_MAX = {
    1:1.02,2:1.08,3:1.16,4:1.25,5:1.34,6:1.44,7:1.55,8:1.66,9:1.78,10:1.91,11:2.05,12:2.19,
    13:2.35,14:2.51,15:2.69,16:2.87,17:3.07,18:3.27,19:3.49,20:3.71,21:3.95,22:4.20,23:4.50,24:5.00,
  };
  function minesMult(minesCount, revealedCount) {
    if (revealedCount <= 0) return 1.0;
    const safe = 25 - minesCount;
    if (safe <= 0) return 0;
    const target = MINES_MAX[Math.max(1, Math.min(24, minesCount))];
    return round2(1 + (target - 1) * (Math.min(revealedCount, safe) / safe));
  }
  function minesView(s) {
    if (!s) return { status: 'idle', grid_size: 25, mines_count: 3, bet_amount: 0, revealed: [], multiplier: 1, potential_payout: 0, seed_hash: null, server_seed: null, session_ref: null, mine_positions: null, balance: getBal() };
    const fin = s.status === 'busted' || s.status === 'cashed';
    return {
      status: s.status, grid_size: 25, mines_count: s.mines_count, bet_amount: s.bet_amount,
      revealed: s.revealed, multiplier: s.multiplier, potential_payout: s.potential_payout,
      seed_hash: s.seed_hash, server_seed: fin ? s.server_seed : null, session_ref: s.session_ref,
      mine_positions: fin ? s.mine_positions : null, balance: getBal(),
    };
  }
  async function handleMines(path, method, body) {
    const ep = path.replace(/^api\/mines\/?/, '');
    if (ep === 'state') return jsonRes({ ok: true, state: minesView(lsGet(KEYS.MINES, null)) });
    if (ep === 'start' && method === 'POST') {
      const bet = round2(body.bet_amount || 10);
      const mines = Math.max(1, Math.min(24, parseInt(body.mines_count || 3, 10)));
      if (debitBal(bet, 'Mines Bet') === null) return jsonRes({ ok: false, error: 'Insufficient demo balance.' }, 400);
      const pool = Array.from({ length: 25 }, (_, i) => i);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
      }
      const seed = randHex(16);
      const s = {
        status: 'active', mines_count: mines, bet_amount: bet, revealed: [],
        multiplier: 1, potential_payout: 0, mine_positions: pool.slice(0, mines),
        seed_hash: await sha256Hex(seed), server_seed: seed, session_ref: randHex(6).toUpperCase(),
      };
      lsSet(KEYS.MINES, s);
      return jsonRes({ ok: true, state: minesView(s) });
    }
    if (ep === 'reveal' && method === 'POST') {
      const s = lsGet(KEYS.MINES, null);
      const idx = parseInt(body.index, 10);
      if (!s || s.status !== 'active') return jsonRes({ ok: false, error: 'No active Mines game.' }, 400);
      if (s.revealed.includes(idx)) return jsonRes({ ok: true, state: minesView(s), hit_mine: false });
      if (s.mine_positions.includes(idx)) {
        s.status = 'busted';
        lsSet(KEYS.MINES, s);
        return jsonRes({ ok: true, hit_mine: true, state: minesView(s) });
      }
      s.revealed.push(idx);
      s.multiplier = minesMult(s.mines_count, s.revealed.length);
      s.potential_payout = round2(s.bet_amount * s.multiplier);
      if (s.revealed.length >= 25 - s.mines_count) {
        s.status = 'cashed';
        creditBal(s.potential_payout, 'Mines Clear Cash Out');
      }
      lsSet(KEYS.MINES, s);
      return jsonRes({ ok: true, hit_mine: false, state: minesView(s) });
    }
    if (ep === 'cashout' && method === 'POST') {
      const s = lsGet(KEYS.MINES, null);
      if (!s || s.status !== 'active' || !s.revealed.length) return jsonRes({ ok: false, error: 'Reveal at least one gem first.' }, 400);
      const payout = s.potential_payout;
      s.status = 'cashed';
      creditBal(payout, 'Mines Cash Out');
      lsSet(KEYS.MINES, s);
      return jsonRes({ ok: true, payout, state: minesView(s) });
    }
    return jsonRes({ ok: false, error: 'Unknown endpoint.' }, 404);
  }

  // ---------------------------------------------------------------------------
  // Teen Patti (6 rooms + automated bot tablemates)
  // ---------------------------------------------------------------------------
  const TP_BOT_NAMES = ['Aarav_24', 'Kiara_77', 'Rohan_19', 'Ananya_08', 'Vikram_52', 'Diya_31'];
  const SUIT_SYM = { S: '♠', H: '♥', C: '♣', D: '♦' };
  const tpRankLabel = (r) => ({ 14: 'A', 13: 'K', 12: 'Q', 11: 'J' }[r] || String(r));
  const tpFmtCards = (cards) => (cards || []).map((c) => ({ label: tpRankLabel(c.r), suit: c.s, symbol: SUIT_SYM[c.s], red: c.s === 'H' || c.s === 'D', r: c.r }));

  function tpEval(cards) {
    const r = cards.map((c) => c.r).sort((a, b) => b - a);
    const sameSuit = cards[0].s === cards[1].s && cards[1].s === cards[2].s;
    const seq = (r[0] - r[1] === 1 && r[1] - r[2] === 1) || (r[0] === 14 && r[1] === 3 && r[2] === 2);
    const seqScore = (r[0] === 14 && r[1] === 3 && r[2] === 2) ? [3, 2, 1] : r;
    if (r[0] === r[1] && r[1] === r[2]) return [6, [r[0]]];
    if (seq && sameSuit) return [5, seqScore];
    if (seq) return [4, seqScore];
    if (sameSuit) return [3, r];
    if (r[0] === r[1]) return [2, [r[0], r[2]]];
    if (r[1] === r[2]) return [2, [r[1], r[0]]];
    return [1, r];
  }
  const TP_LABELS = { 6: 'Trail', 5: 'Pure Sequence', 4: 'Sequence', 3: 'Color', 2: 'Pair', 1: 'High Card' };
  function tpBeats(a, b) {
    if (a[0] !== b[0]) return a[0] > b[0];
    for (let i = 0; i < Math.max(a[1].length, b[1].length); i++) {
      if ((a[1][i] || 0) !== (b[1][i] || 0)) return (a[1][i] || 0) > (b[1][i] || 0);
    }
    return false;
  }
  function tpDefaultRooms() {
    const boots = [10, 100, 50, 50, 25, 250];
    return boots.map((boot, idx) => ({
      id: 'room_10' + (idx + 1), name: 'Room ' + (idx + 1), boot_amount: boot,
      status: 'waiting', pot: 0, current_stake: boot, turn_seat: null, turn_start: nowMs(),
      round: 1, winner_seat: null, round_end_at: 0, log: [],
      seats: [0, 1, 2, 3].map((seat) => ({ seat, username: null, is_bot: false, folded: false, cards: null })),
    }));
  }
  function tpDeck() {
    const d = [];
    for (let r = 2; r <= 14; r++) for (const s of ['S', 'H', 'C', 'D']) d.push({ r, s });
    for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = d[i]; d[i] = d[j]; d[j] = t; }
    return d;
  }
  function tpFinish(room, winnerSeat) {
    room.status = 'finished';
    room.winner_seat = winnerSeat;
    room.round_end_at = nowMs() + 4000;
    const winObj = room.seats[winnerSeat];
    if (winObj && !winObj.is_bot && room.pot > 0) {
      creditBal(Math.floor(room.pot * 0.9 * 100) / 100, `Teen Patti Win (${room.name})`);
    }
    room.log.push(`${winObj ? winObj.username : 'Winner'} won ₹${room.pot}!`);
  }
  function tpNextTurn(room) {
    const active = room.seats.filter((s) => s.username && !s.folded);
    if (active.length <= 1) {
      tpFinish(room, active[0] ? active[0].seat : 0);
      return;
    }
    for (let step = 1; step <= 4; step++) {
      const idx = (room.turn_seat + step) % 4;
      const cand = room.seats[idx];
      if (cand && cand.username && !cand.folded) {
        room.turn_seat = idx;
        room.turn_start = nowMs();
        return;
      }
    }
  }
  function tpSweep(rooms) {
    const now = nowMs();
    rooms.forEach((room) => {
      if (room.status === 'finished' && now >= room.round_end_at) {
        room.status = 'waiting'; room.pot = 0; room.current_stake = room.boot_amount;
        room.winner_seat = null; room.turn_seat = null; room.round += 1;
        room.seats.forEach((s) => { s.folded = false; s.cards = null; });
        const me = room.seats.find((s) => s.username && !s.is_bot);
        if (me) tpStartIfReady(room);
      } else if (room.status === 'playing') {
        const cur = room.seats[room.turn_seat];
        if (cur && cur.is_bot && now - room.turn_start >= 1600) {
          const active = room.seats.filter((s) => s.username && !s.folded);
          if (active.length === 2 && room.pot >= room.boot_amount * 6) {
            const best = active.reduce((a, b) => (tpBeats(tpEval(a.cards), tpEval(b.cards)) ? a : b));
            room.log.push(`${cur.username} called Show!`);
            tpFinish(room, best.seat);
          } else if (Math.random() < 0.2 && active.length > 2) {
            cur.folded = true;
            room.log.push(`${cur.username} packed.`);
            tpNextTurn(room);
          } else {
            room.pot += room.current_stake;
            room.log.push(`${cur.username} played Chaal (₹${room.current_stake}).`);
            tpNextTurn(room);
          }
        }
      }
    });
    lsSet(KEYS.TP, rooms);
    return rooms;
  }
  function tpStartIfReady(room) {
    let idx = 0;
    room.seats.forEach((s) => {
      if (!s.username) { s.username = TP_BOT_NAMES[(idx++ + room.round) % TP_BOT_NAMES.length]; s.is_bot = true; }
    });
    const deck = tpDeck();
    room.status = 'playing'; room.pot = room.boot_amount * 4; room.current_stake = room.boot_amount;
    room.turn_seat = 0; room.turn_start = nowMs(); room.winner_seat = null;
    room.log = [`Round #${room.round} started — Boot ₹${room.boot_amount}`];
    room.seats.forEach((s, i) => { s.folded = false; s.cards = deck.slice(i * 3, i * 3 + 3); });
    const me = room.seats.find((s) => !s.is_bot);
    if (me) debitBal(room.boot_amount, `Teen Patti Boot (${room.name})`);
  }

  function handleTeenPatti(path, method, body, urlObj) {
    const ep = path.replace(/^api\/teenpatti\/?/, '');
    let rooms = lsGet(KEYS.TP, null);
    if (!Array.isArray(rooms) || rooms.length !== 6) rooms = tpDefaultRooms();
    rooms = tpSweep(rooms);

    if (ep === 'rooms') {
      return jsonRes(rooms.map((r) => {
        const occ = r.seats.filter((s) => s.username);
        const w = r.winner_seat != null && r.seats[r.winner_seat] ? r.seats[r.winner_seat].username : null;
        return {
          id: r.id, name: r.name, boot_amount: r.boot_amount, status: r.status, pot: r.pot,
          round: r.round, winner_seat: r.winner_seat, winner_name: w,
          players: occ.map((s) => ({ seat: s.seat, username: s.username, is_bot: s.is_bot, folded: s.folded })),
          player_count: occ.length, real_player_count: occ.filter((s) => !s.is_bot).length,
        };
      }));
    }
    if (ep === 'join' && method === 'POST') {
      const room = rooms.find((r) => r.id === body.room_id);
      if (!room) return jsonRes({ error: 'Room not found.' }, 404);
      const uname = (body.username && String(body.username).trim()) || DEMO_USERNAME;
      if (getBal() < room.boot_amount) return jsonRes({ error: `Need at least ₹${room.boot_amount} demo coins.` }, 400);
      // Clear previous real player seats in other rooms
      rooms.forEach((rm) => {
        if (rm.id !== room.id) rm.seats.forEach((s) => { if (!s.is_bot && s.username) { s.username = null; s.cards = null; } });
      });
      let mySeat = room.seats.find((s) => !s.is_bot && s.username);
      if (!mySeat) {
        mySeat = room.seats[0];
        mySeat.username = uname; mySeat.is_bot = false; mySeat.folded = false;
      }
      if (room.status === 'waiting') tpStartIfReady(room);
      lsSet(KEYS.TP, rooms);
      return jsonRes({ success: true, seat: mySeat.seat });
    }
    if (ep === 'leave' && method === 'POST') {
      const room = rooms.find((r) => r.id === body.room_id);
      if (room) {
        room.status = 'waiting'; room.pot = 0; room.winner_seat = null; room.turn_seat = null;
        room.seats.forEach((s) => { s.username = null; s.is_bot = false; s.folded = false; s.cards = null; });
        lsSet(KEYS.TP, rooms);
      }
      return jsonRes({ success: true });
    }
    if (ep === 'state') {
      const roomId = urlObj.searchParams.get('room_id');
      const room = rooms.find((r) => r.id === roomId);
      if (!room) return jsonRes({ error: 'Room not found.' }, 404);
      const mySeat = room.seats.find((s) => s.username && !s.is_bot) || null;
      const isFin = room.status === 'finished';
      const timeLeft = room.status === 'playing' ? Math.max(0, 15 - Math.floor((nowMs() - room.turn_start) / 1000)) : 15;
      return jsonRes({
        room_id: room.id, name: room.name, boot_amount: room.boot_amount, status: room.status,
        pot: room.pot, current_stake: room.current_stake, turn_seat: room.turn_seat,
        time_left: timeLeft, round: room.round, winner_seat: room.winner_seat,
        winner_name: room.winner_seat != null && room.seats[room.winner_seat] ? room.seats[room.winner_seat].username : null,
        seats: room.seats.map((s) => {
          const isMe = mySeat && s.seat === mySeat.seat;
          const show = isMe || isFin;
          return {
            seat: s.seat, username: s.username, is_bot: s.is_bot, folded: s.folded,
            cards: show && s.cards ? tpFmtCards(s.cards) : (s.cards ? [null, null, null] : null),
            hand_label: show && s.cards ? TP_LABELS[tpEval(s.cards)[0]] : null,
            is_me: !!isMe, seen: !!(isMe || isFin),
          };
        }),
        log: room.log.slice(-15), my_seat: mySeat ? mySeat.seat : null, wallet_balance: getBal(),
      });
    }
    if (ep === 'action' && method === 'POST') {
      const room = rooms.find((r) => r.id === body.room_id);
      if (!room || room.status !== 'playing') return jsonRes({ error: 'Round not active.' }, 400);
      const mySeat = room.seats.find((s) => s.username && !s.is_bot);
      if (!mySeat || room.turn_seat !== mySeat.seat) return jsonRes({ error: 'Not your turn.' }, 400);
      const act = String(body.action || '').toLowerCase();
      if (act === 'fold') {
        mySeat.folded = true;
        room.log.push(`${mySeat.username} packed.`);
        tpNextTurn(room);
      } else if (act === 'chaal') {
        if (debitBal(room.current_stake, `Teen Patti Chaal (${room.name})`) === null) return jsonRes({ error: 'Insufficient demo balance.' }, 400);
        room.pot += room.current_stake;
        room.log.push(`${mySeat.username} played Chaal (₹${room.current_stake}).`);
        tpNextTurn(room);
      } else if (act === 'show') {
        if (debitBal(room.current_stake, `Teen Patti Show (${room.name})`) === null) return jsonRes({ error: 'Insufficient demo balance.' }, 400);
        room.pot += room.current_stake;
        const active = room.seats.filter((s) => s.username && !s.folded);
        const best = active.reduce((a, b) => (tpBeats(tpEval(a.cards), tpEval(b.cards)) ? a : b));
        room.log.push(`${mySeat.username} called Show!`);
        tpFinish(room, best.seat);
      }
      lsSet(KEYS.TP, rooms);
      return jsonRes({ success: true });
    }
    return jsonRes({ error: 'Unknown endpoint.' }, 404);
  }

  // ---------------------------------------------------------------------------
  // Main fetch router
  // ---------------------------------------------------------------------------
  ensureDemoSession();

  async function demoFetch(input, init) {
    let rawUrl = typeof input === 'string' ? input : (input instanceof URL ? input.href : (input && input.url) || '');
    if (!rawUrl || (!rawUrl.includes('api/') && !rawUrl.includes('.php'))) {
      return nativeFetch(input, init);
    }

    const method = ((init && init.method) || 'GET').toUpperCase();
    const urlObj = new URL(rawUrl, window.location.href);
    let path = urlObj.pathname.replace(/^\/+/, '');
    const apiIdx = path.indexOf('api/');
    if (apiIdx >= 0) path = path.substring(apiIdx);
    else if (!path.startsWith('api/')) path = 'api/' + path;
    const body = await parseBody(init);

    // Health
    if (path === 'api/health') {
      return jsonRes({ ok: true, env: 'demo', phone_verification: false, email_verification: false });
    }

    // Clock / GameSync
    if (path === 'api/server_time') return jsonRes(serverTimePayload());
    if (path === 'api/game_sync.php') return handleGameSync(urlObj, method, body);

    // Auth (zero-barrier demo auth)
    if (path === 'api/auth.php') {
      const act = urlObj.searchParams.get('action') || body.action || 'status';
      if (act === 'logout') {
        localStorage.setItem(KEYS.LOGGED_OUT, '1');
        return jsonRes({ success: true });
      }
      if (act === 'login' || act === 'signup') {
        localStorage.removeItem(KEYS.LOGGED_OUT);
        const uname = (body.username && String(body.username).trim()) || DEMO_USERNAME;
        const user = { username: uname, email: body.email || 'demo@bet1x.local', phone: body.phone || '9999999999', wallet_balance: getBal() };
        lsSet(KEYS.USER, user);
        localStorage.setItem(KEYS.TOKEN, 'demo-token-' + uname);
        return jsonRes({ success: true, token: 'demo-token-' + uname, user });
      }
      const u = currentUser();
      if (!u) return jsonRes({ logged_in: false });
      u.wallet_balance = getBal();
      return jsonRes({ logged_in: true, user: u });
    }
    if (path === 'api/auth/generate-username') {
      return jsonRes({ ok: true, username: 'Player' + Math.floor(1000 + Math.random() * 9000) });
    }

    // Wallet / Cashier / Profile / Chat
    if (path === 'api/wallet/balance') return jsonRes({ ok: true, balance: getBal(), wallet_balance: getBal() });
    if (path === 'api/wallet/transactions') return jsonRes({ ok: true, transactions: lsGet(KEYS.TX, []) });
    if (path === 'api/wallet.php') {
      const act = urlObj.searchParams.get('action') || body.action || '';
      if (act === 'reset_wallet') return jsonRes({ success: true, new_balance: setBal(DEFAULT_BAL) });
      const delta = parseFloat(body.delta || 0);
      const next = delta >= 0 ? creditBal(delta, body.reason || 'Demo Top-up') : (debitBal(-delta, body.reason || 'Demo Adjustment') ?? getBal());
      return jsonRes({ success: true, new_balance: next });
    }
    if (path === 'api/payment-config') {
      return jsonRes({ ok: true, upi_id: 'demo@upi', upi_name: 'bet1x Demo Showcase', min_deposit: 100, max_deposit: 100000, min_withdrawal: 100 });
    }
    if (path === 'api/deposit.php' && method === 'POST') {
      const amt = round2(body.amount || 500);
      if (!(amt > 0)) return jsonRes({ error: 'Enter a valid amount.' }, 400);
      const nb = creditBal(amt, 'Demo Instant Deposit');
      return jsonRes({ success: true, status: 'Approved', message: `Added ₹${amt.toFixed(2)} demo coins!`, new_balance: nb });
    }
    if (path === 'api/withdraw.php' && method === 'POST') {
      const amt = round2(body.amount || 0);
      const nb = debitBal(amt, 'Demo Withdrawal');
      if (nb === null) return jsonRes({ error: 'Insufficient demo balance.' }, 400);
      return jsonRes({ success: true, status: 'Completed', message: `Withdrew ₹${amt.toFixed(2)} (demo).`, new_balance: nb });
    }
    if (path === 'api/profile') {
      const u = currentUser() || { username: DEMO_USERNAME, email: 'demo@bet1x.local' };
      const txs = lsGet(KEYS.TX, []);
      return jsonRes({
        ok: true,
        user: Object.assign({}, u, { wallet_balance: getBal(), created_at: '2026-01-01T00:00:00Z' }),
        stats: { total_wagered: 0, total_won: 0, net_profit: 0, games_played: txs.length },
        transactions: txs.slice(0, 30),
        history: [],
      });
    }
    if (path.startsWith('api/profile/')) return jsonRes({ ok: true, message: 'Updated in demo mode.' });
    if (path === 'api/referral') return jsonRes({ ok: true, code: 'DEMO2026', invited: 0, earned: 0, pending: 0, link: window.location.origin + '/?ref=DEMO2026' });
    if (path === 'api/referral/claim') return jsonRes({ ok: true, claimed: 0, balance: getBal() });
    if (path === 'api/chat.php') {
      const msgs = lsGet(KEYS.CHAT, [
        { username: 'bet1x', message: 'Welcome to the live UI demo! Every game runs with demo coins.', timestamp: new Date().toISOString() },
        { username: 'Aarav_24', message: 'Just hit 8x on Chicken Road!', timestamp: new Date().toISOString() },
      ]);
      if (method === 'POST' && body.message) {
        msgs.push({ username: body.username || DEMO_USERNAME, message: String(body.message).slice(0, 200), timestamp: new Date().toISOString() });
        lsSet(KEYS.CHAT, msgs.slice(-30));
        return jsonRes({ ok: true });
      }
      return jsonRes(msgs);
    }

    // Games
    if (path.startsWith('api/originals/')) return handleOriginals(path, method, body);
    if (path.startsWith('api/chickenroad/')) return handleChickenRoad(path, method, body);
    if (path.startsWith('api/towerrush/')) return handleTowerRush(path, method, body);
    if (path.startsWith('api/astronaut/')) return handleAstronaut(path, method, body);
    if (path.startsWith('api/mines/')) return handleMines(path, method, body);
    if (path.startsWith('api/teenpatti/')) return handleTeenPatti(path, method, body, urlObj);
    if (path.startsWith('api/bot_decide/')) return jsonRes({ ok: true });
    if (path.startsWith('api/cricket/') || path.startsWith('api/fantasy/')) return jsonRes({ ok: true, matches: [], rooms: [] });

    return jsonRes({ ok: true });
  }

  window.fetch = demoFetch;
})();
