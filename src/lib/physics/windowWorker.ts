/**
 * The land's window sampled off the main thread: a request in, n × n heights out (session.ts starts it; modelled on
 * map/tilesWorker.ts).
 */
import { elevation } from '../terrainMath';
import { sampleWindow } from './world';

export type WindowRequest = { id: number; x0: number; z0: number; n: number; s: number; oy: number; seed: number };
export type WindowReply = { id: number; h: ArrayBuffer };

type WorkerScope = {
  onmessage: ((e: MessageEvent<WindowRequest>) => void) | null;
  postMessage(message: WindowReply, transfer: Transferable[]): void;
};

const scope = self as unknown as WorkerScope;

scope.onmessage = (e) => {
  const { id, x0, z0, n, s, oy, seed } = e.data;
  const h = sampleWindow((x, z) => elevation(x, z, seed, 0), x0, z0, n, s, oy);
  scope.postMessage({ id, h: h.buffer as ArrayBuffer }, [h.buffer]);
};
