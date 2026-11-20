'use strict';
/* Minimal WebSocket client (RFC 6455, text frames) for the Stream Deck plugin socket. Zero dependencies. */

const net = require('net');
const crypto = require('crypto');

// ------------------------------------------------------- minimal WebSocket client
function wsFrame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) {
    head = Buffer.from([0x80 | opcode, 0x80 | len]);
  } else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 0x80 | 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 0x80 | 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  const mask = crypto.randomBytes(4);
  const body = Buffer.alloc(len);
  for (let i = 0; i < len; i++) body[i] = payload[i] ^ mask[i % 4];
  return Buffer.concat([head, mask, body]);
}

function openSocket(port, { onopen, onmessage, onclose }) {
  const sock = net.connect(port, '127.0.0.1');
  const key = crypto.randomBytes(16).toString('base64');
  let buf = Buffer.alloc(0);
  let upgraded = false;
  let fragOp = 0;
  let frags = [];

  const api = {
    send(text) {
      if (!sock.destroyed) sock.write(wsFrame(0x1, Buffer.from(text, 'utf8')));
    },
    close() {
      sock.destroy();
    },
  };

  function parseFrames() {
    for (;;) {
      if (buf.length < 2) return;
      const fin = (buf[0] & 0x80) !== 0;
      const op = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        off = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < off + maskLen + len) return;
      let payload = buf.slice(off + maskLen, off + maskLen + len);
      if (masked) {
        const m = buf.slice(off, off + 4);
        payload = Buffer.from(payload.map((b, i) => b ^ m[i % 4]));
      }
      buf = buf.slice(off + maskLen + len);

      if (op === 0x8) { sock.destroy(); return; }
      if (op === 0x9) { if (!sock.destroyed) sock.write(wsFrame(0xA, payload)); continue; }
      if (op === 0xA) continue;
      if (op === 0x1 || op === 0x2) {
        if (fin) { if (op === 0x1) onmessage(payload.toString('utf8')); }
        else { fragOp = op; frags = [payload]; }
      } else if (op === 0x0) {
        frags.push(payload);
        if (fin) {
          if (fragOp === 0x1) onmessage(Buffer.concat(frags).toString('utf8'));
          frags = [];
        }
      }
    }
  }

  sock.on('connect', () => {
    sock.write(
      `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\n` +
        `Connection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
    );
  });
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    if (!upgraded) {
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      const head = buf.slice(0, end).toString('latin1');
      if (!/^HTTP\/1\.1 101/.test(head)) { console.error('WebSocket upgrade failed:', head.split('\r\n')[0]); sock.destroy(); return; }
      upgraded = true;
      buf = buf.slice(end + 4);
      onopen();
    }
    parseFrames();
  });
  sock.on('close', onclose);
  sock.on('error', (e) => console.error('socket error:', e.message));
  return api;
}

module.exports = { openSocket };
