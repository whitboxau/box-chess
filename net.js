// Carries the game between the two iPads through free public MQTT relays.
// Everything is encrypted with the key in the game link, so a relay only sees
// scrambled text. Each relay keeps the latest copy when it can, and all of them
// are used at once so that one being down does not stop the game.
const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
const relays = (local && new URLSearchParams(location.search).get('relays')?.split(',')) || RELAYS;

export const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export const newKey = () => b64(crypto.getRandomValues(new Uint8Array(16)));

export async function connect(key, side, { onState, onPeer, onStatus, getState }) {
  const enc = new TextEncoder();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('box-chess:' + key)));
  const topic = 'boxchess/' + [...hash.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
  const aes = await crypto.subtle.importKey('raw', unb64(key), 'AES-GCM', false, ['encrypt', 'decrypt']);

  const seal = async obj => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, enc.encode(JSON.stringify(obj))));
    const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
    return b64(all);
  };
  const open = async text => {
    const all = unb64(text);
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, aes, all.slice(12))));
  };

  let clients = [], peerTimer, hiddenAt = 0;
  const status = () => onStatus(clients.some(c => c.connected));
  const peer = on => { clearTimeout(peerTimer); onPeer(on); if (on) peerTimer = setTimeout(() => onPeer(false), 50000); };
  const hello = async (here = true, reply = false) => {
    const t = await seal({ side, here, reply });
    for (const c of clients) if (c.connected) c.publish(topic + '/p', t);
  };
  const send = async () => {
    const s = getState();
    if (!s) return;
    const t = await seal(s);
    for (const c of clients) if (c.connected) c.publish(topic + '/s', t, { qos: 1, retain: true });
  };

  function start() {
    for (const c of clients) { c.removeAllListeners(); c.on('error', () => {}); c.end(true); }
    clients = relays.map(url => {
      const c = window.mqtt.connect(url, { clean: true, keepalive: 30, reconnectPeriod: 4000, connectTimeout: 10000, queueQoSZero: false, timerVariant: 'native', clientId: 'bc' + newKey().slice(0, 18) });
      c.on('connect', () => {
        status();
        c.subscribe([topic + '/s', topic + '/p'], { qos: 1 }, () => { send(); hello(true, true); });
      });
      c.on('close', status);
      c.on('error', () => {});
      c.on('message', async (t, payload) => {
        if (payload.length > 60000) return;
        let msg;
        try { msg = await open(payload.toString()); } catch { return; } // not ours
        if (t.endsWith('/s')) onState(msg);
        else if (msg.side !== side) { peer(!!msg.here); if (msg.here && msg.reply) hello(); }
      });
      return c;
    });
  }
  start();
  setInterval(() => document.hidden || hello(), 20000);
  // iPadOS freezes connections in the background, so start clean on return.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); hello(false); }
    else if (Date.now() - hiddenAt > 8000 || !clients.some(c => c.connected)) start();
    else hello(true, true);
  });
  addEventListener('online', start);
  return { send };
}
