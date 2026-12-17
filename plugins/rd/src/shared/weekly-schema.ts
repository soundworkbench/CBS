import { z } from 'zod';
import { weeklyTextLimit } from './weekly';

export const weeklyText = z.string().trim().max(weeklyTextLimit).nullable().transform(value => value || null);
export const weeklySchema = z.object({
  completed: weeklyText,
  nextPlan: weeklyText,
  risks: weeklyText,
  required: z.boolean().nullable(),
}).partial().strict();
