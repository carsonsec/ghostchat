#!/usr/bin/env node
'use strict';
if (Number(process.versions.node.split('.')[0]) < 18) {
  console.error('GhostChat needs Node.js 18 or newer (found ' + process.version + ').');
  process.exit(1);
}
const VERSION = '1.0.0';
const a = process.argv.slice(2);

function help() {
  console.log(`GhostChat ${VERSION}  -  encrypted terminal chat, hosted by the room creator

  ghostchat                       open the menu            (also: gchat, open gchat)
  ghostchat join <ghost://link>   join a room from an invite link
  ghostchat config                show the configuration
  ghostchat config host <ip|domain>   address written in invite links (default: auto-detect)
  ghostchat config port <n>       fixed port for new rooms (default: random)
  ghostchat config repo <git-url> repository used in the install commands of invites
  ghostchat config socks <h:p>    SOCKS5 proxy for .onion hosts (default 127.0.0.1:9050)
  ghostchat wipe                  delete ALL local data (rooms, keys, device identity)
  ghostchat --version`);
}

(async () => {
  const cmd = a[0];
  if (cmd === '--version' || cmd === '-v') return console.log(VERSION);
  if (cmd === '--help' || cmd === '-h' || cmd === 'help') return help();
  if (cmd === '--daemon') return require('../lib/app').runDaemon(a[1]);
  if (cmd === 'config') {
    const store = require('../lib/store');
    if (a[1] && ['host', 'port', 'repo', 'socks'].includes(a[1])) {
      const v = a[1] === 'port' ? Number(a[2]) || null : a[2];
      store.setConfig(a[1], v);
    } else if (a[1]) { console.error('Unknown key. Use: host | port | repo | socks'); process.exit(1); }
    return console.log(JSON.stringify(store.config(), null, 2));
  }
  if (cmd === 'wipe') {
    const store = require('../lib/store');
    store.wipe(); return console.log('All GhostChat data deleted. (Background rooms keep running until you stop them: pkill -f "ghostchat.js --daemon")');
  }
  let join;
  if (cmd === 'join') {
    const p = require('../lib/invite').parseLink(a[1] || '');
    if (!p) { console.error("Usage: ghostchat join 'ghost://host:port/room#key'"); process.exit(1); }
    join = p;
  }
  await require('../lib/app').run({ join });
})();
