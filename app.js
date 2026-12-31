import * as S from './state.js';
import { connect, newKey, b64, unb64 } from './net.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('bc:' + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('bc:' + k, JSON.stringify(v)); } catch {} },
};
const FILES = 'abcdefgh', NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const SAYS = ['Good move! 👏', 'Uh oh 😬', 'Ha! 😄', 'Thinking… 🤔', 'Love you! ❤️', 'Good game 🤝'];

let key = null, side = null, state = null, net = null;   // side is 'h', 'g', or null when sharing one iPad
let bot = null, botJob = 0, botBusy = false, botScore = null, botSays = ''; // bot is the level when playing the computer
let view = null, flipped = false, sel = null, drag = null, online = false, peer = false, waited = false;
let seenSay = 0, bubble = null, bubbleTimer, lastPly = null, lastKey = '';

/* ---------- opening, saving and sharing ---------- */

const link = (who, extra = '') => location.href.split('#')[0] + '#' + key + '.' + who + extra;
const packed = () => '.' + b64(new TextEncoder().encode(JSON.stringify(state)));

function readHash() {
  const [k, who, data] = location.hash.slice(1).split('.');
  if (!/^[\w-]{22}$/.test(k || '') || !S.SIDES.includes(who)) return null;
  let carried = null;
  if (data) try { carried = S.clean(JSON.parse(new TextDecoder().decode(unb64(data)))); } catch {}
  return { k, who, carried };
}
function save() {
  if (!state) return;
  store.set(key ? 'game:' + key : bot ? 'cpu:' + bot : 'local', state);
  if (key) {
    const list = (store.get('recent') || []).filter(r => r.k !== key);
    store.set('recent', [{ k: key, who: side, name: state.p[S.other(side)].name }, ...list].slice(0, 4));
  }
}
function commit(next) {
  if (next === state) return;
  state = next; botSays = ''; save(); render(); net?.send(); botTurn();
}
function receive(raw) {
  const got = S.clean(raw);
  if (!got) return;
  const next = S.merge(state, got), txt = JSON.stringify(next);
  const changed = txt !== JSON.stringify(state);
  const nameless = !state && !next.p[side].name;
  state = next;
  if (changed) { save(); render(); }
  if (nameless && store.get('name')) commit(S.setPerson(state, side, { name: store.get('name') }));
  else if (txt !== JSON.stringify(got)) net?.send(); // they are behind, so send ours
}

async function openGame(k, who, carried) {
  key = k; side = who;
  state = S.merge(S.clean(store.get('game:' + k)), carried);
  history.replaceState(null, '', '#' + k + '.' + who);
  if (state && !state.p[side].name && store.get('name')) state = S.setPerson(state, side, { name: store.get('name') });
  save(); show('game');
  setTimeout(() => { waited = true; render(); }, 12000);
  net = await connect(key, side, {
    getState: () => state, onState: receive,
    onPeer: on => { peer = on; render(); }, onStatus: on => { online = on; render(); },
  });
}
function openLocal() {
  key = side = null; state = S.clean(store.get('local')) || S.fresh(true);
  if (!state.p.h.name) { state = S.setPerson(S.setPerson(state, 'h', { name: 'Player 1' }), 'g', { name: 'Player 2' }); }
  show('game');
}

/* ---------- the computer player ---------- */

let worker;
function botTurn() {
  const job = ++botJob; // anything still being worked out is now out of date
  botBusy = false;
  if (!bot || S.result(state) || S.colorOf(state, 'g') !== S.replay(state.m).chess.turn()) return render();
  const claim = S.claimable(state);
  if (claim && botScore !== null && botScore <= 0) return commit({ ...state, end: { how: claim } });
  botBusy = true; render();
  const began = Date.now(), moves = state.m;
  const done = r => setTimeout(() => {
    if (job !== botJob || !r?.move) return;
    botBusy = false; botScore = r.score; commit(S.move(state, r.move));
  }, Math.max(0, 700 - (Date.now() - began)));
  const here = () => setTimeout(async () => done((await import('./engine.js')).think(moves, bot)), 50);
  if (worker === null) return here();
  try {
    worker ||= new Worker('engine-worker.js', { type: 'module' });
    worker.onmessage = e => { if (e.data.id === botJob) done(e.data); };
    worker.onerror = () => { worker = null; if (job === botJob) here(); }; // no workers here, so think on the page
    worker.postMessage({ id: job, moves, level: bot });
  } catch { worker = null; here(); }
}
function openBot(level, white, saved) {
  key = null; side = 'h'; bot = level;
  state = saved || S.setPerson({ ...S.fresh(white), score: S.clean(store.get('cpu:' + level))?.score || { h: 0, g: 0, d: 0 } }, 'g', { name: 'Computer (' + level + ')' });
  const name = $('name').value.trim();
  if (name) store.set('name', name);
  state = S.setPerson(state, 'h', { name: name || 'You' });
  save(); show('game'); botTurn();
}
function pickBot(level) {
  const saved = S.clean(store.get('cpu:' + level)), white = $('colw').checked;
  if (!saved?.m.length || S.result(saved)) return openBot(level, white);
  dialog('Pick up where you left off?', 'You have an unfinished ' + level + ' game against the computer.', el('div', { className: 'col' },
    el('button', { className: 'go', textContent: 'Continue that game', onclick: () => { $('dlg').close(); openBot(level, white, saved); } }),
    el('button', { textContent: 'Start a new one', onclick: () => { $('dlg').close(); openBot(level, white); } }), closer('Never mind')));
}
function askBotDraw() { // it agrees when it is losing, or when a long game is level
  if (botScore !== null && (botScore <= -100 || (state.m.length >= 60 && botScore <= 20))) return commit({ ...state, end: { how: 'agreed' } });
  botSays = 'The computer would rather play on.'; render();
}

function show(id) { $('home').hidden = id !== 'home'; $('game').hidden = id !== 'game'; if (id === 'game') render(); }

function home(joining) {
  $('name').value = store.get('name') || '';
  $('same').hidden = $('recent').hidden = $('cpu').hidden = $('pick').hidden = !!joining;
  $('lead').textContent = joining ? 'You have been invited to a game. What is your name?' : 'Play someone far away, or play the computer.';
  $('create').textContent = joining ? 'Join the game' : 'Start a game and get the link';
  $('recent').replaceChildren(...(store.get('recent') || []).map(r =>
    el('button', { type: 'button', textContent: 'Go back to game with ' + (r.name || 'your guest'), onclick: () => openGame(r.k, r.who) })));
  $('start').onsubmit = e => {
    e.preventDefault();
    const name = $('name').value.trim() || 'Player';
    store.set('name', name);
    if (joining) return openGame(joining.k, joining.who, joining.carried);
    const k = newKey();
    openGame(k, 'h', S.setPerson(S.fresh($('colw').checked), 'h', { name }));
    invite();
  };
  show('home');
}

function dialog(title, text, ...kids) {
  const d = $('dlg');
  d.replaceChildren(el('h2', { textContent: title }), el('p', { textContent: text }), ...kids);
  if (!d.open) d.showModal();
}
const closer = (label = 'Close') => el('button', { textContent: label, onclick: () => $('dlg').close() });
async function share(url, text, btn) {
  if (navigator.share) { try { await navigator.share({ title: 'Box Chess', text, url }); } catch {} return; }
  try { await navigator.clipboard.writeText(url); btn.textContent = 'Link copied'; } catch { btn.textContent = 'Copy it from the box below'; }
}
function invite() {
  const url = link(S.other(side));
  const go = el('button', { className: 'go', textContent: navigator.share ? 'Send the link' : 'Copy the link' });
  go.onclick = () => share(url, 'Come play chess with me!', go);
  const box = el('input', { readOnly: true, value: url, onfocus() { this.select(); } });
  box.setAttribute('aria-label', 'Game link');
  dialog('Invite the other player', 'Text them this link. It is their seat at this game, so only send it to them. The same link works every time you play.',
    el('div', { className: 'col' }, go, box, closer('Go to the board')));
}
function confirmBox(title, text, yes, act) {
  dialog(title, text, el('div', { className: 'col' }, el('button', { className: 'go', textContent: yes, onclick: () => { $('dlg').close(); act(); } }), closer('Keep playing')));
}

/* ---------- the board ---------- */

const board = $('board'), squares = {}, pieces = new Map(); // square -> {code, img}
for (let i = 0; i < 64; i++) board.append(el('button', { className: 'sq' }));

const myTurn = () => state && !S.result(state) && view === null && (side === null || S.colorOf(state, side) === S.replay(state.m).chess.turn());
const spot = sq => { const f = FILES.indexOf(sq[0]), r = +sq[1] - 1; return flipped ? [7 - f, r] : [f, 7 - r]; };
const put = (img, sq) => { const [x, y] = spot(sq); img.style.transform = `translate(${x * 100}%,${y * 100}%)`; };
const at = e => {
  const r = board.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * 8), y = Math.floor((e.clientY - r.top) / r.height * 8);
  return x < 0 || y < 0 || x > 7 || y > 7 ? null : flipped ? FILES[7 - x] + (y + 1) : FILES[x] + (8 - y);
};

function placed(fen) {
  const out = new Map();
  fen.split(' ')[0].split('/').forEach((row, i) => { let f = 0; for (const c of row) if (+c) f += +c; else out.set(FILES[f++] + (8 - i), (c < 'a' ? 'w' : 'b') + c.toUpperCase()); });
  return out;
}
function drawPieces(fen) {
  const want = placed(fen), spare = [];
  for (const [sq, p] of pieces) if (want.get(sq) !== p.code) { pieces.delete(sq); spare.push(p); }
  for (const [sq, code] of want) {
    if (pieces.has(sq)) { put(pieces.get(sq).img, sq); continue; }
    const i = spare.findIndex(p => p.code === code);
    const p = i >= 0 ? spare.splice(i, 1)[0] : { code, img: el('img', { className: 'pc', src: `pieces/${code}.svg`, alt: '', draggable: false }) };
    pieces.set(sq, p); put(p.img, sq);
    if (!p.img.isConnected) board.append(p.img);
  }
  for (const p of spare) p.img.remove();
}

function tryMove(from, to) {
  const opts = S.replay(state.m).chess.moves({ verbose: true }).filter(m => m.from === from && m.to === to);
  if (!opts.length) return false;
  sel = null;
  if (!opts[0].promotion) { commit(S.move(state, from + to)); return true; }
  const c = opts[0].color, base = state;
  const pick = [...'qrbn'].map(t => {
    const b = el('button', { onclick: () => { $('dlg').close(); if (state.m === base.m) commit(S.move(state, from + to + t)); } }, el('img', { src: `pieces/${c}${t.toUpperCase()}.svg`, alt: NAMES[t] }));
    return b;
  });
  dialog('Your pawn made it!', 'Pick the piece it turns into.', el('div', { className: 'promo' }, ...pick));
  render();
  return true;
}
const mineAt = sq => myTurn() && S.replay(state.m).chess.get(sq)?.color === S.replay(state.m).chess.turn();

function tap(sq) {
  if (view !== null) { view = null; return render(); }
  if (!myTurn()) return;
  if (sel && sel !== sq && tryMove(sel, sq)) return;
  sel = mineAt(sq) && sel !== sq ? sq : null;
  render();
}
board.addEventListener('pointerdown', e => {
  if (!e.isPrimary || e.button) return;
  const sq = at(e);
  if (!sq || view !== null) return;
  if (mineAt(sq)) drag = { from: sq, x: e.clientX, y: e.clientY, live: false, p: pieces.get(sq), id: e.pointerId };
});
board.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.live) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
    drag.live = true; sel = drag.from; render();
    try { board.setPointerCapture(e.pointerId); } catch {}
    drag.p.img.classList.add('drag');
  }
  const r = board.getBoundingClientRect(), w = r.width / 8;
  drag.p.img.style.transform = `translate(${e.clientX - r.left - w / 2}px,${e.clientY - r.top - w / 2}px)`;
});
let skipClick = false;
const drop = e => {
  const d = drag; drag = null;
  if (!d?.live) return;
  skipClick = true; setTimeout(() => { skipClick = false; }, 50);
  d.p.img.classList.remove('drag');
  const to = e.type === 'pointerup' && myTurn() ? at(e) : null;
  if (!to || to === d.from || !tryMove(d.from, to)) render();
};
board.addEventListener('pointerup', drop);
board.addEventListener('pointercancel', drop);
board.addEventListener('click', e => { const b = e.target.closest('.sq'); if (b && !skipClick) tap(b.dataset.sq); });
board.addEventListener('contextmenu', e => e.preventDefault());

/* ---------- drawing the page ---------- */

let audio;
function click(kind) {
  if (store.get('mute')) return;
  try {
    audio ||= new AudioContext(); if (audio.state === 'suspended') audio.resume();
    const note = (f, t, len, type) => {
      const o = audio.createOscillator(), g = audio.createGain(), s = audio.currentTime + t;
      o.type = type; o.frequency.setValueAtTime(f, s); if (type === 'triangle') o.frequency.exponentialRampToValueAtTime(f / 3, s + len);
      g.gain.setValueAtTime(.25, s); g.gain.exponentialRampToValueAtTime(.001, s + len);
      o.connect(g).connect(audio.destination); o.start(s); o.stop(s + len);
    };
    if (kind === 'end') [523, 659, 784].forEach((f, i) => note(f, i * .14, .4, 'sine'));
    else { note(kind === 'cap' ? 260 : 420, 0, .09, 'triangle'); if (kind === 'chk') note(880, .1, .25, 'sine'); }
  } catch {}
}
addEventListener('pointerdown', () => { try { audio ||= new AudioContext(); audio.resume(); } catch {} }, { once: true });

const nameOf = s => (state.p[s].name || (s === 'h' ? 'The host' : 'Your guest'));

function strip(box, s, fen) {
  const c = S.colorOf(state, s), counts = {}, full = { P: 8, N: 2, B: 2, R: 2, Q: 1 }, worth = { P: 1, N: 3, B: 3, R: 5, Q: 9 };
  for (const p of placed(fen).values()) counts[p] = (counts[p] || 0) + 1;
  const foe = c === 'w' ? 'b' : 'w', pts = col => Object.keys(worth).reduce((n, t) => n + worth[t] * (counts[col + t] || 0), 0);
  const cap = el('div', { className: 'cap' });
  for (const t of 'QRBNP') for (let i = counts[foe + t] || 0; i < full[t]; i++) cap.append(el('img', { src: `pieces/${foe + t}.svg`, alt: '' }));
  const lead = pts(c) - pts(foe);
  if (lead > 0) cap.append(el('span', { textContent: '+' + lead }));
  const kids = [];
  if (key) kids.push(el('span', { className: 'dot' + ((s === side ? online : peer) ? ' on' : '') }));
  kids.push(el('b', { textContent: nameOf(s) }), el('span', { className: 'pt', textContent: (c === 'w' ? 'White' : 'Black') + ' · ' + (state.score[s] + state.score.d / 2) }));
  if (bubble?.s === s) kids.push(el('span', { className: 'bub', textContent: SAYS[bubble.i] }));
  box.replaceChildren(...kids, cap);
  box.classList.toggle('turn', !S.result(state) && S.replay(state.m).chess.turn() === c);
}

function render() {
  document.body.dataset.look = store.get('look') || 0;
  $('sound').textContent = store.get('mute') ? 'Sound off' : 'Sound on';
  if ($('game').hidden) return;
  const ready = !!state;
  for (const id of ['step', 'acts', 'says', 'moves']) $(id).hidden = !ready;
  $('says').hidden = !ready || !key; $('invite').hidden = !key; $('flip').hidden = !ready;
  $('net').textContent = !key ? '' : !online ? (waited ? 'No connection to the relay right now. Still trying.' : 'Connecting…')
    : !ready ? '' : peer ? nameOf(S.other(side)) + ' is here now.' : nameOf(S.other(side)) + ' is not here right now. They will see your move when they open the game.';

  if (!ready) {
    $('status').replaceChildren('Getting your game…', el('small', { textContent: waited ? 'It has not arrived yet. Ask the other player to open the game, then leave this page open.' : 'This takes a few seconds.' }));
    $('ask').replaceChildren(...(waited ? [el('button', { textContent: 'Set up a new board instead', onclick: () => commit(S.setPerson(S.fresh(true), side, { name: store.get('name') || 'Player' })) })] : []));
    layout('8/8/8/8/8/8/8/8 w - - 0 1', null, [], null); return;
  }

  const { chess, fens, done } = S.replay(state.m), res = S.result(state), ply = state.m.length;
  const id = state.g + '/' + state.u;
  if (lastKey !== id) { view = null; sel = null; if (lastKey.split('/')[0] !== String(state.g)) flipped = side !== null && S.colorOf(state, side) === 'b'; }
  if (lastPly !== null && lastKey === id && ply > lastPly) { view = null; sel = null; click(res ? 'end' : chess.inCheck() ? 'chk' : done[ply - 1].captured ? 'cap' : ''); }
  lastPly = ply; lastKey = id;
  if (view !== null && view >= ply) view = null;
  if (sel && !mineAt(sel)) sel = null;

  const say = side && state.p[S.other(side)].say;
  if (say && say.id !== seenSay) { if (seenSay || Date.now() - say.id * 1000 < 120000) showSay(S.other(side), say.i); seenSay = say.id; }

  const now = view ?? ply, fen = fens[now];
  layout(fen, now ? done[now - 1] : null, sel ? chess.moves({ square: sel, verbose: true }) : [], now === ply && chess.inCheck() ? chess.turn() : null);

  const bottom = S.colorOf(state, 'h') === (flipped ? 'b' : 'w') ? 'h' : 'g';
  strip($('botw'), bottom, fen); strip($('topw'), S.other(bottom), fen);

  const turn = chess.turn(), mover = S.colorOf(state, 'h') === turn ? 'h' : 'g';
  let head, sub = '';
  if (res) {
    const w = res.winner && (S.colorOf(state, 'h') === res.winner ? 'h' : 'g');
    head = !w ? "It's a draw" : side === null ? nameOf(w) + ' wins!' : w === side ? 'You win!' : nameOf(w) + ' wins';
    sub = res.by ? (res.by === side ? 'You resigned.' : nameOf(res.by) + ' resigned.') : res.why + '.';
  } else {
    head = side === null ? nameOf(mover) + "'s turn" : mover === side ? 'Your turn' : bot ? 'Computer is thinking…' : nameOf(mover) + "'s turn";
    if (chess.inCheck()) sub = (mover === side ? 'You are in check. ' : 'Check! ') + 'The king must be made safe.';
    else if (botSays) sub = botSays;
    else if (view !== null) sub = 'Looking back at an earlier move.';
    else sub = turn === 'w' ? 'White to move.' : 'Black to move.';
  }
  $('status').replaceChildren(head, el('small', { textContent: sub }));
  document.title = side !== null && !res && mover === side ? '● Your turn · Box Chess' : 'Box Chess';

  // questions waiting for an answer
  const ask = [], me = side ?? mover, theirs = side && S.openOffer(state, S.other(side)), ours = side && S.openOffer(state, side);
  const claim = !res && mover === me && view === null ? S.claimable(state) : null;
  if (res) ask.push(el('button', { className: 'go', textContent: 'Play again and swap colors', onclick: () => commit(S.nextGame(state)) }));
  else if (theirs) ask.push(el('p', { textContent: nameOf(S.other(side)) + (theirs.kind === 'draw' ? ' offers a draw.' : ' wants to take back a move.') }),
    el('div', { className: 'row' }, el('button', { className: 'go', textContent: theirs.kind === 'draw' ? 'Accept draw' : 'Allow it', onclick: () => commit(S.answerOffer(state, side, true)) }),
      el('button', { textContent: 'No thanks', onclick: () => commit(S.answerOffer(state, side, false)) })));
  else if (ours) ask.push(el('p', { textContent: (ours.kind === 'draw' ? 'You offered a draw.' : 'You asked to take back a move.') + ' Waiting for an answer.' }));
  if (claim) ask.push(el('button', { textContent: claim === 'threefold' ? 'Claim draw: same position three times' : 'Claim draw: 50 quiet moves', onclick: () => commit({ ...state, end: { how: claim } }) }));
  if (key && !online && waited) ask.push(el('p', { textContent: 'You can text the game across instead. The link carries every move so far.' }),
    el('button', { textContent: 'Send my move as a link', onclick: e => share(link(S.other(side), packed()), 'My chess move', e.target) }));
  $('ask').replaceChildren(...ask);

  $('undo').disabled = !!res || !ply || (side !== null && (!!ours || S.takeBack(state, side) === state));
  $('draw').disabled = $('resign').disabled = !!res; if (ours) $('draw').disabled = true;
  $('draw').textContent = side === null ? 'Agree a draw' : 'Offer draw';
  $('first').disabled = $('prev').disabled = !now; $('next').disabled = $('last').disabled = now === ply;

  const list = [];
  done.forEach((m, i) => {
    if (i % 2 === 0) list.push(el('span', { textContent: i / 2 + 1 + '.' }));
    list.push(el('button', { textContent: m.san, className: now === i + 1 ? 'at' : '', onclick: () => { view = i + 1 === ply ? null : i + 1; sel = null; render(); } }));
  });
  const mv = $('moves'), sig = id + ply + '@' + now;
  if (mv.dataset.sig !== sig) {
    mv.dataset.sig = sig;
    mv.replaceChildren(...(list.length ? list : [el('p', { textContent: 'Moves will be listed here.' })]));
    const a = mv.querySelector('.at'); mv.scrollTop = a ? a.offsetTop - mv.offsetTop - mv.clientHeight / 2 : 0;
  }
}

function layout(fen, last, legal, checked) {
  const has = placed(fen);
  [...board.querySelectorAll('.sq')].forEach((b, i) => {
    const x = i % 8, y = i >> 3, sq = flipped ? FILES[7 - x] + (y + 1) : FILES[x] + (8 - y), hit = legal.find(m => m.to === sq), p = has.get(sq);
    const cls = 'sq' + ((x + y) % 2 ? ' d' : '') + (last && (last.from === sq || last.to === sq) ? ' was' : '') + (sel === sq ? ' sel' : '')
      + (checked && p === checked + 'K' ? ' chk' : '') + (hit ? ' to' + (hit.captured ? ' cap' : '') : '');
    if (b.className !== cls) b.className = cls;
    if (b.dataset.sq !== sq) { b.dataset.sq = sq; b.replaceChildren(...(x ? [] : [el('i', { className: 'r', textContent: sq[1] })]), ...(y < 7 ? [] : [el('i', { className: 'f', textContent: sq[0] })])); }
    b.setAttribute('aria-label', sq + (p ? ', ' + (p[0] === 'w' ? 'white ' : 'black ') + NAMES[p[1].toLowerCase()] : ', empty') + (hit ? ', can move here' : ''));
  });
  drawPieces(fen);
  if (drag?.live && pieces.get(drag.from) !== drag.p) { drag.p.img.classList.remove('drag'); drag = null; }
}
function showSay(s, i) {
  if (!SAYS[i]) return;
  bubble = { s, i }; clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => { bubble = null; render(); }, 6000);
}

/* ---------- buttons ---------- */

$('says').append(...SAYS.map((t, i) => el('button', { textContent: t, onclick: () => {
  showSay(side, i);
  commit(S.setPerson(state, side, { say: { id: Math.floor(Date.now() / 1000), i } }));
} })));
$('undo').onclick = () => commit(!key ? S.takeBack(state, side) : S.makeOffer(state, side, 'undo'));
$('draw').onclick = () => bot ? askBotDraw() : side === null ? confirmBox('Call it a draw?', 'Both players should agree.', 'Yes, a draw', () => commit({ ...state, end: { how: 'agreed' } })) : commit(S.makeOffer(state, side, 'draw'));
$('resign').onclick = () => confirmBox('Resign this game?', 'The other player wins this one.', 'Yes, resign', () => {
  if (S.result(state)) return;
  commit({ ...state, end: { how: 'resign', by: side ?? (S.colorOf(state, 'h') === S.replay(state.m).chess.turn() ? 'h' : 'g') } });
});
const go = n => { const ply = state.m.length; n = Math.max(0, Math.min(ply, n)); view = n === ply ? null : n; sel = null; render(); };
$('first').onclick = () => go(0); $('last').onclick = () => go(1e9);
$('prev').onclick = () => go((view ?? state.m.length) - 1); $('next').onclick = () => go((view ?? state.m.length) + 1);
$('flip').onclick = () => { flipped = !flipped; render(); };
$('look').onclick = () => { store.set('look', ((store.get('look') || 0) + 1) % 3); render(); };
$('sound').onclick = () => { store.set('mute', !store.get('mute')); render(); click(''); };
$('invite').onclick = invite;
$('exit').onclick = () => { location.href = location.href.split('#')[0] + '#'; location.reload(); };
$('same').onclick = openLocal;
for (const level of ['easy', 'medium', 'hard']) $(level).onclick = () => pickBot(level);

function boot() {
  const h = readHash();
  if (!h) return home();
  if (h.who === 'g' && !store.get('name')) return home(h);
  openGame(h.k, h.who, h.carried);
}
addEventListener('hashchange', () => { const h = readHash(); if (h && (h.k !== key || h.who !== side || h.carried)) location.reload(); });
render(); boot();
