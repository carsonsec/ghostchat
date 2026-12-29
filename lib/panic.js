'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const store = require('./store');

const APP = path.resolve(__dirname, '..');
const MARK_START = '# >>> ghostchat >>>';
const MARK_END = '# <<< ghostchat <<<';

function isDaemon(pid) {
  try {
    const c = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    return c.includes('ghostchat.js') && c.includes('--daemon');
  } catch {}
  try {
    const r = cp.spawnSync('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8' });
    return r.stdout.includes('ghostchat.js') && r.stdout.includes('--daemon');
  } catch { return false; }
}

function killDaemons() {
  for (const r of store.listRooms()) {
    if (r.pid && isDaemon(r.pid)) { try { process.kill(r.pid, 'SIGKILL'); } catch {} }
  }
  try { cp.spawnSync('pkill', ['-9', '-f', 'ghostchat.js --daemon'], { stdio: 'ignore' }); } catch {}
  try { cp.spawnSync('pkill', ['-9', '-f', path.join(store.HOME, 'tor')], { stdio: 'ignore' }); } catch {}
}

function removeLaunchers() {
  const dirs = [path.join(os.homedir(), '.local', 'bin')];
  if (process.env.PREFIX) dirs.push(path.join(process.env.PREFIX, 'bin'));
  for (const d of dirs) {
    for (const n of ['ghostchat', 'gchat']) {
      const f = path.join(d, n);
      try {
        const st = fs.lstatSync(f);
        if (st.isSymbolicLink()) {
          if (path.basename(fs.readlinkSync(f)) === 'ghostchat') fs.unlinkSync(f);
        } else if (fs.readFileSync(f, 'utf8').includes('bin/ghostchat.js')) {
          fs.unlinkSync(f);
        }
      } catch {}
    }
  }
}

function cleanShellRc() {
  for (const n of ['.bashrc', '.zshrc']) {
    const f = path.join(os.homedir(), n);
    try {
      const s = fs.readFileSync(f, 'utf8');
      const a = s.indexOf(MARK_START);
      const b = s.indexOf(MARK_END);
      if (a < 0 || b < a) continue;
      fs.writeFileSync(f, s.slice(0, a).replace(/\n+$/, '\n') + s.slice(b + MARK_END.length).replace(/^\n/, ''));
    } catch {}
  }
}

function removeApp() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
    const ours = pkg.name === 'ghostchat' && fs.existsSync(path.join(APP, 'bin', 'ghostchat.js'));
    if (!ours || APP === os.homedir() || APP === path.parse(APP).root) return false;
    fs.rmSync(APP, { recursive: true, force: true });
    return !fs.existsSync(APP);
  } catch { return false; }
}

function wipeAll() {
  killDaemons();
  store.wipe();
  removeLaunchers();
  cleanShellRc();
  return removeApp();
}

module.exports = { wipeAll };
