'use strict';
const readline = require('readline');
const logo = require('./logo');

const out = process.stdout;
const NO_COLOR = !!process.env.NO_COLOR;
const MODE256 = process.env.GHOST_COLORS === '256';

function to256(r, g, b) {
  if (r === g && g === b) return r < 8 ? 16 : r > 248 ? 231 : Math.round((r - 8) / 247 * 24) + 232;
  return 16 + 36 * Math.round(r / 255 * 5) + 6 * Math.round(g / 255 * 5) + Math.round(b / 255 * 5);
}
const fg = (r, g, b) => NO_COLOR ? '' : MODE256 ? `\x1b[38;5;${to256(r, g, b)}m` : `\x1b[38;2;${r};${g};${b}m`;
const RESET = NO_COLOR ? '' : '\x1b[0m';
const paint = (rgb, s) => fg(rgb[0], rgb[1], rgb[2]) + s + RESET;
const bold = s => NO_COLOR ? s : `\x1b[1m${s}\x1b[22m`;

const PAL = {
  violet: [170, 110, 255], lilac: [212, 178, 255], deep: [120, 70, 210], dim: [125, 108, 165],
  white: [232, 228, 245], red: [255, 95, 110], yellow: [255, 205, 90], green: [110, 240, 150],
  cyan: [130, 215, 255], amber: [255, 190, 90], frame: [140, 100, 215],
};
const USER_COLORS = [[255, 140, 200], [140, 220, 255], [170, 255, 170], [255, 210, 130], [190, 160, 255], [255, 150, 150], [130, 255, 225]];
const userColor = u => { let h = 0; for (const c of u) h = (h * 31 + c.charCodeAt(0)) >>> 0; return USER_COLORS[h % USER_COLORS.length]; };

const lerp = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const STOPS = [[0, [248, 240, 255]], [0.16, [214, 180, 255]], [0.42, [150, 90, 235]],
  [0.56, [104, 52, 190]], [0.72, [178, 128, 246]], [1, [66, 32, 126]]];
function gradAt(t) {
  for (let i = 1; i < STOPS.length; i++) if (t <= STOPS[i][0]) {
    const [t0, c0] = STOPS[i - 1], [t1, c1] = STOPS[i];
    return lerp(c0, c1, (t - t0) / (t1 - t0));
  }
  return STOPS[STOPS.length - 1][1];
}
function metallic(lines) {
  const H = lines.length;
  return lines.map((ln, r) => {
    const base = gradAt(H > 1 ? r / (H - 1) : 0);
    let o = '';
    [...ln].forEach((ch, x) => {
      if (ch === ' ') { o += ch; return; }
      if (ch === '░') { o += paint([58, 36, 100], ch); return; }
      const k = 1 + 0.14 * Math.sin((x - r * 3) / 7);
      o += paint(base.map(v => Math.max(0, Math.min(255, Math.round(v * k)))), ch);
    });
    return o;
  });
}
function gradText(s) {
  const a = [...s];
  return a.map((ch, i) => paint(lerp([225, 195, 255], [140, 85, 225], a.length > 1 ? i / (a.length - 1) : 0), ch)).join('');
}

const write = s => out.write(s);
const strip = s => String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
const vlen = s => [...strip(s)].length;
const cols = () => out.columns || 80;
const rows = () => out.rows || 24;
const clear = () => write('\x1b[2J\x1b[3J\x1b[H');
const center = (s, w = cols()) => ' '.repeat(Math.max(0, Math.floor((w - vlen(s)) / 2))) + s;
const clean = s => String(s).replace(/\t/g, ' ').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');

function banner() {
  const C = cols();
  let lines, stem;
  if (C >= logo.FULL_W) { lines = logo.FULL; stem = lines[4].lastIndexOf('S&S') + 1; }
  else if (C >= logo.ONE_W) { lines = logo.melt(false); }
  else if (C >= logo.SMALL_W) { lines = logo.melt(true); }
  else { lines = ['GhostChat']; }
  write(metallic(lines).join('\n') + '\n\n');
  const credit = paint(PAL.violet, 'V 1.0.1') + ' ' + paint(PAL.lilac, '✦') + ' ' + paint(PAL.lilac, 'Developed by Car$on');
  const pad = lines === logo.FULL ? stem + 1 - vlen(credit)
    : Math.floor((Math.max(...lines.map(l => vlen(l))) - vlen(credit)) / 2);
  write(' '.repeat(Math.max(0, pad)) + credit + '\n\n\n');
}
function screen(title) {
  clear();
  write(paint(PAL.violet, '◆ ') + gradText('GhostChat') + paint(PAL.dim, ' ▸ ') + paint(PAL.lilac, title) + '\n\n');
}
const field = label => paint(PAL.violet, '[×]') + ' ' + paint(PAL.white, label + ' = ');
const question = text => paint(PAL.lilac, '✧') + ' ' + bold(paint(PAL.white, text));
const fit = (t, w) => { const a = [...t]; return a.length <= w ? t : a.slice(0, Math.max(1, w - 1)).join('') + '…'; };
const option = (n, text, extra) => paint(PAL.violet, `[${n}]`) + ' ' + paint(PAL.white, fit(text, cols() - 5)) +
  (extra ? '\n    ' + paint(PAL.dim, fit(extra, cols() - 5)) : '');
const dot = st => paint(st === 'green' ? PAL.green : st === 'yellow' ? PAL.yellow : PAL.red, '●');

let started = false;
const stack = [];
function startInput() {
  if (started) return;
  started = true;
  readline.emitKeypressEvents(process.stdin);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('keypress', (s, k) => { const h = stack[stack.length - 1]; if (h) h(s, k || {}); });
}
function onKey(h) { startInput(); stack.push(h); return () => { const i = stack.lastIndexOf(h); if (i >= 0) stack.splice(i, 1); }; }
function pressKey(valid) {
  write('\n' + paint(PAL.violet, '=> '));
  return new Promise(res => {
    const off = onKey((s, k) => {
      if (k.ctrl && k.name === 'c') { off(); write('\n'); return res('\x03'); }
      if (s && valid.includes(s.toLowerCase())) { off(); write(paint(PAL.white, s.toLowerCase()) + '\n'); res(s.toLowerCase()); }
    });
  });
}
function anyKey(msg = 'Press any key to continue...') {
  write('\n' + paint(PAL.dim, msg));
  return new Promise(res => { const off = onKey(() => { off(); res(); }); });
}
function restore() {
  try { if (process.stdin.isTTY) process.stdin.setRawMode(false); } catch {}
  write('\x1b[?25h\x1b[0m');
}

class Editor {
  constructor({ prompt, mask = false, initial = '', pinned = false }) {
    Object.assign(this, { prompt, mask, pinned });
    this.buf = [...initial]; this.pos = this.buf.length; this.scroll = 0; this.hist = []; this.hi = -1;
  }
  text() { return this.buf.join(''); }
  clear() { this.buf = []; this.pos = 0; this.scroll = 0; this.hi = -1; this.render(); }
  remember(t) { if (t && this.hist[0] !== t) this.hist.unshift(t); this.hist = this.hist.slice(0, 50); }
  key(s, k) {
    if (k.ctrl && k.name === 'c') return 'cancel';
    if (k.name === 'return' || k.name === 'enter') return 'enter';
    if (k.name === 'pageup' || k.name === 'pagedown') return k.name;
    const b = this.buf;
    if (k.ctrl) {
      if (k.name === 'u') { b.splice(0, this.pos); this.pos = 0; }
      else if (k.name === 'a') this.pos = 0;
      else if (k.name === 'e') this.pos = b.length;
      else if (k.name === 'k') b.splice(this.pos);
      else if (k.name === 'w') { let i = this.pos; while (i > 0 && b[i - 1] === ' ') i--; while (i > 0 && b[i - 1] !== ' ') i--; b.splice(i, this.pos - i); this.pos = i; }
    } else switch (k.name) {
      case 'backspace': if (this.pos > 0) b.splice(--this.pos, 1); break;
      case 'delete': b.splice(this.pos, 1); break;
      case 'left': if (this.pos > 0) this.pos--; break;
      case 'right': if (this.pos < b.length) this.pos++; break;
      case 'home': this.pos = 0; break;
      case 'end': this.pos = b.length; break;
      case 'up': if (this.hi + 1 < this.hist.length) { this.hi++; this.buf = [...this.hist[this.hi]]; this.pos = this.buf.length; } break;
      case 'down': if (this.hi > 0) { this.hi--; this.buf = [...this.hist[this.hi]]; this.pos = this.buf.length; } else if (this.hi === 0) { this.hi = -1; this.buf = []; this.pos = 0; } break;
      default:
        if (s && !k.meta && !k.ctrl && k.name !== 'escape' && k.name !== 'tab') {
          const ins = [...clean(s).replace(/\n/g, '')];
          this.buf.splice(this.pos, 0, ...ins); this.pos += ins.length;
        }
    }
    this.render();
    return null;
  }
  render() {
    const C = cols(), pl = vlen(this.prompt), avail = Math.max(5, C - pl - 1);
    if (this.pos < this.scroll) this.scroll = this.pos;
    if (this.pos - this.scroll > avail) this.scroll = this.pos - avail;
    const shown = this.mask ? this.buf.map(() => '•') : this.buf;
    const seg = shown.slice(this.scroll, this.scroll + avail).join('');
    const pre = this.pinned ? `\x1b[${rows()};1H` : '\r';
    write(pre + '\x1b[2K' + this.prompt + seg + `\x1b[${pl + (this.pos - this.scroll) + 1}G`);
  }
}

function ask(label, opt = {}) {
  return new Promise(res => {
    const ed = new Editor({ prompt: label, mask: opt.mask, initial: opt.initial || '' });
    ed.render();
    const off = onKey((s, k) => {
      const r = ed.key(s, k);
      if (r === 'enter') { off(); write('\n'); res(ed.text().trim()); }
      else if (r === 'cancel') { off(); write('\n'); res(null); }
    });
  });
}

module.exports = { fit, PAL, paint, bold, fg, RESET, userColor, metallic, gradText, write, strip, vlen, cols, rows, clear, center, clean,
  banner, screen, field, question, option, dot, onKey, pressKey, anyKey, restore, Editor, ask };
