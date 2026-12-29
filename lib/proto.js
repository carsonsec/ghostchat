'use strict';
const { EventEmitter } = require('events');
const C = require('./crypto');

const MAX_PRE = 8192;
const MAX_POST = 256 * 1024;
const AAD = Buffer.from('GC1-frame');
const nonce = n => { const b = Buffer.alloc(12); b.writeBigUInt64BE(n, 4); return b; };

class Channel extends EventEmitter {
  constructor(sock) {
    super();
    this.sock = sock; this.buf = Buffer.alloc(0);
    this.sk = null; this.rk = null; this.sc = 0n; this.rc = 0n; this.dead = false;
    sock.on('data', d => this._data(d));
    sock.on('close', () => this._close());
    sock.on('error', () => {});
  }
  setKeys(sendKey, recvKey) { this.sk = sendKey; this.rk = recvKey; }
  send(obj) {
    if (this.dead || this.sock.destroyed) return false;
    let body = Buffer.from(JSON.stringify(obj));
    if (this.sk) body = C.seal(this.sk, nonce(this.sc++), body, AAD);
    const h = Buffer.alloc(4); h.writeUInt32BE(body.length);
    try { this.sock.write(Buffer.concat([h, body])); return true; } catch { return false; }
  }
  _data(d) {
    if (this.dead) return;
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 4) {
      const len = this.buf.readUInt32BE(0);
      if (len > (this.rk ? MAX_POST : MAX_PRE)) return this.destroy();
      if (this.buf.length < 4 + len) break;
      let body = this.buf.subarray(4, 4 + len);
      this.buf = this.buf.subarray(4 + len);
      if (this.rk) { try { body = C.aeOpen(this.rk, nonce(this.rc++), body, AAD); } catch { return this.destroy(); } }
      let obj;
      try { obj = JSON.parse(body.toString('utf8')); } catch { return this.destroy(); }
      if (!obj || typeof obj !== 'object') return this.destroy();
      this.emit('frame', obj);
      if (this.dead) return;
    }
  }
  end() { try { this.sock.end(); } catch {} const t = setTimeout(() => this.destroy(), 1500); t.unref(); }
  destroy() { this.dead = true; try { this.sock.destroy(); } catch {} }
  _close() { if (this.closed) return; this.closed = true; this.dead = true; this.emit('close'); }
}

const th = (epkC, epkS, nC, nS, spk, salt, lvl) =>
  C.sha256(Buffer.from('GC1'), epkC, epkS, nC, nS, spk, salt, Buffer.from([lvl]));
const INFO = 'ghostchat/v1/transport';

function serverHandshake(ch, hello, srv) {
  if (hello.v !== 1) throw new Error('version');
  const epkC = C.unb64(hello.epk), nC = C.unb64(hello.nc);
  if (epkC.length !== 32 || nC.length !== 16) throw new Error('bad hello');
  const eph = C.x25519Pair(), nS = C.rand(16);
  const t = th(epkC, eph.pub, nC, nS, srv.pub, srv.salt, srv.level);
  const sig = C.edSign(srv.priv, Buffer.concat([Buffer.from('GCSRV'), t]));
  const okm = C.hkdf(C.x25519Shared(eph.priv, epkC), t, INFO, 64);
  ch.send({ t: 'shello', v: 1, epk: C.b64(eph.pub), ns: C.b64(nS), spk: C.b64(srv.pub),
            salt: C.b64(srv.salt), lvl: srv.level, sig: C.b64(sig) });
  ch.setKeys(okm.subarray(32, 64), okm.subarray(0, 32));
  return t;
}

function clientHello() {
  const eph = C.x25519Pair(), nC = C.rand(16);
  return { eph, nC, frame: { t: 'hello', v: 1, epk: C.b64(eph.pub), nc: C.b64(nC) } };
}
function clientFinish(ch, h, f) {
  const epkS = C.unb64(f.epk), nS = C.unb64(f.ns), spk = C.unb64(f.spk), salt = C.unb64(f.salt), lvl = f.lvl | 0;
  if (epkS.length !== 32 || nS.length !== 16 || spk.length !== 32 || salt.length !== 16 || !C.LEVELS[lvl]) throw new Error('bad server hello');
  const t = th(h.eph.pub, epkS, h.nC, nS, spk, salt, lvl);
  if (!C.edVerify(spk, Buffer.concat([Buffer.from('GCSRV'), t]), C.unb64(f.sig))) throw new Error('bad server signature');
  const okm = C.hkdf(C.x25519Shared(h.eph.priv, epkS), t, INFO, 64);
  ch.setKeys(okm.subarray(0, 32), okm.subarray(32, 64));
  return { th: t, fp: C.fpOf(spk), spk, salt, level: lvl };
}

function buildAuth({ room, user, device, th: t, authKey, ownerKey }) {
  const f = { t: 'auth', room, user, dpk: C.b64(device.pub),
              dsig: C.b64(C.edSign(device.priv, Buffer.concat([Buffer.from('GCDEV'), t]))) };
  if (ownerKey) f.osig = C.b64(C.edSign(ownerKey, Buffer.concat([Buffer.from('GCOWN'), t])));
  else f.proof = C.b64(C.hmac(authKey, Buffer.from('GCAUTH'), t));
  return f;
}

module.exports = { Channel, serverHandshake, clientHello, clientFinish, buildAuth };
