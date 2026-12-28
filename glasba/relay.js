// Rezervna pot prek javnih posrednikov MQTT (WebSocket). Deluje tudi, kadar omrežje
// telefonom ne pusti neposredne povezave. Sporočila so šifrirana s ključem iz kode sobe.

const enc = new TextEncoder(), dec = new TextDecoder();

export async function roomKeys(code) {
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('glasba-skupaj'), iterations: 150000 }, base, 384));
  return {
    topic: 'glasba-skupaj/' + Array.from(bits.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join(''),
    key: await crypto.subtle.importKey('raw', bits.slice(16), 'AES-GCM', false, ['encrypt', 'decrypt']),
  };
}
async function seal(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + body.length);
  out.set(iv); out.set(body, 12);
  return out;
}
const unseal = async (key, d) => JSON.parse(dec.decode(
  await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.slice(0, 12) }, key, d.slice(12))));

const str = (s) => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
function packet(type, ...parts) {
  const len = parts.reduce((n, p) => n + p.length, 0), head = [type];
  let x = len;
  do { head.push((x % 128) | (x > 127 ? 128 : 0)); x = Math.floor(x / 128); } while (x);
  const out = new Uint8Array(head.length + len);
  out.set(head);
  let o = head.length;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// Najmanjši odjemalec MQTT 3.1.1 (QoS 0), ki se sam znova poveže.
export class Relay {
  constructor(url, keys, topics, onMessage, onOpen) {
    Object.assign(this, { url, keys, topics, onMessage, onOpen, open: false, fails: 0 });
    this.connect();
    setInterval(() => this.check(), 10000);
  }

  connect() {
    clearTimeout(this.retry);
    let buf = new Uint8Array(0), ws;
    try { ws = new WebSocket(this.url, 'mqtt'); } catch { return; }
    this.ws = ws; this.heard = performance.now();
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(packet(0x10, str('MQTT'), [4, 2, 0, 30], str('gs' + Math.random().toString(36).slice(2, 14))));
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.heard = performance.now();
      const add = new Uint8Array(e.data), all = new Uint8Array(buf.length + add.length);
      all.set(buf); all.set(add, buf.length); buf = all;
      for (;;) {
        let len = 0, mul = 1, i = 1, b;
        do { if (i >= buf.length) return; b = buf[i++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
        if (buf.length < i + len) return;
        const type = buf[0], body = buf.slice(i, i + len);
        buf = buf.slice(i + len);
        this.packet(ws, type, body);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.open = false;
      this.retry = setTimeout(() => this.connect(), Math.min(15000, 1000 * 2 ** this.fails++));
    };
  }

  packet(ws, type, d) {
    if (type >> 4 === 2) { // CONNACK
      if (d[1]) return ws.close();
      ws.send(packet(0x82, [0, 1], ...this.topics.map((t) => [...str(this.keys.topic + t), 0])));
    } else if (type >> 4 === 9) { // SUBACK
      this.open = true; this.fails = 0; this.onOpen();
    } else if (type >> 4 === 3) { // PUBLISH
      unseal(this.keys.key, d.slice(2 + d[0] * 256 + d[1])).then((m) => this.onMessage(m, this)).catch(() => {});
    }
  }

  async send(topic, msg) {
    const data = await seal(this.keys.key, msg);
    if (this.open && this.ws.readyState === 1) this.ws.send(packet(0x30, str(this.keys.topic + topic), data));
  }

  // Telefon po mirovanju rad obdrži mrtvo povezavo, zato jo preverimo in po potrebi zamenjamo.
  check(limit = 15000) {
    if (this.ws?.readyState === 1) this.ws.send(new Uint8Array([0xc0, 0]));
    const asked = performance.now();
    setTimeout(() => {
      if (this.ws && performance.now() - this.heard > limit && this.heard < asked) {
        const old = this.ws;
        this.ws = null; this.open = false; this.fails = 0;
        old.close(); this.connect();
      }
    }, 4000);
  }
}
