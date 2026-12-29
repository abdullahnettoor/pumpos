-- DERIVED from packages/db/migrations/0006_open_shift_locks_rls_and_backfill.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

ALTER TABLE public.open_shift_locks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY open_shift_locks_tenant_policy ON public.open_shift_locks FOR ALL TO authenticated
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.open_shift_locks TO anon, authenticated, service_role;
--> statement-breakpoint
WITH open_shifts AS (
  SELECT id, organization_id, station_id
  FROM public.shifts
  WHERE status = 'OPEN'
)
INSERT INTO public.open_shift_locks (organization_id, station_id, shift_id, resource_type, resource_id)
SELECT s.organization_id, s.station_id, s.id, 'DU', a.du_id
FROM open_shifts s
JOIN public.shift_staff_assignments a ON a.shift_id = s.id
UNION ALL
SELECT DISTINCT s.organization_id, s.station_id, s.id, 'ATTENDANT', a.user_id
FROM open_shifts s
JOIN public.shift_staff_assignments a ON a.shift_id = s.id
UNION ALL
SELECT s.organization_id, s.station_id, s.id, 'TERMINAL', l.terminal_id
FROM open_shifts s
JOIN public.shift_terminal_links l ON l.shift_id = s.id
ON CONFLICT DO NOTHING;
