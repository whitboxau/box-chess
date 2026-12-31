// The computer player. Looks ahead with alpha-beta search and scores positions
// by material and piece placement. Easy and medium look less far and are
// deliberately a bit careless. think() is the only thing the game calls.

export const LEVELS = {
  easy: { depth: 1, quiet: false, noise: 130 },   // sees one move ahead and misses replies
  medium: { depth: 2, quiet: true, noise: 45 },   // sees your reply and finishes trades
  hard: { depth: 30, quiet: true, noise: 0, ms: 1500 }, // as deep as it can in 1.5 seconds
};

/* ---------- board: 0x88 squares, a8 = 0, h1 = 119; white pieces > 0, black < 0 ---------- */
const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
const CODE = { p: P, n: N, b: B, r: R, q: Q, k: K };
const STEP = { [N]: [-33, -31, -18, -14, 14, 18, 31, 33], [B]: [-17, -15, 15, 17], [R]: [-16, -1, 1, 16], [K]: [-17, -16, -15, -1, 1, 15, 16, 17] };
STEP[Q] = STEP[K];
const name = s => 'abcdefgh'[s & 7] + (8 - (s >> 4));
const sq = t => (8 - +t[1]) * 16 + 'abcdefgh'.indexOf(t[0]);
const VAL = [0, 100, 320, 330, 500, 900, 0];

// Placement bonuses from white's side, a8 first.
const T = {
  [P]: '0 0 0 0 0 0 0 0 50 50 50 50 50 50 50 50 10 10 20 30 30 20 10 10 5 5 10 25 25 10 5 5 0 0 0 20 20 0 0 0 5 -5 -10 0 0 -10 -5 5 5 10 10 -20 -20 10 10 5 0 0 0 0 0 0 0 0',
  [N]: '-50 -40 -30 -30 -30 -30 -40 -50 -40 -20 0 0 0 0 -20 -40 -30 0 10 15 15 10 0 -30 -30 5 15 20 20 15 5 -30 -30 0 15 20 20 15 0 -30 -30 5 10 15 15 10 5 -30 -40 -20 0 5 5 0 -20 -40 -50 -40 -30 -30 -30 -30 -40 -50',
  [B]: '-20 -10 -10 -10 -10 -10 -10 -20 -10 0 0 0 0 0 0 -10 -10 0 5 10 10 5 0 -10 -10 5 5 10 10 5 5 -10 -10 0 10 10 10 10 0 -10 -10 10 10 10 10 10 10 -10 -10 5 0 0 0 0 5 -10 -20 -10 -10 -10 -10 -10 -10 -20',
  [R]: '0 0 0 0 0 0 0 0 5 10 10 10 10 10 10 5 -5 0 0 0 0 0 0 -5 -5 0 0 0 0 0 0 -5 -5 0 0 0 0 0 0 -5 -5 0 0 0 0 0 0 -5 -5 0 0 0 0 0 0 -5 0 0 0 5 5 0 0 0',
  [Q]: '-20 -10 -10 -5 -5 -10 -10 -20 -10 0 0 0 0 0 0 -10 -10 0 5 5 5 5 0 -10 -5 0 5 5 5 5 0 -5 0 0 5 5 5 5 0 -5 -10 5 5 5 5 5 0 -10 -10 0 5 0 0 0 0 -10 -20 -10 -10 -5 -5 -10 -10 -20',
  [K]: '-30 -40 -40 -50 -50 -40 -40 -30 -30 -40 -40 -50 -50 -40 -40 -30 -30 -40 -40 -50 -50 -40 -40 -30 -30 -40 -40 -50 -50 -40 -40 -30 -20 -30 -30 -40 -40 -30 -30 -20 -10 -20 -20 -20 -20 -20 -20 -10 20 20 0 0 0 0 20 20 20 30 10 0 0 10 30 20',
  7: '-50 -40 -30 -20 -20 -30 -40 -50 -30 -20 -10 0 0 -10 -20 -30 -30 -10 20 30 30 20 -10 -30 -30 -10 30 40 40 30 -10 -30 -30 -10 30 40 40 30 -10 -30 -30 -10 20 30 30 20 -10 -30 -30 -30 0 0 0 0 -30 -30 -50 -30 -30 -30 -30 -30 -30 -50',
};
const PST = {};
for (const k in T) { PST[k] = new Int16Array(128); T[k].split(' ').forEach((v, i) => { PST[k][(i >> 3) * 16 + (i & 7)] = +v; }); }

// Random numbers that fingerprint a position.
let seed = 20261231;
const r32 = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) | 0; };
const Z1 = Int32Array.from({ length: 13 * 128 }, r32), Z2 = Int32Array.from({ length: 13 * 128 }, r32);
const ZC = Int32Array.from({ length: 32 }, r32), ZE = Int32Array.from({ length: 129 }, r32), ZT = r32();

export class Board {
  constructor(fen) {
    const [rows, turn, castle, ep, half] = fen.split(' ');
    this.b = new Int8Array(128); this.k = [0, 0]; this.h1 = 0; this.h2 = 0; this.undo = [];
    rows.split('/').forEach((row, r) => { let f = 0; for (const c of row) if (+c) f += +c; else { const s = r * 16 + f++; this.put(s, c < 'a' ? CODE[c.toLowerCase()] : -CODE[c]); } });
    this.t = turn === 'w' ? 1 : -1;
    this.c = [...'KQkq'].reduce((n, c, i) => n | (castle.includes(c) ? 1 << i : 0), 0);
    this.ep = ep === '-' ? -1 : sq(ep); this.half = +half || 0;
  }
  put(s, p) { this.b[s] = p; if (p === K) this.k[0] = s; if (p === -K) this.k[1] = s; const i = (p + 6) * 128 + s; this.h1 ^= Z1[i]; this.h2 ^= Z2[i]; }
  lift(s) { const p = this.b[s], i = (p + 6) * 128 + s; this.b[s] = 0; this.h1 ^= Z1[i]; this.h2 ^= Z2[i]; return p; }
  key1() { return this.h1 ^ ZC[this.c] ^ ZE[this.ep + 1] ^ (this.t > 0 ? ZT : 0); }
  key2() { return this.h2 ^ ZC[this.c + 16] ^ ZE[this.ep + 1]; }

  hit(s, by) { // is square s attacked by side `by`?
    const b = this.b, back = by > 0 ? 16 : -16;
    for (const d of [back - 1, back + 1]) if (!((s + d) & 0x88) && b[s + d] === by * P) return true;
    for (const d of STEP[N]) if (!((s + d) & 0x88) && b[s + d] === by * N) return true;
    for (const d of STEP[K]) {
      let x = s + d, first = true;
      while (!(x & 0x88)) {
        const p = b[x] * by;
        if (b[x]) { if (p === Q || (first && p === K) || p === (d === 1 || d === -1 || d === 16 || d === -16 ? R : B)) return true; break; }
        x += d; first = false;
      }
    }
    return false;
  }
  check() { return this.hit(this.k[this.t > 0 ? 0 : 1], -this.t); }

  // Moves are numbers: from | to<<7 | promotion<<14 | special<<17 (1 en passant, 2 castling, 3 double step)
  moves(loud) {
    const { b, t } = this, out = [];
    for (let s = 0; s < 120; s++) {
      if (s & 0x88) { s += 7; continue; }
      const p = b[s] * t;
      if (p <= 0) continue;
      if (p === P) {
        const f = -16 * t, last = t > 0 ? 0 : 7, add = (to, x = 0) => { if (to >> 4 === last) for (const q of loud ? [Q] : [Q, R, B, N]) out.push(s | to << 7 | q << 14); else out.push(s | to << 7 | x << 17); };
        if (!b[s + f]) {
          if (!loud || (s + f) >> 4 === last) add(s + f);
          if (!loud && s >> 4 === (t > 0 ? 6 : 1) && !b[s + 2 * f]) add(s + 2 * f, 3);
        }
        for (const d of [f - 1, f + 1]) { const x = s + d; if (x & 0x88) continue; if (b[x] * t < 0) add(x); else if (x === this.ep) add(x, 1); }
        continue;
      }
      const slide = p >= B && p <= Q;
      for (const d of STEP[p]) for (let x = s + d; !(x & 0x88); x += d) {
        if (b[x] * t > 0) break;
        if (b[x] || !loud) out.push(s | x << 7);
        if (b[x] || !slide) break;
      }
      if (p === K && !loud) {
        const c = t > 0 ? this.c : this.c >> 2;
        if (c & 3 && !this.hit(s, -t)) {
          if (c & 1 && !b[s + 1] && !b[s + 2] && !this.hit(s + 1, -t)) out.push(s | (s + 2) << 7 | 2 << 17);
          if (c & 2 && !b[s - 1] && !b[s - 2] && !b[s - 3] && !this.hit(s - 1, -t)) out.push(s | (s - 2) << 7 | 2 << 17);
        }
      }
    }
    return out;
  }
  make(m) { // returns false, with nothing changed, if it would leave the king attacked
    const from = m & 127, to = m >> 7 & 127, promo = m >> 14 & 7, x = m >> 17, { t } = this;
    const u = { m, c: this.c, ep: this.ep, half: this.half, h1: this.h1, h2: this.h2, cap: 0, k1: this.key1(), k2: this.key2() };
    const p = this.lift(from), at = x === 1 ? to + 16 * t : to;
    if (this.b[at]) u.cap = this.lift(at);
    this.put(to, promo ? promo * t : p);
    if (x === 2) { const right = to > from; this.put(right ? to - 1 : to + 1, this.lift(right ? to + 1 : to - 2)); }
    for (const s of [from, to]) this.c &= s === 116 ? ~3 : s === 119 ? ~1 : s === 112 ? ~2 : s === 4 ? ~12 : s === 7 ? ~4 : s === 0 ? ~8 : ~0;
    this.ep = x === 3 ? (from + to) >> 1 : -1;
    this.half = p * t === P || u.cap ? 0 : this.half + 1;
    this.t = -t; this.undo.push(u);
    if (this.hit(this.k[t > 0 ? 0 : 1], -t)) { this.unmake(); return false; }
    return true;
  }
  unmake() {
    const u = this.undo.pop(), { m } = u, from = m & 127, to = m >> 7 & 127, x = m >> 17, t = this.t = -this.t;
    const p = this.b[to]; this.b[to] = 0;
    this.b[from] = m >> 14 & 7 ? P * t : p;
    if (p * t === K) this.k[t > 0 ? 0 : 1] = from;
    if (u.cap) this.b[x === 1 ? to + 16 * t : to] = u.cap;
    if (x === 2) { const right = to > from; this.b[right ? to + 1 : to - 2] = R * t; this.b[right ? to - 1 : to + 1] = 0; }
    this.c = u.c; this.ep = u.ep; this.half = u.half; this.h1 = u.h1; this.h2 = u.h2;
  }
  score() { // from the side to move
    const b = this.b; let mg = 0, eg = 0, heavy = 0, mat = 0, bw = 0, bb = 0;
    const wp = [0, 0, 0, 0, 0, 0, 0, 0], bp = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let s = 0; s < 120; s++) {
      if (s & 0x88) { s += 7; continue; }
      const p = b[s]; if (!p) continue;
      const a = p > 0 ? p : -p, g = p > 0 ? 1 : -1, i = p > 0 ? s : s ^ 112;
      if (a === K) { mg += g * PST[K][i]; eg += g * PST[7][i]; continue; }
      const v = g * (VAL[a] + PST[a][i]); mat += g * VAL[a]; mg += v; eg += v;
      if (a === P) { if (g > 0) wp[s & 7]++; else bp[s & 7]++; eg += g * 8 * (6 - (i >> 4)); } else heavy += VAL[a];
      if (a === B) { if (g > 0) bw++; else bb++; }
    }
    let n = 0;
    for (let f = 0; f < 8; f++) {
      if (wp[f]) n -= 12 * (wp[f] - 1) + (wp[f - 1] || wp[f + 1] ? 0 : 10);
      if (bp[f]) n += 12 * (bp[f] - 1) + (bp[f - 1] || bp[f + 1] ? 0 : 10);
    }
    n += (bw > 1 ? 30 : 0) - (bb > 1 ? 30 : 0);
    const w = Math.min(1, heavy / 6000); let v = mg * w + eg * (1 - w) + n;
    if (heavy < 1500 && Math.abs(mat) > 300) { // drive the bare king to the edge
      const g = mat > 0 ? 1 : -1, lose = this.k[g > 0 ? 1 : 0], win = this.k[g > 0 ? 0 : 1];
      const mid = Math.abs((lose & 7) - 3.5) + Math.abs((lose >> 4) - 3.5), gap = Math.abs((lose & 7) - (win & 7)) + Math.abs((lose >> 4) - (win >> 4));
      v += g * (12 * mid + 5 * (14 - gap));
    }
    return Math.round(v * this.t);
  }
}

/* ---------- search ---------- */
const MATE = 30000, SIZE = 1 << 18;
const tKey = new Int32Array(SIZE), tMove = new Int32Array(SIZE), tVal = new Int16Array(SIZE), tInfo = new Uint8Array(SIZE); // info: depth<<2 | kind
let nodes = 0, stopAt = 0, killers = [], hist = new Int32Array(128 * 128);
const OUT = { out: true };

function order(bd, list, best, ply) {
  const b = bd.b, k = killers[ply] || [];
  const w = list.map(m => {
    if (m === best) return 1e9;
    const c = b[m >> 7 & 127], promo = m >> 14 & 7;
    if (c || promo) return 1e8 + 10 * VAL[Math.abs(c)] + VAL[promo] * 10 - VAL[Math.abs(b[m & 127])];
    if (m === k[0] || m === k[1]) return 9e7;
    return hist[(m & 127) * 128 + (m >> 7 & 127)];
  });
  return list.map((m, i) => i).sort((x, y) => w[y] - w[x]).map(i => list[i]);
}
function repeated(bd) {
  const a = bd.key1(), c = bd.key2(), u = bd.undo;
  for (let i = u.length - 2, n = bd.half; i >= 0 && n > 1; i -= 2, n -= 2) if (u[i].k1 === a && u[i].k2 === c) return true;
  return false;
}
function quiesce(bd, a, z) {
  if (!(++nodes & 1023) && Date.now() > stopAt) throw OUT;
  const s = bd.score();
  if (s >= z) return s;
  if (s > a) a = s;
  for (const m of order(bd, bd.moves(true), 0, 0)) {
    if (!(m >> 14 & 7) && s + VAL[Math.abs(bd.b[m >> 7 & 127])] + 200 < a && m >> 17 !== 1) continue;
    if (!bd.make(m)) continue;
    let v; try { v = -quiesce(bd, -z, -a); } finally { bd.unmake(); }
    if (v >= z) return v;
    if (v > a) a = v;
  }
  return a;
}
function search(bd, depth, a, z, ply, quiet, canPass) {
  if (!(++nodes & 1023) && Date.now() > stopAt) throw OUT;
  if (ply && (bd.half >= 100 || repeated(bd))) return 0;
  const chk = bd.check();
  if (chk && quiet && ply < 40) depth++;
  if (depth <= 0) return quiet ? quiesce(bd, a, z) : leaf(bd, chk, ply);
  const k = bd.key1(), i = k & (SIZE - 1), k2 = bd.key2(); let hint = 0;
  if (tKey[i] === k2 && quiet) {
    hint = tMove[i];
    const d = tInfo[i] >> 2, kind = tInfo[i] & 3, v = tVal[i];
    if (d >= depth && Math.abs(v) < MATE - 200 && (kind === 1 || (kind === 2 && v >= z) || (kind === 3 && v <= a))) return v;
  }
  if (canPass && !chk && depth >= 3 && z < MATE - 200 && bd.b.some(p => p * bd.t > P && p * bd.t < K) && bd.score() >= z) {
    const { ep } = bd; bd.undo.push({ k1: k, k2 }); bd.t = -bd.t; bd.ep = -1; const h = bd.half; bd.half = 0;
    let v; try { v = -search(bd, depth - 3, -z, 1 - z, ply + 1, quiet, false); } finally { bd.t = -bd.t; bd.ep = ep; bd.half = h; bd.undo.pop(); }
    if (v >= z) return z;
  }
  let best = -MATE * 2, pick = 0, n = 0; const a0 = a;
  for (const m of order(bd, bd.moves(), hint, ply)) {
    const loud = bd.b[m >> 7 & 127] || m >> 14 & 7;
    if (!bd.make(m)) continue;
    n++; let v;
    try {
      if (n === 1) v = -search(bd, depth - 1, -z, -a, ply + 1, quiet, true);
      else {
        const cut = quiet && depth >= 3 && n > 4 && !loud && !chk ? (n > 12 ? 2 : 1) : 0;
        v = -search(bd, depth - 1 - cut, -a - 1, -a, ply + 1, quiet, true);
        if (v > a && (cut || v < z)) v = -search(bd, depth - 1, -z, -a, ply + 1, quiet, true);
      }
    } finally { bd.unmake(); }
    if (v > best) { best = v; pick = m; }
    if (v > a) a = v;
    if (a >= z) { if (!loud) { const q = killers[ply] ||= []; if (q[0] !== m) { q[1] = q[0]; q[0] = m; } hist[(m & 127) * 128 + (m >> 7 & 127)] += depth * depth; } break; }
  }
  if (!n) return chk ? ply - MATE : 0;
  if (quiet) { tKey[i] = k2; tMove[i] = pick; tVal[i] = best; tInfo[i] = depth << 2 | (best >= z ? 2 : best > a0 ? 1 : 3); }
  return best;
}
function leaf(bd, chk, ply) { // still notice checkmate and stalemate
  for (const m of bd.moves()) if (bd.make(m)) { bd.unmake(); return bd.score(); }
  return chk ? ply - MATE : 0;
}

const uci = m => name(m & 127) + name(m >> 7 & 127) + ['', '', 'n', 'b', 'r', 'q'][m >> 14 & 7];

// moves: every move of the game so far, as in e2e4. Returns {move, score}; score is for the computer.
export function think(moves, level, ms) {
  const L = LEVELS[level] || LEVELS.medium, bd = new Board('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  for (const u of moves) { const m = bd.moves().find(x => uci(x) === u); if (m === undefined || !bd.make(m)) throw new Error('bad move ' + u); }
  let root = bd.moves().filter(m => bd.make(m) && (bd.unmake(), true));
  if (!root.length) return null;
  nodes = 0; killers = []; hist.fill(0); tKey.fill(0); tInfo.fill(0); tMove.fill(0);
  stopAt = Date.now() + (ms || L.ms || 5000);
  const opening = moves.length < 6, noise = L.noise || (opening ? 18 : 0), base = bd.undo.length;
  let best = root[0], score = 0;
  try {
    if (noise) { // score every move, then blur the scores so play varies and slips happen
      let top = -Infinity;
      for (const m of root) {
        bd.make(m);
        let v; try { v = -search(bd, (opening && !L.noise ? 4 : L.depth) - 1, -MATE * 2, MATE * 2, 1, L.quiet, true); } finally { bd.unmake(); }
        const w = v + (Math.abs(v) > MATE - 200 ? 0 : (Math.random() * 2 - 1) * noise);
        if (w > top) { top = w; best = m; score = v; }
      }
    } else for (let d = 1; d <= L.depth; d++) {
      let a = -MATE * 2, pick = 0;
      for (const m of root) {
        bd.make(m);
        let v; try {
          v = pick ? -search(bd, d - 1, -a - 1, -a, 1, true, true) : MATE * 2;
          if (v > a) v = -search(bd, d - 1, -MATE * 2, -a, 1, true, true);
        } finally { bd.unmake(); }
        if (v > a) { a = v; pick = m; best = m; score = v; }
      }
      root = [pick, ...root.filter(m => m !== pick)];
      if (Math.abs(a) > MATE - 200) break;
    }
  } catch (e) { if (e !== OUT) throw e; while (bd.undo.length > base) bd.unmake(); }
  return { move: uci(best), score, nodes };
}
