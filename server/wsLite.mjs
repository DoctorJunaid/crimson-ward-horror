import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

export class WsClient extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.closed = false;
    this.buffer = Buffer.alloc(0);
    this.fragBuffers = [];
    this.fragOpcode = 0;

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this.handleData(chunk));
    socket.on('error', () => this.terminate());
    socket.on('close', () => this.terminate());
  }

  sendJson(obj) {
    if (this.closed || this.socket.destroyed || !this.socket.writable) return;
    try {
      const buf = Buffer.from(JSON.stringify(obj), 'utf8');
      this.socket.write(encodeFrame(0x1, buf));
    } catch {
      this.terminate();
    }
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    if (this.socket.writable) {
      const reasonBuf = Buffer.from(reason, 'utf8');
      const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      try {
        this.socket.write(encodeFrame(0x8, payload));
      } catch {
        // ignore write errors during close
      }
      this.socket.end();
    }
    this.terminate();
  }

  terminate() {
    if (this.closed) return;
    this.closed = true;
    this.buffer = Buffer.alloc(0);
    this.fragBuffers = [];
    if (!this.socket.destroyed) {
      this.socket.destroy();
    }
    this.emit('close');
  }

  handleData(chunk) {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > 1048576n) {
          this.close(1009, 'Frame too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > 1048576) {
        this.close(1009, 'Frame too large');
        return;
      }

      const maskLen = masked ? 4 : 0;
      const totalLen = offset + maskLen + payloadLen;
      if (this.buffer.length < totalLen) return;

      let payload;
      if (masked) {
        const maskKey = this.buffer.subarray(offset, offset + 4);
        const raw = this.buffer.subarray(offset + 4, totalLen);
        payload = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = raw[i] ^ maskKey[i & 3];
        }
      } else {
        payload = Buffer.from(this.buffer.subarray(offset, totalLen));
      }

      this.buffer = this.buffer.subarray(totalLen);

      if (opcode === 0x8) {
        this.close();
        return;
      }
      if (opcode === 0x9) {
        if (!this.closed && this.socket.writable) {
          this.socket.write(encodeFrame(0xA, payload));
        }
        continue;
      }
      if (opcode === 0xA) {
        continue;
      }

      if (opcode !== 0x0) {
        this.fragOpcode = opcode;
        this.fragBuffers = [payload];
      } else {
        this.fragBuffers.push(payload);
      }

      if (fin) {
        const full =
          this.fragBuffers.length === 1
            ? this.fragBuffers[0]
            : Buffer.concat(this.fragBuffers);
        const msgOpcode = this.fragOpcode;
        this.fragBuffers = [];
        this.fragOpcode = 0;

        if (msgOpcode === 0x1) {
          this.emit('message', full.toString('utf8'));
        }
      }
    }
  }
}

export class WsLiteServer extends EventEmitter {
  constructor() {
    super();
    this.clients = new Set();
  }

  attach(httpServer, wsPath = '/ws') {
    httpServer.on('upgrade', (req, socket, _head) => {
      const url = req.url || '/';
      if (!url.startsWith(wsPath)) {
        return;
      }

      const key = req.headers['sec-websocket-key'];
      if (!key || Array.isArray(key)) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }

      const accept = createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${accept}`,
          '\r\n',
        ].join('\r\n')
      );

      const client = new WsClient(socket);
      this.clients.add(client);
      client.on('close', () => {
        this.clients.delete(client);
      });
      this.emit('connection', client, req);
    });
  }
}
