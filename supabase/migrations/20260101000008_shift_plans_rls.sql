-- DERIVED from packages/db/migrations/0008_shift_plans_rls.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

ALTER TABLE public.shift_plans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY shift_plans_tenant_policy ON public.shift_plans FOR ALL TO authenticated
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.shift_plans TO anon, authenticated, service_role;
--> statement-breakpoint
ALTER TABLE public.shift_plan_assignments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY shift_plan_assignments_tenant_policy ON public.shift_plan_assignments FOR ALL TO authenticated
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.shift_plan_assignments TO anon, authenticated, service_role;
--> statement-breakpoint
ALTER TABLE public.shift_plan_terminal_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY shift_plan_terminal_links_tenant_policy ON public.shift_plan_terminal_links FOR ALL TO authenticated
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.shift_plan_terminal_links TO anon, authenticated, service_role;
