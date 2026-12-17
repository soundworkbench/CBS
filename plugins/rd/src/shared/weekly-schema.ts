import { z } from 'zod';
import { weeklyTextLimit } from './weekly';

export const weeklyText = z.string().trim().max(weeklyTextLimit).nullable().transform(value => value || null);
export const weeklySchema = z.object({
  completed: weeklyText,
  nextPlan: weeklyText,
  risks: weeklyText,
  required: z.union([
    z.boolean(), z.literal(1), z.literal(0), z.enum(['是', '否', '2xwb13xrj', 'fk956l6s0']),
  ]).transform(value => value === true || value === 1 || value === '是' || value === '2xwb13xrj').nullable(),
}).partial().strict();
