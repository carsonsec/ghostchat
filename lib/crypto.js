'use strict';
const crypto = require('crypto');

const X_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const E_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

const LEVELS = {
  1: { id: 1, name: 'Standard', N: 1 << 15, pad: 256,  rotateMs: 0,          rotateOnJoin: false, approve: false,
       info: 'AES-256 · keys rotate on ban' },
  2: { id: 2, name: 'Hardened', N: 1 << 17, pad: 1024, rotateMs: 15 * 60e3,  rotateOnJoin: true,  approve: false,
       info: 'Keys rotate every 15 min' },
  3: { id: 3, name: 'Paranoid', N: 1 << 17, pad: 2048, rotateMs: 5 * 60e3,   rotateOnJoin: true,  approve: true,
       info: 'Hardened + owner approval' },
  4: { id: 4, name: 'Tor', N: 1 << 17, pad: 4096, rotateMs: 2 * 60e3, rotateOnJoin: true, approve: true, tor: true, jitter: true,
       info: 'Paranoid + hidden onion host' },
};

const b64 = b => Buffer.from(b).toString('base64');
const unb64 = s => Buffer.from(String(s), 'base64');
const rand = n => crypto.randomBytes(n);
const sha256 = (...parts) => { const h = crypto.createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };
const hmac = (key, ...parts) => { const h = crypto.createHmac('sha256', key); for (const p of parts) h.update(p); return h.digest(); };
const hkdf = (ikm, salt, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));
const eq = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);

function x25519Pair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  return { priv: privateKey, pub: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32) };
}
function x25519Shared(priv, peerRaw) {
  const pub = crypto.createPublicKey({ key: Buffer.concat([X_PREFIX, peerRaw]), format: 'der', type: 'spki' });
  const s = crypto.diffieHellman({ privateKey: priv, publicKey: pub });
  if (s.every(x => x === 0)) throw new Error('invalid peer key');
  return s;
}

function edPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    pub: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32),
    privDer: privateKey.export({ type: 'pkcs8', format: 'der' }),
  };
}
const edPrivFromDer = der => crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
const edSign = (priv, data) => crypto.sign(null, data, priv);
function edVerify(pubRaw, data, sig) {
  try {
    if (pubRaw.length !== 32) return false;
    const k = crypto.createPublicKey({ key: Buffer.concat([E_PREFIX, pubRaw]), format: 'der', type: 'spki' });
    return crypto.verify(null, data, k, sig);
  } catch { return false; }
}

function seal(key, iv, pt, aad) {
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) c.setAAD(aad);
  return Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]);
}
function aeOpen(key, iv, data, aad) {
  if (data.length < 16) throw new Error('short');
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  if (aad) d.setAAD(aad);
  d.setAuthTag(data.subarray(data.length - 16));
  return Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
}

function deriveAuthKey(code, salt, level) {
  const N = LEVELS[level].N;
  return new Promise((res, rej) =>
    crypto.scrypt(Buffer.from(String(code).normalize('NFKC')), salt, 32,
      { N, r: 8, p: 1, maxmem: 512 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k))));
}

function pad(buf, block) {
  const total = Math.ceil((buf.length + 4) / block) * block;
  const out = Buffer.alloc(total);
  out.writeUInt32BE(buf.length, 0);
  buf.copy(out, 4);
  return out;
}
function unpad(buf) {
  const n = buf.readUInt32BE(0);
  if (n > buf.length - 4) throw new Error('bad padding');
  return buf.subarray(4, 4 + n);
}

const fpOf = pubRaw => sha256(pubRaw).toString('hex').slice(0, 32);
const fmtFp = fp => fp.match(/.{1,4}/g).join(' ');

module.exports = {
  LEVELS, b64, unb64, rand, sha256, hmac, hkdf, eq,
  x25519Pair, x25519Shared, edPair, edPrivFromDer, edSign, edVerify,
  seal, aeOpen, deriveAuthKey, pad, unpad, fpOf, fmtFp,
};
