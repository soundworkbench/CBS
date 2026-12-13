export class DraftEbomServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DraftEbomServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as Record<string, any>;
  if (err.name === 'SequelizeUniqueConstraintError') return true;
  if (err.code === '23505' || err.parent?.code === '23505' || err.original?.code === '23505') {
    return true;
  }
  const msg = String(err.message ?? '').toLowerCase();
  return msg.includes('unique constraint') || msg.includes('duplicate key');
}
