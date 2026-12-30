// The shared game record, and the rules for changing and merging it.
// Both iPads hold a full copy. merge() always gives the same answer whichever
// order copies arrive in, so the two boards cannot drift apart.
import { Chess } from './lib/chess.js';

export const SIDES = ['h', 'g']; // h = the person who started the game, g = the guest
export const other = side => (side === 'h' ? 'g' : 'h');
const person = () => ({ n: 0, name: '', offer: null, dec: 0, say: null });

export const fresh = hostWhite => ({
  g: 0,               // game number
  u: 0,               // how many takebacks have been accepted in this game
  hw: !!hostWhite,    // did the host play white in game 0
  m: [],              // moves, such as e2e4 or e7e8q
  end: null,          // {how:'resign', by} or {how:'agreed'|'threefold'|'fifty'}
  score: { h: 0, g: 0, d: 0 },
  p: { h: person(), g: person() },
});

export const whiteSide = s => (s.hw === (s.g % 2 === 0) ? 'h' : 'g');
export const colorOf = (s, side) => (whiteSide(s) === side ? 'w' : 'b');
const sideOf = (s, color) => (color === 'w' ? whiteSide(s) : other(whiteSide(s)));

const cache = new Map();
export function replay(moves) {
  const id = moves.join(' ');
  if (cache.has(id)) return cache.get(id);
  const c = new Chess(), fens = [c.fen()], done = [], seen = {};
  // Same position = same pieces, side to move, castling and en passant rights.
  const count = () => { const k = c.fen().split(' ').slice(0, 4).join(' '); return (seen[k] = (seen[k] || 0) + 1); };
  let reps = count();
  for (const u of moves) {
    done.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })); // throws if illegal
    fens.push(c.fen());
    reps = count();
  }
  const r = { chess: c, fens, done, reps, half: +c.fen().split(' ')[4] };
  if (cache.size > 20) cache.clear();
  cache.set(id, r);
  return r;
}

export function result(s) {
  const { chess: c, reps, half } = replay(s.m);
  if (c.isCheckmate()) return { winner: c.turn() === 'w' ? 'b' : 'w', why: 'Checkmate' };
  const draw = why => ({ winner: null, why });
  if (c.isStalemate()) return draw('Stalemate');
  if (c.isInsufficientMaterial()) return draw('Not enough pieces left to checkmate');
  if (reps >= 5) return draw('Same position five times');
  if (half >= 150) return draw('75 moves without a capture or pawn move');
  if (!s.end) return null;
  if (s.end.how === 'resign') return { winner: colorOf(s, other(s.end.by)), why: 'Resignation', by: s.end.by };
  return draw({ agreed: 'Draw agreed', threefold: 'Same position three times', fifty: '50 moves without a capture or pawn move' }[s.end.how]);
}

// A player whose turn it is may claim these two draws; they are not automatic.
export function claimable(s) {
  const { reps, half } = replay(s.m);
  return reps >= 3 ? 'threefold' : half >= 100 ? 'fifty' : null;
}

export function move(s, uci) {
  if (result(s)) return s;
  const m = [...s.m, uci];
  try { replay(m); } catch { return s; }
  return { ...s, m };
}

export const setPerson = (s, side, patch) =>
  ({ ...s, p: { ...s.p, [side]: { ...s.p[side], ...patch, n: s.p[side].n + 1 } } });

const newId = () => 1 + Math.floor(Math.random() * 1e9);
export const makeOffer = (s, side, kind) =>
  setPerson(s, side, { offer: { id: newId(), kind, g: s.g, u: s.u, ply: s.m.length } });

// The offer that `side` has open, or null once it is answered or overtaken by a move.
export function openOffer(s, side) {
  const o = s.p[side].offer;
  return o && !result(s) && o.g === s.g && o.u === s.u && o.ply === s.m.length && s.p[other(side)].dec !== o.id ? o : null;
}
export function takeBack(s, side) {
  const mine = side === null || sideOf(s, s.m.length % 2 ? 'w' : 'b') === side; // who made the last move
  const cut = mine ? 1 : 2;
  return s.m.length < cut ? s : { ...s, u: s.u + 1, m: s.m.slice(0, -cut) };
}
export function answerOffer(s, side, yes) {
  const o = openOffer(s, other(side));
  if (!o) return s;
  if (!yes) return setPerson(s, side, { dec: o.id });
  return o.kind === 'draw' ? { ...s, end: { how: 'agreed' } } : takeBack(s, other(side));
}
export function nextGame(s) {
  const r = result(s);
  if (!r) return s;
  const score = { ...s.score };
  score[r.winner ? sideOf(s, r.winner) : 'd']++;
  return { ...s, g: s.g + 1, u: 0, m: [], end: null, score };
}

const J = JSON.stringify;
const top = (a, b) => (J(a) >= J(b) ? a : b);
export function merge(a, b) {
  if (!a || !b) return a || b;
  const core = ({ g, u, hw, m, end, score }) => ({ g, u, hw, m, end, score });
  const diff = a.g - b.g || a.u - b.u || a.m.length - b.m.length;
  let c = diff > 0 ? core(a) : diff < 0 ? core(b) : top(core({ ...a, end: null }), core({ ...b, end: null }));
  if (a.g === b.g && a.u === b.u) c = { ...c, end: a.end && b.end ? top(a.end, b.end) : a.end || b.end };
  const p = {};
  for (const k of SIDES) p[k] = a.p[k].n === b.p[k].n ? top(a.p[k], b.p[k]) : a.p[k].n > b.p[k].n ? a.p[k] : b.p[k];
  return { ...c, p };
}

// Rebuild an arriving record field by field, or return null if it isn't a real game.
export function clean(x) {
  try {
    const int = v => { if (!Number.isInteger(v) || v < 0 || v > 1e9) throw 0; return v; };
    const who = v => { if (!SIDES.includes(v)) throw 0; return v; };
    if (!Array.isArray(x.m) || x.m.length > 1200) return null;
    const m = x.m.map(u => { if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)) throw 0; return u; });
    replay(m);
    let end = null;
    if (x.end) {
      if (!['resign', 'agreed', 'threefold', 'fifty'].includes(x.end.how)) return null;
      end = x.end.how === 'resign' ? { how: 'resign', by: who(x.end.by) } : { how: x.end.how };
    }
    const p = {};
    for (const k of SIDES) {
      const q = x.p[k], o = q.offer;
      p[k] = {
        n: int(q.n), name: String(q.name).slice(0, 20),
        offer: o ? { id: int(o.id), kind: o.kind === 'draw' ? 'draw' : 'undo', g: int(o.g), u: int(o.u), ply: int(o.ply) } : null,
        dec: int(q.dec), say: q.say ? { id: int(q.say.id), i: int(q.say.i) } : null,
      };
    }
    return { g: int(x.g), u: int(x.u), hw: !!x.hw, m, end, score: { h: int(x.score.h), g: int(x.score.g), d: int(x.score.d) }, p };
  } catch { return null; }
}
