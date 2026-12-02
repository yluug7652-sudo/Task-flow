-- CreateTable
CREATE TABLE "AuthAudit" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "action" VARCHAR(100) NOT NULL,
    "requestId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AuthAudit_userId_createdAt_idx" ON "AuthAudit"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "AuthAudit" ADD CONSTRAINT "AuthAudit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Global append-only auth security events (including events without a tenant).
CREATE FUNCTION auth_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Auth audit is append-only' USING ERRCODE = '55000'; END;
$$;
CREATE TRIGGER auth_audit_no_update_delete BEFORE UPDATE OR DELETE ON "AuthAudit"
FOR EACH ROW EXECUTE FUNCTION auth_audit_immutable();
