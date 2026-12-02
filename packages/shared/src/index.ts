import { z } from 'zod';

// Only infrastructure readiness; domain contracts belong to PHASE 1.
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  database: z.literal('up'),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
