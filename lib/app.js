'use strict';
const net = require('net');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const ui = require('./ui');
const store = require('./store');
const C = require('./crypto');
const roomLib = require('./room');
const invite = require('./invite');
const tor = require('./tor');
const panic = require('./panic');
const { Session } = require('./client');
const { RoomServer } = require('./server');

const { PAL, paint } = ui;
const SCRIPT = path.join(__dirname, '..', 'bin', 'ghostchat.js');
let localServer = null;

const probe = port => new Promise(res => {
  const s = net.connect({ host: '127.0.0.1', port });
  const done = v => { s.destroy(); res(v); };
  s.setTimeout(500, () => done(false)); s.once('connect', () => done(true)); s.once('error', () => done(false));
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitPort(port, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (await probe(port)) return true; await sleep(150); } return false; }
const isFree = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '0.0.0.0', () => s.close(() => res(true))); });
async function pickPort() {
  const forced = Number(process.env.GHOST_PORT || store.config().port);
  if (forced) return forced;
  for (let i = 0; i < 40; i++) { const p = 20000 + Math.floor(Math.random() * 40000); if (await isFree(p)) return p; }
  throw new Error('No free port found');
}
async function spawnDaemon(room) {
  const id = store.roomId(room.name);
  const fd = fs.openSync(path.join(store.LOGS, id + '.log'), 'a', 0o600);
  const child = cp.spawn(process.execPath, [SCRIPT, '--daemon', id], { detached: true, stdio: ['ignore', fd, fd], env: process.env });
  child.unref(); fs.closeSync(fd);
  if (!(await waitPort(room.port, 8000))) throw new Error('The background room did not start (see ' + path.join(store.LOGS, id + '.log') + ')');
}
async function startLocal(room) { localServer = new RoomServer(room); await localServer.start(); }
async function cleanupStale() {
  for (const r of store.listRooms()) {
    if (r.bg || (localServer && localServer.id === store.roomId(r.name))) continue;
    if (!(await probe(r.port))) store.deleteRoom(store.roomId(r.name));
  }
}
async function askUntil(label, validate, opt) {
  for (;;) {
    const v = await ui.ask(label, opt);
    if (v === null) return null;
    const r = validate(v);
    if (r === true) return v;
    ui.write(paint(PAL.red, '    ' + r) + '\n');
  }
}
async function fail(msg) { ui.write('\n' + paint(PAL.red, msg) + '\n'); await ui.anyKey('Press any key to go back...'); }
const yesNo = async (q, no = 'No, cancel') => {
  ui.write(ui.question(q) + '\n' + ui.option(1, 'Yes') + '\n' + ui.option(2, no) + '\n');
  return (await ui.pressKey(['1', '2'])) === '1';
};

async function home(joinPre) {
  let pre = joinPre;
  for (;;) {
    if (pre) { const p = pre; pre = null; await joinFlow(p); continue; }
    await cleanupStale();
    const bg = store.listRooms().filter(r => r.bg);
    const panicKey = bg.length ? '4' : '3';
    ui.clear(); ui.banner();
    ui.write(ui.option(1, 'Create new room') + '\n' + ui.option(2, 'Access a room with credentials') + '\n');
    if (bg.length) ui.write(ui.option(3, 'Your rooms active in background') + '\n');
    ui.write(ui.option(panicKey, 'Panic mode') + '\n');
    const k = await ui.pressKey(bg.length ? ['1', '2', '3', '4', 'q'] : ['1', '2', '3', 'q']);
    if (k === '1') await createFlow();
    else if (k === '2') await joinFlow();
    else if (k === panicKey) { if (await panicFlow()) return; }
    else if (k === '3') await bgFlow();
    else return;
  }
}

async function createFlow() {
  ui.screen('Create new room');
  const name = await askUntil(ui.field('Room name'), v =>
    !store.ROOM_RE.test(v) ? '2-24 chars: letters, numbers, _ . -'
      : store.readRoom(store.roomId(v)) ? 'Name already used here' : true);
  if (name === null) return;
  let code = await askUntil(ui.field('Room code'), v => v === '' || v.length >= 8 || 'Min 8 characters (empty = auto)');
  if (code === null) return;
  if (code === '') { code = C.rand(15).toString('base64url'); ui.write(paint(PAL.dim, '    generated code: ') + paint(PAL.cyan, code) + '\n'); }
  const user = await askUntil(ui.field('Your username'), v => store.USER_RE.test(v) || '2-20 chars: letters, numbers, _ . -');
  if (user === null) return;
  const sum = paint(PAL.dim, `${name} · ${user}`);

  let level = 0;
  for (;;) {
    ui.screen('Create new room'); ui.write(sum + '\n\n');
    ui.write(ui.question('Choose a type of protection:') + '\n');
    for (const n of [1, 2, 3, 4]) ui.write(ui.option(n, C.LEVELS[n].name, C.LEVELS[n].info) + '\n');
    const lv = await ui.pressKey(['1', '2', '3', '4']);
    if (lv === '\x03') return;
    if (lv === '4' && !tor.find()) {
      ui.write('\n' + paint(PAL.amber, 'Tor is not installed. Install it:') + '\n');
      for (const l of tor.HELP) ui.write(paint(PAL.dim, l) + '\n');
      ui.write(paint(PAL.dim, 'Then choose [4] again.') + '\n');
      await ui.anyKey();
      continue;
    }
    level = Number(lv);
    break;
  }

  ui.screen('Create new room'); ui.write(sum + '\n\n');
  ui.write(ui.question('Background room?') + '\n' + ui.option(1, 'Yes', 'Keeps running after exit') + '\n' + ui.option(2, 'No', 'Deleted when you exit') + '\n');
  const b = await ui.pressKey(['1', '2']); if (b === '\x03') return;
  const bg = b === '1';

  ui.screen('Create new room'); ui.write(sum + '\n\n');
  if (!(await yesNo('Create room?'))) return;

  ui.screen('Creating room');
  ui.write(paint(PAL.dim, 'Generating keys...\n'));
  let room, port;
  try {
    port = await pickPort();
    room = await roomLib.create({ name, owner: user, code, level, bg, port });
    store.writeRoom(room);
    if (room.tor) {
      ui.write(paint(PAL.dim, 'Starting Tor...\n'));
      const id = store.roomId(name);
      if (bg) room.onion = await tor.provision(id, port);
      else room.onion = (await tor.startHidden(id, port)).onion;
      store.writeRoom(room);
    }
    if (bg) await spawnDaemon(room); else await startLocal(room);
  } catch (e) { tor.stopAll(); store.deleteRoom(store.roomId(name)); return fail('Could not create the room: ' + e.message); }

  const fp = C.fpOf(C.unb64(room.serverPub));
  const sess = new Session({ host: '127.0.0.1', port, pin: fp, room: name, user, device: store.device(),
    ownerKey: C.edPrivFromDer(C.unb64(room.serverPriv)) });
  try { await sess.connect(); } catch (e) { await cleanupLocal(room); return fail('Could not open the room: ' + e.message); }
  const ictx = { name, host: room.tor ? room.onion : invite.detectHost(), port, fp, tor: !!room.tor };
  await runChat(sess, { room: name, owner: true, bg, level, ictx, intro: invite.build(ictx) });
  await cleanupLocal(room);
}
async function cleanupLocal(room) {
  if (localServer) { localServer.stop('host-offline'); tor.stopAll(); store.deleteRoom(store.roomId(room.name)); localServer = null; }
}

async function verifyFp(name, host, port, fp, pinned) {
  if (pinned) return true;
  const k = store.lookupRoom(name);
  if (k && k.host === host && k.port === port) {
    if (k.fp === fp) return true;
    throw new Error('The server key CHANGED since your last visit. Refusing to connect (possible man-in-the-middle).');
  }
  ui.write('\n' + paint(PAL.amber, 'Verify this key with the owner:') + '\n  ' + paint(PAL.cyan, C.fmtFp(fp)) + '\n\n');
  return yesNo('Trust this server?');
}
const DENIED = {
  auth: 'Access denied. Check your details.',
  banned: 'You are banned from this room.',
  name: 'Username not available here.',
  denied: 'The owner denied your request.',
  timeout: 'Approval timed out.',
};
async function joinFlow(pre = {}) {
  ui.screen('Access a room');
  let name = pre.name || null;
  if (name) ui.write(ui.field('Room name') + name + '\n');
  else { name = await askUntil(ui.field('Room name'), v => store.ROOM_RE.test(v) || 'Invalid room name'); if (name === null) return; }
  const code = await askUntil(ui.field('Room code'), v => v.length > 0 || 'Required', { mask: true });
  if (code === null) return;
  const user = await askUntil(ui.field('Your username'), v => store.USER_RE.test(v) || '2-20 chars: letters, numbers, _ . -');
  if (user === null) return;

  let target = pre.host ? { host: pre.host, port: pre.port, pin: pre.pin } : null;
  if (!target) { const k = store.lookupRoom(name); if (k) target = { host: k.host, port: k.port, pin: k.fp }; }
  if (!target) {
    ui.write(paint(PAL.dim, '    Paste the invite address') + '\n');
    const a = await askUntil(ui.field('Room address'), v => !!invite.parseAddr(v) || 'Invalid address');
    if (a === null) return;
    const p = invite.parseAddr(a); target = { host: p.host, port: p.port, pin: p.pin };
  }
  ui.write('\n');
  if (!(await yesNo('Enter the room?'))) return;

  const onion = target.host.endsWith('.onion');
  let socks = store.config().socks;
  if (onion) {
    ui.write(paint(PAL.dim, '\nStarting Tor...\n'));
    try { socks = await tor.startClient(p => ui.write('\r' + paint(PAL.dim, 'Tor ' + p + '%  '))); }
    catch (e) { return fail(tor.find() ? e.message : 'Tor is not installed. Install it:\n' + tor.HELP.join('\n')); }
    ui.write('\n');
  }
  ui.write(paint(PAL.dim, '\nConnecting...\n'));
  const sess = new Session({ host: target.host, port: target.port, pin: target.pin, room: name, user, code,
    device: store.device(onion ? target.host : null), socks, verifyFp: fp => verifyFp(name, target.host, target.port, fp, target.pin) });
  sess.on('wait', () => ui.write(paint(PAL.amber, 'Waiting for owner approval...\n')));
  let ok;
  try { ok = await sess.connect(); }
  catch (e) { return fail(e.denied ? (DENIED[e.denied] || 'Access denied.') : e.message); }
  store.rememberRoom(name, { host: target.host, port: target.port, fp: sess.fp });
  await runChat(sess, { room: name, owner: false, bg: false, level: ok.level,
    intro: [{ s: `Connected to ${name}. Type /info to see the commands.` }] });
}

async function panicFlow() {
  ui.screen('Panic mode');
  ui.write(paint(PAL.red, 'This deletes ALL rooms, keys and data,') + '\n' + paint(PAL.red, 'and removes GhostChat from this device.') + '\n\n');
  if (!(await yesNo('Wipe everything and uninstall?'))) return false;
  ui.write(paint(PAL.dim, '\nWiping...\n'));
  if (localServer) { localServer.stop('host-offline'); localServer = null; }
  tor.stopAll();
  const removed = panic.wipeAll();
  ui.write(paint(PAL.green, removed ? 'Done. GhostChat is gone.' : 'Data wiped. Delete the app folder.') + '\n');
  await ui.anyKey('Press any key to exit...');
  return true;
}

async function bgFlow() {
  ui.screen('Background rooms');
  const list = store.listRooms().filter(r => r.bg).slice(0, 9);
  const alive = await Promise.all(list.map(r => probe(r.port)));
  ui.write(ui.question('Your rooms:') + '\n');
  list.forEach((r, i) => ui.write(ui.option(i + 1, r.name, `${C.LEVELS[r.level].name} · ` + (alive[i] ? 'running' : 'stopped')) + '\n'));
  ui.write(ui.option(0, 'Back') + '\n');
  const k = await ui.pressKey(['0', ...list.map((_, i) => String(i + 1))]);
  if (k === '0' || k === '\x03') return;
  const i = Number(k) - 1, room = list[i];
  if (!alive[i]) {
    ui.write(paint(PAL.dim, '\nStarting the room...\n'));
    try { await spawnDaemon(room); } catch (e) { return fail(e.message); }
  }
  const fp = C.fpOf(C.unb64(room.serverPub));
  const sess = new Session({ host: '127.0.0.1', port: room.port, pin: fp, room: room.name, user: room.owner, device: store.device(),
    ownerKey: C.edPrivFromDer(C.unb64(room.serverPriv)) });
  try { await sess.connect(); } catch (e) { return fail(e.message); }
  const ictx = { name: room.name, host: room.tor ? room.onion : invite.detectHost(), port: room.port, fp, tor: !!room.tor };
  await runChat(sess, { room: room.name, owner: true, bg: true, level: room.level, ictx,
    intro: [{ s: `Connected to ${room.name} (background room). /exit leaves it running, /deleteroom closes it for good.` }] });
}

const KIND = { ok: PAL.lilac, err: PAL.red, warn: PAL.amber, info: PAL.cyan };
const sysItem = (text, kind = 'ok') => ({ k: 'sys', kind, lines: String(text).split('\n').map(s => ({ s })) });

function wrapText(s, w) {
  const res = [];
  for (const para of s.split('\n')) {
    if (!para) { res.push(''); continue; }
    let line = '';
    for (const word of para.split(' ')) {
      let wd = [...word];
      if (line && [...line].length + 1 + wd.length <= w) { line += ' ' + word; continue; }
      if (!line && wd.length <= w) { line = word; continue; }
      if (line) { res.push(line); line = ''; }
      while (wd.length > w) { res.push(wd.slice(0, w).join('')); wd = wd.slice(w); }
      line = wd.join('');
    }
    res.push(line);
  }
  return res;
}
function header(user, room, st) {
  const Cw = ui.cols();
  const maxRoom = Math.max(3, Cw - 1 - (11 + [...user].length));
  let r = [...room]; if (r.length > maxRoom) r = r.slice(0, maxRoom - 1).concat('…');
  const f = PAL.frame;
  const who = st === 'sys' ? ui.bold(ui.gradText(user)) : ui.bold(paint(ui.userColor(user), user));
  const mark = st === 'sys' ? paint(PAL.green, '✓') : ui.dot(st);
  return paint(f, '┌──(') + who + paint(f, '㉿') + paint(PAL.lilac, r.join('')) + paint(f, ')-(') + mark + paint(f, ')');
}
function infoLines(ctx) {
  const L = [['/info', 'Show this menu'], ['/exit', 'Exit the room']];
  if (ctx.owner) L.push(['/deleteroom', 'Delete the room'], ['/lockroom', 'Block users from being able to write in chat'],
    ['/unlockroom', 'Unblock users so they can write in chat'], ['/ban (user)', 'Ban a user from chat'], ['/unban (user)', 'Unban a user from chat']);
  if (ctx.owner && ctx.level === 3) L.push(['/accept (user)', 'Approve a device waiting to join'], ['/deny (user)', 'Reject a device waiting to join']);
  L.push(['/users', 'List who is online']);
  if (ctx.owner) L.push(['/invite', 'Show the join commands again']);
  L.push(['/clear', 'Clear the screen']);
  return L.map(([c, d]) => ({ s: `${c} - ${d}`, info: true }));
}

function runChat(sess, ctx) {
  return new Promise(resolve => {
    const items = [{ k: 'sys', kind: 'ok', lines: ctx.intro }];
    let top = 0, lastStart = 0, queued = false, exiting = false, finished = false; 
    const ed = new ui.Editor({ prompt: paint(PAL.violet, '=> '), pinned: true });

    const buildRows = () => {
      const Cw = ui.cols(), rowsOut = [];
      for (const it of items) {
        if (it.k === 'msg') {
          rowsOut.push({ s: header(it.user, ctx.room, it.ref ? it.ref.st : it.st), n: 1 });
          for (const ln of wrapText(ui.clean(it.text), Cw)) rowsOut.push({ s: paint(PAL.white, ln), n: 1 });
        } else {
          rowsOut.push({ s: header('ghostchat', ctx.room, 'sys'), n: 1 });
          const col = KIND[it.kind] || KIND.ok;
          for (const l of it.lines) {
            const t = ui.clean(l.s);
            if (l.cmd) rowsOut.push({ s: paint(PAL.cyan, t), n: Math.max(1, Math.ceil([...t].length / Cw)) });
            else if (l.bullet) rowsOut.push({ s: ui.bold(paint(PAL.violet, t)), n: 1 });
            else if (l.info) {
              const [c, ...d] = t.split(' - ');
              for (const w of wrapText(c + ' - ' + d.join(' - '), Cw)) rowsOut.push({ s: w.startsWith(c) ? paint(PAL.cyan, c) + paint(PAL.white, w.slice(c.length)) : paint(PAL.white, w), n: 1 });
            } else for (const w of wrapText(t, Cw)) rowsOut.push({ s: paint(col, w), n: 1 });
          }
        }
      }
      return rowsOut;
    };
    const draw = () => {
      const avail = Math.max(1, ui.rows() - 1), all = buildRows();
      let start, end, used = 0;
      const fromBottom = () => { end = all.length; start = end; used = 0; while (start > 0 && used + all[start - 1].n <= avail) { start--; used += all[start].n; } };
      if (top === null) fromBottom();
      else {
        top = Math.max(0, Math.min(top, all.length - 1));
        start = top; end = start;
        while (end < all.length && used + all[end].n <= avail) { used += all[end].n; end++; }
        if (end >= all.length) { top = null; fromBottom(); }
      }
      lastStart = start;
      let buf = '\x1b[?25l\x1b[H\x1b[J', row = 1;
      for (let i = start; i < end; i++) { buf += `\x1b[${row};1H` + all[i].s; row += all[i].n; }
      ui.write(buf); ed.render(); ui.write('\x1b[?25h');
    };
    const redraw = () => { if (queued) return; queued = true; setImmediate(() => { queued = false; if (!finished) draw(); }); };
    const push = (text, kind) => { items.push(sysItem(text, kind)); redraw(); };

    const finish = () => {
      if (finished) return; finished = true;
      unkey(); process.stdout.removeListener('resize', redraw);
      sess.removeAllListeners(); sess.on('error', () => {}); sess.close();
      ui.clear(); resolve();
    };
    const doExit = () => {
      if (exiting) return; exiting = true;
      push('Leaving the room...', 'ok');
      if (ctx.owner && !ctx.bg) { sess.cmd('deleteroom', '', { quiet: true }); setTimeout(finish, 800); }
      else setTimeout(finish, 450);
    };

    sess.on('msg', m => { items.push({ k: 'msg', user: m.from, text: m.text, st: 'green' }); redraw(); });
    sess.on('sys', s => push(s.text, s.kind));
    sess.on('status', redraw);
    sess.on('offline', () => push('Connection lost, reconnecting...', 'warn'));
    sess.on('reconnected', () => push('Reconnected.', 'ok'));
    sess.on('closed', reason => {
      if (exiting) return finish();
      const T = { deleted: ctx.owner ? null : 'The owner deleted the room.', banned: 'You have been banned from this room.',
        'host-offline': 'The host closed the room.', replaced: 'This session was replaced by another login.' };
      const text = T[reason] === undefined ? 'Disconnected.' : T[reason];
      if (text) push(text, 'err');
      setTimeout(finish, reason === 'deleted' && ctx.owner ? 900 : 2200);
    });

    const handle = t => {
      if (t[0] === '/') {
        top = null;
        const parts = t.slice(1).split(/\s+/); let name = parts.shift().toLowerCase(), arg = parts.join(' ');
        if (name === 'delete' && arg.toLowerCase() === 'room') { name = 'deleteroom'; arg = ''; }
        switch (name) {
          case 'info': items.push({ k: 'sys', kind: 'ok', lines: infoLines(ctx) }); return redraw();
          case 'clear': items.length = 0; top = null; return redraw();
          case 'invite':
            if (!ctx.owner || !ctx.ictx) return push('Only the room owner can use this command.', 'err');
            items.push({ k: 'sys', kind: 'ok', lines: invite.build(ctx.ictx) }); return redraw();
          case 'exit': case 'leave': case 'quit': return doExit();
          default: return sess.cmd(name, arg);
        }
      }
      top = null;
      if ([...t].length > 1500) return push('Message too long (max 1500 characters).', 'err');
      const m = sess.send(t);
      items.push({ k: 'msg', user: sess.user, text: t, ref: m }); redraw();
    };

    const unkey = ui.onKey((s, k) => {
      const r = ed.key(s, k);
      if (r === 'enter') { const t = ed.text().trim(); ed.remember(t); ed.clear(); if (t) handle(t); }
      else if (r === 'cancel') doExit();
      else if (r === 'pageup') { top = Math.max(0, (top === null ? lastStart : top) - Math.max(1, ui.rows() - 4)); redraw(); }
      else if (r === 'pagedown' && top !== null) { top += Math.max(1, ui.rows() - 4); redraw(); }
    });
    process.stdout.on('resize', redraw);
    ui.clear(); draw();
  });
}

async function runDaemon(id) {
  const room = store.readRoom(id);
  const log = m => console.log(new Date().toISOString() + ' ' + m);
  if (!room) { log('room file not found'); process.exit(1); }
  const srv = new RoomServer(room, { log });
  srv.on('deleted', () => { tor.stopAll(); setTimeout(() => process.exit(0), 300); });
  try { await srv.start(); } catch (e) { log('start failed: ' + e.code); process.exit(1); }
  room.pid = process.pid; store.writeRoom(room);
  if (room.tor) tor.startHidden(id, room.port).catch(() => log('tor failed to start'));
  const bye = () => { srv.stop('host-offline'); tor.stopAll(); process.exit(0); };
  process.on('SIGTERM', bye); process.on('SIGINT', bye);
}

async function run(opts = {}) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) { console.error('GhostChat needs an interactive terminal.'); process.exit(1); }
  process.on('exit', ui.restore);
  process.on('SIGTERM', () => process.exit(0));
  try { await home(opts.join); }
  finally { if (localServer) localServer.stop('host-offline'); tor.stopAll(); ui.clear(); ui.restore(); process.exit(0); }
}

module.exports = { run, runDaemon };
