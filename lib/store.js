'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const C = require('./crypto');

const HOME = process.env.GHOSTCHAT_HOME || path.join(os.homedir(), '.ghostchat');
const ROOMS = path.join(HOME, 'rooms');
const LOGS = path.join(HOME, 'logs');
for (const d of [HOME, ROOMS, LOGS]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });

const ROOM_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,23}$/;
const USER_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,19}$/;

function readJson(f, def) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } }
function writeJson(f, o) {
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, f);
  try { fs.chmodSync(f, 0o600); } catch {}
}

const cfgFile = path.join(HOME, 'config.json');
const config = () => readJson(cfgFile, {});
function setConfig(k, v) {
  const c = config();
  if (v === null || v === undefined || v === '') delete c[k]; else c[k] = v;
  writeJson(cfgFile, c);
  return c;
}

function device(scope) {
  const f = scope ? path.join(HOME, 'dev-' + C.sha256(scope).toString('hex').slice(0, 16) + '.json') : path.join(HOME, 'device.json');
  let d = readJson(f, null);
  if (!d || !d.priv || !d.pub) {
    const k = C.edPair();
    d = { priv: C.b64(k.privDer), pub: C.b64(k.pub), created: Date.now() };
    writeJson(f, d);
  }
  return { priv: C.edPrivFromDer(C.unb64(d.priv)), pub: C.unb64(d.pub) };
}

const roomId = n => String(n).toLowerCase();
const roomFile = id => path.join(ROOMS, id + '.json');
const listRooms = () => fs.readdirSync(ROOMS).filter(f => f.endsWith('.json'))
  .map(f => readJson(path.join(ROOMS, f), null)).filter(Boolean);
const readRoom = id => readJson(roomFile(id), null);
const writeRoom = r => writeJson(roomFile(roomId(r.name)), r);
const deleteRoom = id => { try { fs.unlinkSync(roomFile(id)); } catch {} shred(path.join(HOME, 'tor', id)); };

const knownFile = path.join(HOME, 'known.json');
const lookupRoom = name => readJson(knownFile, {})[roomId(name)] || null;
function rememberRoom(name, v) { const k = readJson(knownFile, {}); k[roomId(name)] = v; writeJson(knownFile, k); }

function shred(p) {
  let st;
  try { st = fs.lstatSync(p); } catch { return; }
  if (st.isDirectory()) {
    for (const n of fs.readdirSync(p)) shred(path.join(p, n));
    try { fs.rmdirSync(p); } catch {}
    return;
  }
  if (st.isFile() && st.size > 0 && st.size < 16 * 1024 * 1024) {
    try {
      const fd = fs.openSync(p, 'r+');
      fs.writeSync(fd, crypto.randomBytes(st.size));
      fs.fsyncSync(fd);
      fs.closeSync(fd);
    } catch {}
  }
  try { fs.unlinkSync(p); } catch {}
}

const wipe = () => { shred(HOME); fs.rmSync(HOME, { recursive: true, force: true }); };

module.exports = { HOME, ROOMS, LOGS, ROOM_RE, USER_RE, config, setConfig, device, roomId,
  listRooms, readRoom, writeRoom, deleteRoom, lookupRoom, rememberRoom, wipe, shred };
