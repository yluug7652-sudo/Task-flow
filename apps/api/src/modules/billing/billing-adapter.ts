export interface BillingAdapter {
  readonly id: string;
  checkout(input: { organizationId: string; plan: 'PRO' | 'TEAM' | 'BUSINESS'; idempotencyKey: string }): Promise<{ url: string }>;
  portal(input: { organizationId: string }): Promise<{ url: string }>;
  verifyWebhook(rawBody: Uint8Array, signature: string): Promise<{
    eventId: string; providerSubscriptionId: string; payload: unknown;
  }>;
}
// No implementation: without an actual configured provider, orchestration must return unavailable.
