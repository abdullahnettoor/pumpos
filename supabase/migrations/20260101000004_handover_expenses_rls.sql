-- DERIVED from packages/db/migrations/0004_handover_expenses_rls.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

ALTER TABLE "handover_expenses" ENABLE ROW LEVEL SECURITY;

CREATE POLICY handover_expenses_tenant_policy ON "handover_expenses" FOR ALL TO authenticated
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());
