'use strict';
const net = require('net');
const { EventEmitter } = require('events');
const C = require('./crypto');
const P = require('./proto');
const store = require('./store');

const RESERVED = new Set(['ghostchat', 'system']);
const cat = (...a) => Buffer.concat(a.map(x => (typeof x === 'string' ? Buffer.from(x) : x)));

class RoomServer extends EventEmitter {
  constructor(room, opts = {}) {
    super();
    this.room = room;
    this.id = store.roomId(room.name);
    this.lvl = C.LEVELS[room.level];
    this.salt = C.unb64(room.salt);
    this.authKey = C.unb64(room.authKey);
    this.banKey = C.unb64(room.banKey);
    this.priv = C.edPrivFromDer(C.unb64(room.serverPriv));
    this.pub = C.unb64(room.serverPub);
    this.clients = new Set();
    this.pending = new Map();
    this.fails = new Map();
    this.epoch = 1; this.key = C.rand(32); this.seq = 0;
    this.log = opts.log || (() => {});
    room.members = room.members || {};
    room.bans = room.bans || [];
  }

  get fingerprint() { return C.fpOf(this.pub); }

  start() {
    return new Promise((res, rej) => {
      this.srv = net.createServer(s => this._conn(s));
      this.srv.once('error', rej);
      this.srv.listen(this.room.port, this.room.tor ? '127.0.0.1' : (process.env.GHOST_BIND || '0.0.0.0'), () => {
        this.srv.removeListener('error', rej);
        this.srv.on('error', e => this.log('server error ' + e.code));
        this._tick = setInterval(() => this._housekeeping(), 15000);
        if (this.lvl.rotateMs) this._rot = setInterval(() => { if (this.clients.size) this.rotate(); }, this.lvl.rotateMs);
        this.log(`room "${this.room.name}" listening on :${this.room.port} (level ${this.room.level})`);
        res();
      });
    });
  }

  _save() { try { store.writeRoom(this.room); } catch { this.log('could not save room file'); } }
  _users() { return [...this.clients].map(c => c.user); }
  _bc(obj, except) { for (const c of this.clients) if (c !== except) c.ch.send(obj); }
  _sys(st, text, kind = 'ok') { st.ch.send({ t: 'sys', text, kind }); }
  _owners() { return [...this.clients].filter(c => c.owner); }

  rotate() {
    this.epoch++; this.key = C.rand(32);
    const f = { t: 'key', epoch: this.epoch, key: C.b64(this.key) };
    for (const c of this.clients) c.ch.send(f);
  }

  _housekeeping() {
    const now = Date.now();
    for (const c of this.clients) if (now - c.last > 75000) c.ch.destroy();
    for (const [ip, f] of this.fails) if (f.until < now && now - f.at > 600000) this.fails.delete(ip);
  }

  _conn(sock) {
    const ip = this.room.tor ? 'tor' : (sock.remoteAddress || '').replace('::ffff:', '');
    const f = this.fails.get(ip);
    if (f && f.until > Date.now()) { sock.destroy(); return; }
    sock.setNoDelay(true);
    const ch = new P.Channel(sock);
    const st = { ch, ip, stage: 'hello', user: null, owner: false, dh: null, last: Date.now(), times: [] };
    st.timer = setTimeout(() => { if (st.stage !== 'ok') ch.destroy(); }, 20000);
    ch.on('frame', fr => { st.last = Date.now(); this._frame(st, fr); });
    ch.on('close', () => this._drop(st));
  }

  _frame(st, f) {
    const ch = st.ch;
    switch (st.stage) {
      case 'hello':
        if (f.t !== 'hello') return ch.destroy();
        try { st.th = P.serverHandshake(ch, f, { priv: this.priv, pub: this.pub, salt: this.salt, level: this.room.level }); }
        catch { return ch.destroy(); }
        st.stage = 'auth';
        return;
      case 'auth':
        if (f.t !== 'auth') return ch.destroy();
        return this._auth(st, f);
      case 'pending':
        if (f.t === 'ping') ch.send(this._pong());
        return;
      case 'ok':
        if (f.t === 'msg') return this._msg(st, f);
        if (f.t === 'cmd') return this._cmd(st, f);
        if (f.t === 'ping') return void ch.send(this._pong());
        return;
      default: return;
    }
  }

  _pong() {
    return this.lvl.jitter ? { t: 'pong', p: C.b64(C.rand(16 + Math.floor(Math.random() * 240))) } : { t: 'pong' };
  }

  _fail(st) {
    const f = this.fails.get(st.ip) || { n: 0, until: 0, at: 0 };
    f.n++; f.at = Date.now();
    if (f.n >= (this.room.tor ? 25 : 5)) { f.until = Date.now() + (this.room.tor ? 2 : 10) * 60e3; f.n = 0; }
    this.fails.set(st.ip, f);
    st.stage = 'dead';
    const delay = this.room.tor ? Math.min(700 + f.n * 400, 6000) : 700;
    setTimeout(() => { st.ch.send({ t: 'denied', reason: 'auth' }); st.ch.end(); }, delay);
  }
  _deny(st, reason) { st.stage = 'dead'; st.ch.send({ t: 'denied', reason }); st.ch.end(); }

  async _auth(st, f) {
    st.stage = 'authing';
    const r = this.room;
    const roomOk = typeof f.room === 'string' && f.room.toLowerCase() === r.name.toLowerCase();
    const userOk = typeof f.user === 'string' && store.USER_RE.test(f.user);
    const dpk = C.unb64(f.dpk || '');
    const devOk = dpk.length === 32 && C.edVerify(dpk, cat('GCDEV', st.th), C.unb64(f.dsig || ''));
    let owner = false, proofOk = false;
    if (f.osig) owner = C.edVerify(this.pub, cat('GCOWN', st.th), C.unb64(f.osig));
    if (!owner) {
      const got = C.unb64(f.proof || '');
      proofOk = got.length === 32 && C.eq(C.hmac(this.authKey, 'GCAUTH', st.th), got);
    }
    if (!roomOk || !devOk || !(owner || (proofOk && userOk))) return this._fail(st);

    const name = owner ? r.owner : f.user;
    const key = name.toLowerCase();
    const dh = C.hmac(this.banKey, C.sha256(dpk).toString('hex')).toString('hex');
    const devId = C.sha256(dpk).toString('hex');

    if (!owner) {
      if (r.bans.some(b => b.dh === dh)) return this._deny(st, 'banned');
      if (RESERVED.has(key) || key === r.owner.toLowerCase()) return this._deny(st, 'name');
      if ([...this.clients].some(c => c.user.toLowerCase() === key) || this.pending.has(key)) return this._deny(st, 'name');
      const m = r.members[key];
      if (m && m.dh !== dh) return this._deny(st, 'name');
      if (this.lvl.approve && !(m && m.ok)) {
        st.stage = 'pending'; st.user = name; st.dh = dh;
        this.pending.set(key, { st, user: name, dh });
        st.ch.send({ t: 'wait' });
        clearTimeout(st.timer);
        st.timer = setTimeout(() => { this.pending.delete(key); this._deny(st, 'timeout'); }, 180000);
        const fp = devId.slice(0, 12).match(/.{4}/g).join('-');
        for (const o of this._owners()) this._sys(o, `Join request: ${name} (device ${fp}) - /accept ${name} or /deny ${name}`, 'warn');
        return;
      }
    }
    this._admit(st, name, dh, owner);
  }

  _admit(st, name, dh, owner) {
    clearTimeout(st.timer);
    if (owner) {
      for (const c of [...this.clients]) if (c.owner) { c.dropQuiet = true; c.ch.send({ t: 'closed', reason: 'replaced' }); c.ch.end(); this.clients.delete(c); }
    } else {
      if (this.lvl.rotateOnJoin) this.rotate();
      this.room.members[name.toLowerCase()] = { user: name, dh, ok: true, last: Date.now() };
      this._save();
    }
    st.user = name; st.owner = owner; st.dh = dh; st.stage = 'ok';
    this.clients.add(st);
    st.ch.send({ t: 'ok', room: this.room.name, user: name, owner, level: this.room.level, epoch: this.epoch,
      key: C.b64(this.key), locked: !!this.room.locked, users: this._users(),
      pending: owner ? [...this.pending.values()].map(p => p.user) : [] });
    if (!owner) this._bc({ t: 'sys', text: `${name} joined the room`, kind: 'info' }, st);
  }

  _drop(st) {
    clearTimeout(st.timer);
    if (st.stage === 'pending' && st.user) this.pending.delete(st.user.toLowerCase());
    if (this.clients.delete(st) && !st.dropQuiet && !st.owner) {
      this._bc({ t: 'sys', text: `${st.user} left the room`, kind: 'info' });
      if (this.lvl.rotateOnJoin) this.rotate();
    }
  }

  _rate(st) {
    const now = Date.now();
    st.times = st.times.filter(t => now - t < 10000);
    if (st.times.length >= 15) return false;
    st.times.push(now); return true;
  }

  _msg(st, f) {
    const ch = st.ch;
    const cid = typeof f.cid === 'string' && f.cid.length <= 32 ? f.cid : null;
    if (!cid || typeof f.c !== 'string' || typeof f.iv !== 'string' || f.c.length > 60000) return;
    if (this.room.locked && !st.owner) return void ch.send({ t: 'nack', cid, reason: 'locked' });
    if (!this._rate(st)) return void ch.send({ t: 'nack', cid, reason: 'rate' });
    const ep = Number(f.epoch);
    if (!(ep <= this.epoch && ep >= this.epoch - 3)) return void ch.send({ t: 'nack', cid, reason: 'epoch' });
    this._bc({ t: 'msg', from: st.user, epoch: ep, iv: f.iv, c: f.c, cid, id: ++this.seq }, st);
    ch.send({ t: 'ack', cid });
  }

  _cmd(st, f) {
    const name = String(f.name || '').toLowerCase();
    const arg = String(f.arg || '').trim().slice(0, 40);
    const key = arg.toLowerCase();
    const r = this.room;
    const say = (text, kind = 'ok') => this._sys(st, text, kind);
    const ownerOnly = ['deleteroom', 'lockroom', 'unlockroom', 'ban', 'unban', 'accept', 'deny'];
    if (ownerOnly.includes(name) && !st.owner) return say('Permission denied: only the room owner can use this command.', 'err');

    switch (name) {
      case 'users': {
        let t = 'Online: ' + this._users().join(', ');
        if (st.owner && this.pending.size) t += '\nWaiting for approval: ' + [...this.pending.values()].map(p => p.user).join(', ');
        return say(t, 'info');
      }
      case 'lockroom':
        r.locked = true; this._save();
        say("Chat locked, users can't write!");
        return this._bc({ t: 'sys', text: "Chat locked, users can't write!", kind: 'warn' }, st);
      case 'unlockroom':
        r.locked = false; this._save();
        say('Chat unlocked, users can write now!');
        return this._bc({ t: 'sys', text: 'Chat unlocked, users can write now!', kind: 'ok' }, st);
      case 'ban': {
        if (!arg) return say('Usage: /ban (user)', 'err');
        if (key === r.owner.toLowerCase()) return say('You cannot ban yourself.', 'err');
        const online = [...this.clients].find(c => c.user.toLowerCase() === key);
        const pend = this.pending.get(key);
        const m = r.members[key];
        const dh = (m && m.dh) || (online && online.dh) || (pend && pend.dh);
        if (!dh) return say(`User "${arg}" not found.`, 'err');
        const shown = (m && m.user) || arg;
        if (!r.bans.some(b => b.dh === dh)) r.bans.push({ dh, user: shown, at: Date.now() });
        this._save();
        if (online) { online.dropQuiet = true; online.ch.send({ t: 'closed', reason: 'banned' }); online.ch.end(); this.clients.delete(online); }
        if (pend) { this.pending.delete(key); this._deny(pend.st, 'banned'); }
        this.rotate();
        say(`${shown} successfully banned!`);
        return this._bc({ t: 'sys', text: `${shown} was banned from the room`, kind: 'warn' }, st);
      }
      case 'unban': {
        if (!arg) return say('Usage: /unban (user)', 'err');
        const i = r.bans.findIndex(b => b.user.toLowerCase() === key);
        if (i < 0) return say(`User "${arg}" is not banned.`, 'err');
        const [b] = r.bans.splice(i, 1); this._save();
        return say(`${b.user} successfully unbanned!`);
      }
      case 'accept': {
        const p = this.pending.get(key);
        if (!p) return say(`No pending request from "${arg}".`, 'err');
        this.pending.delete(key);
        this._admit(p.st, p.user, p.dh, false);
        return say(`${p.user} approved.`);
      }
      case 'deny': {
        const p = this.pending.get(key);
        if (!p) return say(`No pending request from "${arg}".`, 'err');
        this.pending.delete(key); this._deny(p.st, 'denied');
        return say(`${p.user} denied.`);
      }
      case 'deleteroom':
        if (!f.quiet) say('Deleting the room...', 'warn');
        return setTimeout(() => this.destroyRoom(), 150);
      default:
        return say('Unknown command. Type /info', 'err');
    }
  }

  stop(reason = 'host-offline') {
    clearInterval(this._tick); clearInterval(this._rot);
    for (const c of this.clients) { c.dropQuiet = true; c.ch.send({ t: 'closed', reason }); c.ch.end(); }
    for (const p of this.pending.values()) { p.st.ch.send({ t: 'closed', reason }); p.st.ch.end(); }
    this.clients.clear(); this.pending.clear();
    try { this.srv.close(); } catch {}
  }

  destroyRoom() {
    this.stop('deleted');
    store.deleteRoom(this.id);
    this.log('room deleted');
    this.emit('deleted');
  }
}

module.exports = { RoomServer };
