/// <reference types="vite/client" />
import { clientChunks } from '../package.json';

const modules = import.meta.glob('../src/client/{panels,ui}/*.tsx');
export function loadPluginChunk(id: keyof typeof clientChunks) {
  return modules['../' + clientChunks[id]]();
}
