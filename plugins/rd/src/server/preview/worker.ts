import { parentPort, workerData } from 'node:worker_threads';
import wasm from 'node-unrar-js/dist/js/unrar.wasm';
import { InvalidPreviewEntry } from './archive';
import { processPreview } from './process';

processPreview(workerData, wasm.buffer as ArrayBuffer).then(
  result => parentPort!.postMessage(result),
  error => parentPort!.postMessage(error instanceof InvalidPreviewEntry ? 'ECAD_PREVIEW_INVALID_ENTRY' : null),
);
