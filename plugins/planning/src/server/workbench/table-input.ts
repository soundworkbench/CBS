import { z } from 'zod';

export const line = z.string().trim().min(1).max(144);
export const section = z.string().regex(/^(?:〇|\d{1,3})(?:\.\d{1,3})?$/);
const row = z.string().regex(/^(?:t\d{1,4}|n\d{1,12}|p:.{1,160})$/u);
export const tableIndex = z.number().int().min(0).max(31);
export const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
export const edits = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('set_cells'), cells: z.array(z.object({
    row, col: z.number().int().min(0).max(255), value: z.string().max(4000).transform((value) => value.replace(/\r\n?/g, '\n')),
  }).strict()).min(1).max(50) }).strict(),
  z.object({ operation: z.literal('add_row') }).strict(),
  z.object({ operation: z.literal('delete_row'), row }).strict(),
]);
