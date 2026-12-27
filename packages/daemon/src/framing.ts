// Purpose: Frames binary RPC messages over a stream shared by Unix sockets and Windows pipes.

import type { Socket } from "node:net";
import { deserialize, serialize } from "node:v8";

const maxFrame = 128 * 1024 * 1024;

export function send(socket: Socket, value: unknown): void {
  const body = serialize(value);
  if (body.length > maxFrame) {
    throw new Error("The daemon message exceeds the local RPC frame limit");
  }
  const header = Buffer.alloc(4);
  header.writeUInt32BE(body.length);
  socket.cork();
  socket.write(header);
  socket.write(body);
  socket.uncork();
}

/** Sends a framed message only when the socket is writable, destroying the socket on write error. */
export function sendSafe(socket: Socket, value: unknown): boolean {
  if (socket.destroyed || !socket.writable) {
    return false;
  }
  try {
    send(socket, value);
    return true;
  } catch {
    socket.destroy();
    return false;
  }
}

export function receive(socket: Socket, listener: (value: unknown) => void): void {
  const header = Buffer.alloc(4);
  let frame = header;
  let filled = 0;
  socket.on("data", (chunk: Buffer) => {
    try {
      let cursor = 0;
      while (cursor < chunk.length && !socket.destroyed) {
        const length = Math.min(frame.length - filled, chunk.length - cursor);
        chunk.copy(frame, filled, cursor, cursor + length);
        filled += length;
        cursor += length;
        if (filled !== frame.length) {
          continue;
        }
        filled = 0;
        if (frame === header) {
          const size = header.readUInt32BE();
          if (size === 0 || size > maxFrame) {
            throw new Error("Invalid local RPC frame length");
          }
          frame = Buffer.allocUnsafe(size);
        } else {
          const value: unknown = deserialize(frame);
          frame = header;
          listener(value);
        }
      }
    } catch (error) {
      socket.destroy(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
