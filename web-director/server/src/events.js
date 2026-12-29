import { EventEmitter } from 'node:events';

export const progressBus = new EventEmitter();
progressBus.setMaxListeners(0);

export function emitProgress(channel, payload) {
  progressBus.emit(channel, payload);
}
