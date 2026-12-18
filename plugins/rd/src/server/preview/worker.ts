import { parentPort, workerData } from 'node:worker_threads';
import wasm from 'node-unrar-js/dist/js/unrar.wasm';
import { processPreview } from './process';

processPreview(workerData, wasm.buffer as ArrayBuffer).then(
  result => parentPort!.postMessage(result),
  () => parentPort!.postMessage(null),
);
