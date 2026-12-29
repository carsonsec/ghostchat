'use strict';
const C = require('./crypto');

async function create({ name, owner, code, level, bg, port }) {
  const salt = C.rand(16);
  const authKey = await C.deriveAuthKey(code, salt, level);
  const sk = C.edPair();
  return {
    v: 1, name, owner, level, bg: !!bg, port, created: Date.now(), locked: false, tor: !!C.LEVELS[level].tor,
    salt: C.b64(salt), authKey: C.b64(authKey), banKey: C.b64(C.rand(32)),
    serverPriv: C.b64(sk.privDer), serverPub: C.b64(sk.pub),
    members: {}, bans: [],
  };
}
module.exports = { create };
