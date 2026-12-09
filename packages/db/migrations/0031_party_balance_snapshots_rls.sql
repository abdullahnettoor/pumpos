ALTER TABLE "party_balance_snapshots" ENABLE ROW LEVEL SECURITY;

CREATE POLICY party_balance_snapshots_tenant_policy ON "party_balance_snapshots" FOR ALL TO authenticated
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());
