'use strict';
const fs = require('fs');
const net = require('net');
const path = require('path');
const cp = require('child_process');
const store = require('./store');

const BASE = path.join(store.HOME, 'tor');
const procs = new Set();
let client = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const HELP = ['Termux', '  pkg install tor', 'Kali / Parrot / Ubuntu', '  sudo apt install -y tor', 'Arch', '  sudo pacman -S tor', 'macOS', '  brew install tor'];

function find() {
  const dirs = (process.env.PATH || '').split(path.delimiter);
  if (process.env.PREFIX) dirs.push(path.join(process.env.PREFIX, 'bin'));
  for (const d of [...dirs, '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin']) {
    if (!d) continue;
    const f = path.join(d, 'tor');
    try { fs.accessSync(f, fs.constants.X_OK); return f; } catch {}
  }
  return null;
}

function dirOf(id, sub) {
  const d = path.join(BASE, id, sub || '');
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(d, 0o700); } catch {}
  return d;
}

const onionOf = id => {
  try { return fs.readFileSync(path.join(BASE, id, 'hs', 'hostname'), 'utf8').trim() || null; } catch { return null; }
};

const lastLine = s => String(s).split('\n').map(x => x.trim()).filter(Boolean).pop() || '';

function launch(rc) {
  const bin = find();
  if (!bin) throw new Error('Tor is not installed');
  const p = { child: null, boot: 0, log: '', exited: false, onProgress: null };
  p.child = cp.spawn(bin, ['-f', rc, '--__OwningControllerProcess', String(process.pid)], { stdio: ['ignore', 'pipe', 'pipe'] });
  const eat = d => {
    const t = d.toString();
    p.log = (p.log + t).slice(-2000);
    for (const m of t.matchAll(/Bootstrapped (\d+)%/g)) {
      p.boot = Number(m[1]);
      if (p.onProgress) p.onProgress(p.boot);
    }
  };
  p.child.stdout.on('data', eat);
  p.child.stderr.on('data', eat);
  const gone = () => { p.exited = true; procs.delete(p); };
  p.child.on('exit', gone);
  p.child.on('error', gone);
  p.stop = () => { try { p.child.kill('SIGTERM'); } catch {} };
  procs.add(p);
  return p;
}

async function startHidden(id, port) {
  const hs = dirOf(id, 'hs');
  const data = dirOf(id, 'data');
  const rc = path.join(BASE, id, 'torrc');
  fs.writeFileSync(rc, [
    'DataDirectory ' + data,
    'HiddenServiceDir ' + hs,
    `HiddenServicePort ${port} 127.0.0.1:${port}`,
    'SocksPort 0',
    'AvoidDiskWrites 1',
    'SafeLogging 1',
    'Log notice stdout',
    '',
  ].join('\n'), { mode: 0o600 });
  const p = launch(rc);
  const known = onionOf(id);
  if (known) {
    await sleep(1500);
    if (p.exited) throw new Error('Tor failed to start ' + lastLine(p.log).slice(0, 50));
    p.onion = known;
    return p;
  }
  for (let i = 0; i < 150; i++) {
    const o = onionOf(id);
    if (o) { p.onion = o; return p; }
    if (p.exited) break;
    await sleep(200);
  }
  p.stop();
  throw new Error('Tor did not start ' + lastLine(p.log).slice(0, 50));
}

async function provision(id, port) {
  const have = onionOf(id);
  if (have) return have;
  const p = await startHidden(id, port);
  const onion = p.onion;
  p.stop();
  for (let i = 0; i < 30 && !p.exited; i++) await sleep(100);
  return onion;
}

const reachable = hostport => new Promise(res => {
  const [h, pt] = hostport.split(':');
  const s = net.connect({ host: h || '127.0.0.1', port: Number(pt) });
  const done = v => { s.destroy(); res(v); };
  s.setTimeout(700, () => done(false));
  s.once('connect', () => done(true));
  s.once('error', () => done(false));
});

const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.once('error', rej);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});

async function startClient(onProgress) {
  if (client && !client.exited) return client.socks;
  for (const s of [store.config().socks || '127.0.0.1:9050', '127.0.0.1:9150']) if (await reachable(s)) return s;
  const port = await freePort();
  const data = dirOf('client', 'data');
  const rc = path.join(BASE, 'client', 'torrc');
  fs.writeFileSync(rc, [
    'DataDirectory ' + data,
    `SocksPort 127.0.0.1:${port}`,
    'ClientOnly 1',
    'SafeSocks 1',
    'AvoidDiskWrites 1',
    'SafeLogging 1',
    'Log notice stdout',
    '',
  ].join('\n'), { mode: 0o600 });
  const p = launch(rc);
  p.socks = `127.0.0.1:${port}`;
  p.onProgress = onProgress;
  client = p;
  for (let i = 0; i < 900; i++) {
    if (p.boot >= 100) return p.socks;
    if (p.exited) break;
    await sleep(200);
  }
  p.stop();
  client = null;
  throw new Error('Tor did not connect ' + lastLine(p.log).slice(0, 50));
}

function stopAll() {
  for (const p of [...procs]) p.stop();
  client = null;
}

module.exports = { HELP, find, onionOf, provision, startHidden, startClient, stopAll };
