'use strict';
const net = require('net');
const { EventEmitter } = require('events');
const C = require('./crypto');
const P = require('./proto');

function socks5(proxy, host, port) {
  const [ph, pp] = proxy.split(':');
  return new Promise((res, rej) => {
    const s = net.connect(Number(pp) || 9050, ph || '127.0.0.1');
    let stage = 0, buf = Buffer.alloc(0);
    const fail = e => { s.destroy(); rej(e instanceof Error ? e : new Error(e)); };
    s.setTimeout(45000, () => fail('SOCKS proxy timeout'));
    s.once('error', () => fail('Cannot reach the SOCKS proxy (is Tor running on ' + proxy + '?)'));
    s.once('connect', () => s.write(Buffer.from([5, 1, 0])));
    s.on('data', function onData(d) {
      buf = Buffer.concat([buf, d]);
      if (stage === 0) {
        if (buf.length < 2) return;
        if (buf[0] !== 5 || buf[1] !== 0) return fail('SOCKS proxy refused');
        buf = buf.subarray(2); stage = 1;
        const h = Buffer.from(host);
        s.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 255])]));
      }
      if (stage === 1) {
        if (buf.length < 5) return;
        if (buf[1] !== 0) return fail('SOCKS connect failed (code ' + buf[1] + ')');
        const need = buf[3] === 1 ? 10 : buf[3] === 4 ? 22 : 7 + buf[4];
        if (buf.length < need) return;
        buf = buf.subarray(need);
        s.removeListener('data', onData); s.removeAllListeners('error'); s.on('error', () => {}); s.setTimeout(0);
        if (buf.length) s.unshift(buf);
        res(s);
      }
    });
  });
}
function connectTCP(host, port, socks) {
  if (host.endsWith('.onion')) return socks5(socks || '127.0.0.1:9050', host, port);
  return new Promise((res, rej) => {
    const s = net.connect({ host, port });
    s.setNoDelay(true);
    const t = setTimeout(() => { s.destroy(); rej(new Error('Connection timed out')); }, 15000);
    s.once('connect', () => { clearTimeout(t); s.removeAllListeners('error'); s.on('error', () => {}); res(s); });
    s.once('error', e => { clearTimeout(t); rej(new Error('Cannot reach the host (' + (e.code || e.message) + ')')); });
  });
}

class Session extends EventEmitter {
  constructor(o) {
    super();
    Object.assign(this, { host: o.host, port: o.port, pin: o.pin || null, room: o.room, user: o.user,
      code: o.code || null, ownerKey: o.ownerKey || null, device: o.device, socks: o.socks || null,
      verifyFp: o.verifyFp || (async () => true) });
    this.keys = new Map(); this.epoch = 0; this.out = new Map(); this.seen = new Set();
    this.ready = false; this.final = false; this.authCache = null; this.retry = 0; this.fp = null;
  }

  connect() { return this._open(true); }

  async _open(first) {
    const sock = await connectTCP(this.host, this.port, this.socks);
    const ch = new P.Channel(sock);
    this.ch = ch;
    return new Promise((resolve, reject) => {
      let done = false, tm;
      const finish = (err, val) => { if (done) return; done = true; clearTimeout(tm); err ? reject(err) : resolve(val); };
      const arm = ms => { clearTimeout(tm); tm = setTimeout(() => { ch.destroy(); finish(new Error('Connection timed out')); }, ms); };
      arm(60000);
      const hello = P.clientHello();
      let hs = null;
      ch.send(hello.frame);
      ch.on('frame', async f => {
        try {
          if (!hs) {
            if (f.t !== 'shello') throw new Error('Protocol error');
            hs = P.clientFinish(ch, hello, f);
            if (this.pin && !hs.fp.startsWith(this.pin.toLowerCase())) throw new Error('SERVER KEY MISMATCH: possible man-in-the-middle attack');
            if (!(await this.verifyFp(hs.fp))) throw new Error('Connection cancelled');
            this.fp = hs.fp;
            let authKey = null;
            if (!this.ownerKey) {
              if (!this.authCache || !this.authCache.salt.equals(hs.salt)) this.authCache = { salt: hs.salt, key: await C.deriveAuthKey(this.code, hs.salt, hs.level) };
              authKey = this.authCache.key;
            }
            ch.send(P.buildAuth({ room: this.room, user: this.user, device: this.device, th: hs.th, authKey, ownerKey: this.ownerKey }));
            return;
          }
          this._frame(f, finish, arm);
        } catch (e) { ch.destroy(); finish(e); }
      });
      ch.on('close', () => {
        this._stopPing();
        const was = this.ready; this.ready = false;
        for (const m of this.out.values()) if (m.st === 'yellow') { m.st = 'red'; this.emit('status', m); }
        if (!done) finish(new Error('Connection closed by the host'));
        else if (was && !this.final) { this.emit('offline'); this._reconnect(); }
      });
    });
  }

  _frame(f, finish, arm) {
    switch (f.t) {
      case 'ok':
        this.user = f.user; this.isOwner = !!f.owner; this.level = f.level; this.locked = !!f.locked;
        this.users = f.users || []; this.pendingUsers = f.pending || [];
        this.keys.set(f.epoch, C.unb64(f.key)); this.epoch = f.epoch;
        this.ready = true; this.retry = 0; this._startPing();
        finish(null, f); this.emit('online'); this._flush(); return;
      case 'wait': arm(200000); this.emit('wait'); return;
      case 'denied': { const e = new Error('denied: ' + f.reason); e.denied = f.reason; this.final = true; this.ch.destroy(); finish(e); this.emit('closed', f.reason); return; }
      case 'key':
        this.keys.set(f.epoch, C.unb64(f.key)); this.epoch = f.epoch;
        for (const e of [...this.keys.keys()]) if (e < f.epoch - 4) { this.keys.get(e).fill(0); this.keys.delete(e); }
        this._flush(); return;
      case 'msg': return this._onMsg(f);
      case 'sys': return void this.emit('sys', { text: String(f.text), kind: f.kind || 'ok' });
      case 'ack': { const m = this.out.get(f.cid); if (m) { m.st = 'green'; this.emit('status', m); this.out.delete(f.cid); } return; }
      case 'nack': {
        const m = this.out.get(f.cid); if (!m) return;
        if (f.reason === 'epoch' && (m.tries = (m.tries || 0) + 1) < 4) { m.st = 'red'; this._flush(); return; }
        m.st = 'red'; m.final = true; this.emit('status', m); this.out.delete(f.cid);
        if (f.reason === 'locked') this.emit('sys', { text: "Chat locked, users can't write!", kind: 'err' });
        if (f.reason === 'rate') this.emit('sys', { text: 'Slow down: too many messages.', kind: 'warn' });
        return;
      }
      case 'closed': this.final = true; this.emit('closed', f.reason); this.ch.destroy(); return;
      default: return;
    }
  }

  _aad(user, epoch) { return Buffer.from(`GCM1|${this.room.toLowerCase()}|${epoch}|${user}`); }

  _onMsg(f) {
    const key = this.keys.get(f.epoch);
    const bad = () => this.emit('sys', { text: `Could not decrypt a message from ${String(f.from)}`, kind: 'warn' });
    if (!key) return bad();
    try {
      const o = JSON.parse(C.unpad(C.aeOpen(key, C.unb64(f.iv), C.unb64(f.c), this._aad(f.from, f.epoch))).toString('utf8'));
      const id = `${f.from}:${f.cid}`;
      if (this.seen.has(id)) return;
      this.seen.add(id); if (this.seen.size > 1000) this.seen.delete(this.seen.values().next().value);
      this.emit('msg', { from: String(f.from), text: String(o.x), ts: o.ts });
    } catch { bad(); }
  }

  send(text) {
    const m = { cid: C.rand(8).toString('hex'), text, ts: Date.now(), st: 'red' };
    this.out.set(m.cid, m);
    this.emit('status', m);
    this._flush();
    return m;
  }
  _flush() { if (!this.ready) return; for (const m of this.out.values()) if (m.st === 'red' && !m.final) this._tx(m); }
  _tx(m) {
    const key = this.keys.get(this.epoch);
    if (!key) return;
    const block = C.LEVELS[this.level].pad;
    const plain = C.pad(Buffer.from(JSON.stringify({ x: m.text, ts: m.ts })), block);
    const iv = C.rand(12);
    const c = C.seal(key, iv, plain, this._aad(this.user, this.epoch));
    const frame = { t: 'msg', cid: m.cid, epoch: this.epoch, iv: C.b64(iv), c: C.b64(c) };
    if (!C.LEVELS[this.level].jitter) {
      if (this.ch.send(frame)) { m.st = 'yellow'; this.emit('status', m); }
      return;
    }
    m.st = 'yellow';
    this.emit('status', m);
    setTimeout(() => {
      if (m.st === 'yellow' && this.ready && !this.ch.send(frame)) { m.st = 'red'; this.emit('status', m); }
    }, 40 + Math.floor(Math.random() * 310));
  }

  cmd(name, arg = '', extra = {}) {
    if (!this.ready) return this.emit('sys', { text: 'Not connected.', kind: 'err' });
    this.ch.send(Object.assign({ t: 'cmd', name, arg }, extra));
  }

  _startPing() {
    this._stopPing();
    const cover = !!C.LEVELS[this.level].jitter;
    const tick = () => {
      if (this.ready) this.ch.send(cover ? { t: 'ping', p: C.b64(C.rand(16 + Math.floor(Math.random() * 240))) } : { t: 'ping' });
      this._ping = setTimeout(tick, cover ? 4000 + Math.random() * 9000 : 25000);
    };
    this._ping = setTimeout(tick, cover ? 4000 + Math.random() * 9000 : 25000);
  }
  _stopPing() { clearTimeout(this._ping); }

  _reconnect() {
    if (this.final) return;
    const wait = Math.min(15000, 1000 * 2 ** Math.min(this.retry++, 4));
    this._rt = setTimeout(async () => {
      try { await this._open(false); this.emit('reconnected'); }
      catch (e) { if (e.denied) { this.final = true; this.emit('closed', e.denied); } else this._reconnect(); }
    }, wait);
  }

  close() {
    this.final = true; this.ready = false; this._stopPing(); clearTimeout(this._rt);
    try { this.ch.destroy(); } catch {}
    for (const k of this.keys.values()) k.fill(0);
    this.keys.clear();
  }
}

module.exports = { Session };
