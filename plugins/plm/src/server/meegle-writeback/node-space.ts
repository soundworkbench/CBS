import { createHash } from 'node:crypto';

// Pin the single approved project space without shipping the private routing key.
export function isNodeSpace(space: string) {
  return createHash('sha256').update(space).digest('hex') ===
    'e5f994d9f275d6b16edc4fcbd7f9fd4de54016fc9a088bdff46dec8dd5602343';
}
