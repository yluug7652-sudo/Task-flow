-- PHASE9 TASKFLOW AI. Additive and backward compatible: extends the EXISTING AIUsage table and
-- Organization; adds AiSuggestion (confirmation-gated AI proposals) under the same FORCE RLS model.

CREATE TYPE "AiSuggestionStatus" AS ENUM ('PENDING', 'APPLIED', 'DISMISSED');

-- Organization-level switch (OWNER/ADMIN). Existing organizations keep AI available by default;
-- without a configured provider only rule-based features run.
ALTER TABLE "Organization" ADD COLUMN "aiEnabled" BOOLEAN NOT NULL DEFAULT true;

-- Usage tracking detail for cost/latency observability (never prompt or output content).
ALTER TABLE "AIUsage"
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "latencyMs" INTEGER NOT NULL DEFAULT 0;
-- (tokens/cost are already constrained by "ai_usage_nonnegative" from the architecture migration)
ALTER TABLE "AIUsage" ADD CONSTRAINT "ai_usage_attempts_latency_nonnegative" CHECK ("attempts" >= 0 AND "latencyMs" >= 0);
-- Quota queries: per organization/month excluding rule-based rows, per member/day.
CREATE INDEX "AIUsage_quota_idx" ON "AIUsage" ("organizationId", "createdAt") INCLUDE ("inputTokens", "outputTokens", "costUsd")
  WHERE "provider" <> 'rules' AND "status" IN ('PENDING', 'SUCCEEDED');

CREATE TABLE "AiSuggestion" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "actorMemberId" UUID NOT NULL,
    "usageId" UUID,
    "feature" VARCHAR(50) NOT NULL,
    "source" VARCHAR(20) NOT NULL,
    "model" VARCHAR(100),
    "status" "AiSuggestionStatus" NOT NULL DEFAULT 'PENDING',
    "summary" VARCHAR(1000) NOT NULL,
    "notes" JSONB NOT NULL DEFAULT '[]',
    "actions" JSONB NOT NULL DEFAULT '[]',
    "answer" JSONB,
    "injectionSignals" INTEGER NOT NULL DEFAULT 0,
    "appliedActionIds" JSONB NOT NULL DEFAULT '[]',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "appliedAt" TIMESTAMPTZ(3),
    "dismissedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "AiSuggestion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_suggestion_source" CHECK ("source" IN ('MODEL', 'RULES')),
    CONSTRAINT "ai_suggestion_arrays" CHECK (jsonb_typeof("notes") = 'array' AND jsonb_typeof("actions") = 'array'
      AND jsonb_typeof("appliedActionIds") = 'array' AND jsonb_array_length("actions") <= 50),
    CONSTRAINT "ai_suggestion_state_consistent" CHECK (
      ("status" <> 'APPLIED' OR "appliedAt" IS NOT NULL) AND ("status" <> 'DISMISSED' OR "dismissedAt" IS NOT NULL)),
    CONSTRAINT "ai_suggestion_positive_version" CHECK ("version" > 0)
);
CREATE UNIQUE INDEX "AiSuggestion_organizationId_id_key" ON "AiSuggestion"("organizationId", "id");
CREATE INDEX "AiSuggestion_organizationId_actorMemberId_createdAt_idx" ON "AiSuggestion"("organizationId", "actorMemberId", "createdAt" DESC);
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_organizationId_actorMemberId_fkey" FOREIGN KEY ("organizationId", "actorMemberId") REFERENCES "OrganizationMember"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "AiSuggestion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiSuggestion" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON "AiSuggestion" FOR ALL USING ("organizationId" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("organizationId" = NULLIF(current_setting('app.organization_id', true), '')::uuid);
