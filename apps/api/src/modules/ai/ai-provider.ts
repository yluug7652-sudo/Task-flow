import type { z } from 'zod';
import type { aiSuggestionRequestSchema, aiSuggestionResponseSchema } from '@taskflow/shared';
export type AiRequest = z.infer<typeof aiSuggestionRequestSchema>;
export type AiSuggestions = z.infer<typeof aiSuggestionResponseSchema>;
export interface AiProvider {
  readonly id: string;
  suggest(input: AiRequest, options: { maxTokens: number; signal: AbortSignal }): Promise<unknown>;
}
// Orchestration must validate unknown output, account usage/cost and return confirmation-only suggestions.
