-- DERIVED from packages/db/migrations/0031_party_balance_snapshots_rls.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

ALTER TABLE "party_balance_snapshots" ENABLE ROW LEVEL SECURITY;

CREATE POLICY party_balance_snapshots_tenant_policy ON "party_balance_snapshots" FOR ALL TO authenticated
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());
