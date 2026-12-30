'use strict';
const os = require('os');
const cp = require('child_process');
const store = require('./store');

const DEFAULT_REPO = 'https://github.com/carsonsec/ghostchat.git';

function detectHost() {
  if (process.env.GHOST_HOST) return process.env.GHOST_HOST;
  const cfg = store.config();
  if (cfg.host) return cfg.host;
  const c = [];
  try {
    for (const list of Object.values(os.networkInterfaces()))
      for (const a of list || []) if (a.family === 'IPv4' && !a.internal) c.push(a.address);
  } catch {}
  if (!c.length) {
    try {
      const o = cp.execSync('ip -4 -o addr show 2>/dev/null || ifconfig 2>/dev/null', { encoding: 'utf8', timeout: 1500 });
      for (const m of o.matchAll(/inet (?:addr:)?(\d+\.\d+\.\d+\.\d+)/g)) if (!m[1].startsWith('127.')) c.push(m[1]);
    } catch {}
  }
  const priv = c.find(a => /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a));
  return priv || c[0] || null;
}

const parseLink = s => {
  const m = String(s).trim().match(/^ghost:\/\/([^\/:#\s]+):(\d{1,5})(?:\/([^#\s]*))?(?:#([0-9a-fA-F]{16,64}))?$/);
  return m ? { host: m[1], port: Number(m[2]), name: m[3] ? decodeURIComponent(m[3]) : null, pin: m[4] ? m[4].toLowerCase() : null } : null;
};
function parseAddr(s) {
  const l = parseLink(s); if (l) return l;
  const m = String(s).trim().match(/^([^\/:#\s]+):(\d{1,5})$/);
  return m ? { host: m[1], port: Number(m[2]), name: null, pin: null } : null;
}

function build({ name, host, port, fp, tor }) {
  const repo = store.config().repo || DEFAULT_REPO;
  const link = `ghost://${host || '<YOUR_IP>'}:${port}/${name}#${fp}`;
  const t = tor ? ' tor' : '';
  const tail = `git clone ${repo} ~/ghostchat && bash ~/ghostchat/install.sh && node ~/ghostchat/bin/ghostchat.js join '${link}'`;
  const lines = [
    { s: "Hey type /info to see the commands, this is the commands to give for those who don't have GhostChat installed, so they can merge:" },
    { s: '• Termux', bullet: true }, { s: `pkg update -y && pkg install -y nodejs git${t} && ${tail}`, cmd: true },
    { s: '• Kali', bullet: true }, { s: `sudo apt update && sudo apt install -y nodejs git${t} && ${tail}`, cmd: true },
    { s: '• Parrot', bullet: true }, { s: `sudo apt update && sudo apt install -y nodejs git${t} && ${tail}`, cmd: true },
    { s: '• Ubuntu / Debian', bullet: true }, { s: `sudo apt update && sudo apt install -y nodejs git${t} && ${tail}`, cmd: true },
    { s: '• Arch / Manjaro', bullet: true }, { s: `sudo pacman -Sy --noconfirm nodejs npm git${t} && ${tail}`, cmd: true },
    { s: '• macOS', bullet: true }, { s: `brew install node git${t} && ${tail}`, cmd: true },
    { s: '• Already installed', bullet: true }, { s: `ghostchat  or  gchat  ->  [2]   (or: ghostchat join '${link}')`, cmd: true },
    { s: 'The room code is NOT inside the link: send it to your friends through another channel.' },
  ];
  if (tor) lines.push({ s: 'Tor room: reachable about 2 minutes after Tor connects. GhostChat starts Tor for your friends.' });
  if (!host && !tor) lines.push({ s: 'Could not detect your IP. Run: ghostchat config host <ip-or-domain>, then /invite again.' });
  return lines;
}

module.exports = { detectHost, parseLink, parseAddr, build };
