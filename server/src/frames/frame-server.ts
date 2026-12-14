import { encodeFrameHeader } from '@beamng-passthrough/shared';
import { WebSocket, WebSocketServer } from 'ws';

import type { Frame, FrameSource } from './frame-source';

const STATS_INTERVAL_MS = 5000;

/**
 * Streams frames from a {@link FrameSource} to every browser connected to its socket.
 *
 * - The source only runs while at least one browser is connected.
 * - Latest frame wins: a client that is still receiving the previous frame is skipped rather
 *   than queued, so a slow browser gets fewer frames instead of falling behind.
 */
export class FrameServer {
  /** Attach with `wss.handleUpgrade`; it isn't bound to a port of its own. */
  readonly wss = new WebSocketServer({ noServer: true });

  #frameNumber = 0;
  #sent = 0;
  #dropped = 0;
  #statsTimer: NodeJS.Timeout | undefined;

  constructor(private readonly source: FrameSource) {
    this.wss.on('connection', socket => {
      console.log('frames: browser connected');
      if (this.wss.clients.size === 1) this.#start();
      socket.on('close', () => {
        console.log('frames: browser disconnected');
        if (this.wss.clients.size === 0) this.#stop();
      });
    });
  }

  #start() {
    this.#sent = this.#dropped = 0;
    this.source.start(frame => this.#broadcast(frame));
    this.#statsTimer = setInterval(() => {
      const fps = this.#sent / (STATS_INTERVAL_MS / 1000);
      console.log(`frames: sent ${this.#sent} (${fps.toFixed(1)}/s), dropped ${this.#dropped}`);
      this.#sent = this.#dropped = 0;
    }, STATS_INTERVAL_MS);
  }

  #stop() {
    this.source.stop();
    clearInterval(this.#statsTimer);
  }

  #broadcast(frame: Frame) {
    let message: Buffer | undefined;
    for (const client of this.wss.clients) {
      if (client.readyState !== WebSocket.OPEN || client.bufferedAmount > 0) {
        this.#dropped++;
        continue;
      }
      // Built on first use and shared by every client; `frame.rgba` isn't valid after we return.
      message ??= Buffer.concat([encodeFrameHeader(frame.width, frame.height, this.#frameNumber), frame.rgba]);
      client.send(message);
      this.#sent++;
    }
    this.#frameNumber++;
  }
}
