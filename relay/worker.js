// Passes encrypted status updates from a computer to a phone.
//
//   PUT    /room/<id>   the computer stores its latest update
//   DELETE /room/<id>   the computer gives the room up
//   GET    /room/<id>   the phone opens a WebSocket: it gets the latest update at
//                       once, then each new one
//
// The relay never has the key, so it cannot read updates. The room ID is derived
// from that key and cannot be guessed. The first writer of a room owns it, and
// there are only a few rooms, so strangers cannot fill the relay.
import { DurableObject } from 'cloudflare:workers';

const MAX_BYTES = 8192;
const MAX_ROOMS = 5;
const MAX_PHONES = 10;
const DAY = 24 * 60 * 60 * 1000;

const sha256 = async (text) =>
  btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))));
const reply = (status) => new Response(null, { status });

export class Room extends DurableObject {
  async fetch(request) {
    const id = new URL(request.url).pathname.split('/').pop();
    const room = await this.ctx.storage.get(`room:${id}`);
    if (request.method === 'GET') return room ? this.connect(id, room) : reply(404);

    const writer = await sha256(request.headers.get('Authorization'));
    if (room && room.writer !== writer) return reply(403);
    if (request.method === 'DELETE') return this.remove(id);
    if (!room && (await this.ctx.storage.list({ prefix: 'room:' })).size >= MAX_ROOMS) return reply(507);
    return this.store(id, writer, await request.arrayBuffer());
  }

  async store(id, writer, body) {
    const room = { writer, at: Date.now(), data: btoa(String.fromCharCode(...new Uint8Array(body))) };
    await this.ctx.storage.put(`room:${id}`, room);
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + DAY);
    for (const socket of this.ctx.getWebSockets(id)) this.send(socket, room);
    return reply(204);
  }

  async remove(id) {
    await this.ctx.storage.delete(`room:${id}`);
    for (const socket of this.ctx.getWebSockets(id)) socket.close(1000, 'Sharing was turned off');
    return reply(204);
  }

  connect(id, room) {
    const open = this.ctx.getWebSockets(id);
    if (open.length >= MAX_PHONES) open[0].close(1013, 'Too many phones');
    const [phone, socket] = Object.values(new WebSocketPair());
    // Lets the relay sleep between updates while the phone stays connected.
    this.ctx.acceptWebSocket(socket, [id]);
    if (room.data) this.send(socket, room);
    return new Response(null, { status: 101, webSocket: phone });
  }

  send(socket, { at, data }) {
    try {
      socket.send(JSON.stringify({ age: (Date.now() - at) / 1000, data }));
    } catch {
      // It just disconnected.
    }
  }

  webSocketMessage() {} // phones only listen

  webSocketClose(socket) {
    socket.close();
  }

  /** Forgets updates after a week, but not who owns the room. */
  async alarm() {
    const rooms = await this.ctx.storage.list({ prefix: 'room:' });
    for (const [key, room] of rooms) {
      if (room.data && Date.now() - room.at > 7 * DAY) await this.ctx.storage.put(key, { ...room, data: null });
    }
    if (rooms.size) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}

export default {
  async fetch(request, env) {
    const { method, headers } = request;
    if (!/^\/room\/[0-9a-f]{32}$/.test(new URL(request.url).pathname)) return new Response('Session Island relay\n', { status: 404 });
    const isRead = method === 'GET' && headers.get('Upgrade') === 'websocket';
    const isWrite = ['PUT', 'DELETE'].includes(method) && /^Bearer [\w-]{43}$/.test(headers.get('Authorization') || '');
    if (!isRead && !isWrite) return reply(400);
    const size = Number(headers.get('Content-Length'));
    if (method === 'PUT' && !(size > 0 && size <= MAX_BYTES)) return reply(413);
    return env.ROOMS.get(env.ROOMS.idFromName('relay')).fetch(request);
  },
};
