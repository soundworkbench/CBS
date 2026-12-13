import type { Conflict, Transition } from '../contracts';

interface Pending {
  conflictId: string;
  version: number;
  transition: Transition;
}
interface WalkState {
  status: 'idle' | 'sending' | 'saved' | 'refused' | 'decided_elsewhere';
  pending: Pending | null;
  review: { row: Conflict; transition: Transition } | null;
  undo: { conflictId: string; version: number }[];
  message: string;
}
type WalkEvent =
  | { type: 'review'; row: Conflict; transition: Transition }
  | { type: 'send'; row: Conflict; transition: Transition }
  | { type: 'saved'; row: Conflict; message?: string }
  | { type: 'refused'; direct?: boolean; status: number; message: string }
  | { type: 'reset' };

export const initialWalk: WalkState = { status: 'idle', pending: null, review: null, undo: [], message: '' };

export function walkReducer(state: WalkState, event: WalkEvent): WalkState {
  switch (event.type) {
    case 'review':
      if (state.pending) return state;
      return { ...state, review: { row: event.row, transition: event.transition }, status: 'idle', message: '' };
    case 'send':
      if (state.pending) return state;
      if (state.review?.row !== event.row || state.review.transition !== event.transition) return state;
      return {
        ...state, status: 'sending', message: '',
        pending: { conflictId: event.row.id, version: event.row.lock_version, transition: event.transition },
      };
    case 'saved': {
      const { pending } = state;
      if (!pending || pending.conflictId !== event.row.id || pending.version + 1 !== event.row.lock_version) return state;
      const undo = state.undo.filter((entry) => entry.conflictId !== event.row.id);
      if (pending.transition === 'resolve' || pending.transition === 'reject') {
        undo.push({ conflictId: event.row.id, version: event.row.lock_version });
      }
      return { ...state, status: 'saved', pending: null, review: null, undo, message: event.message ?? 'Decision saved' };
    }
    case 'refused':
      if (!state.pending) return state;
      return {
        ...state, pending: null, message: event.message,
        review: event.direct || event.status === 409 ? null : state.review,
        status: event.status === 409 ? 'decided_elsewhere' : 'refused',
        undo: event.status === 409 ? state.undo.filter((entry) => entry.conflictId !== state.pending?.conflictId) : state.undo,
      };
    case 'reset':
      return state.pending ? state : { ...state, review: null, status: 'idle', message: '' };
  }
}
