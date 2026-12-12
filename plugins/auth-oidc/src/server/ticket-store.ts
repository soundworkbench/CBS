import { randomBytes } from 'node:crypto';
import { TICKET_TTL_SECONDS } from './constants';

export interface TicketUserSummary {
  id: number | string;
  username: string;
  nickname: string;
  email: string | null;
}

export interface StoredTicketEntry {
  token: string;
  user: TicketUserSummary;
  origin: string;
  expiresAt: number;
}

const DEFAULT_MAX_TICKETS = 2048;

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * In-memory single-use ticket store (60s default TTL).
 * Tickets are consumed atomically on first redemption from their issuing origin.
 */
export class OneTimeTicketStore {
  private readonly entries = new Map<string, StoredTicketEntry>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(options?: { ttlSeconds?: number; maxEntries?: number }) {
    this.ttlMs = (options?.ttlSeconds ?? TICKET_TTL_SECONDS) * 1000;
    this.maxEntries = options?.maxEntries ?? DEFAULT_MAX_TICKETS;
  }

  public issue(
    payload: Omit<StoredTicketEntry, 'expiresAt'>,
    nowMs = Date.now(),
  ): { ticketId: string; expiresAt: number } {
    this.pruneExpired(nowMs);

    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }

    const ticketId = base64Url(randomBytes(32));
    const expiresAt = nowMs + this.ttlMs;
    this.entries.set(ticketId, { ...payload, expiresAt });
    return { ticketId, expiresAt };
  }

  public consume(ticketId: string | undefined, origin: string, nowMs = Date.now()): StoredTicketEntry | null {
    if (!ticketId) return null;
    const entry = this.entries.get(ticketId);
    if (!entry || entry.origin !== origin) return null;
    this.entries.delete(ticketId);
    if (entry.expiresAt <= nowMs) {
      return null;
    }
    return entry;
  }

  public pruneExpired(nowMs = Date.now()): void {
    for (const [id, entry] of this.entries.entries()) {
      if (entry.expiresAt <= nowMs) {
        this.entries.delete(id);
      }
    }
  }

  public size(): number {
    return this.entries.size;
  }

  public clear(): void {
    this.entries.clear();
  }
}
