import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

const hadExplicitEnv = Boolean(process.env.RD_PLM_VAULT_DIR?.trim());
const previousValue = process.env.RD_PLM_VAULT_DIR;
let createdTempDir: string | null = null;

if (!hadExplicitEnv) {
  createdTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-vitest-vault-'));
  process.env.RD_PLM_VAULT_DIR = createdTempDir;
}

afterAll(() => {
  if (createdTempDir) {
    if (previousValue === undefined) delete process.env.RD_PLM_VAULT_DIR;
    else process.env.RD_PLM_VAULT_DIR = previousValue;
    fs.rmSync(createdTempDir, { recursive: true, force: true });
    createdTempDir = null;
  }
});
