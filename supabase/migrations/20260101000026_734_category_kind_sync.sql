-- DERIVED from packages/db/migrations/0026_734_category_kind_sync.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

CREATE OR REPLACE FUNCTION sync_category_kind()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF upper(trim(COALESCE(NEW.kind, 'INDIRECT'))) = 'DIRECT'
       OR upper(trim(COALESCE(NEW.nature, 'INDIRECT'))) = 'DIRECT' THEN
      NEW.kind := 'DIRECT';
      NEW.nature := 'DIRECT';
    ELSE
      NEW.kind := 'INDIRECT';
      NEW.nature := 'INDIRECT';
    END IF;
  ELSIF NEW.kind IS DISTINCT FROM OLD.kind THEN
    NEW.kind := upper(trim(COALESCE(NEW.kind, 'INDIRECT')));
    NEW.nature := NEW.kind;
  ELSIF NEW.nature IS DISTINCT FROM OLD.nature THEN
    NEW.nature := upper(trim(COALESCE(NEW.nature, 'INDIRECT')));
    NEW.kind := NEW.nature;
  ELSE
    NEW.kind := upper(trim(COALESCE(NEW.kind, NEW.nature, 'INDIRECT')));
    NEW.nature := NEW.kind;
  END IF;

  IF NEW.kind NOT IN ('DIRECT', 'INDIRECT') THEN
    NEW.kind := 'INDIRECT';
    NEW.nature := 'INDIRECT';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER sync_expense_category_kind
BEFORE INSERT OR UPDATE ON expense_categories
FOR EACH ROW EXECUTE FUNCTION sync_category_kind();

CREATE TRIGGER sync_income_category_kind
BEFORE INSERT OR UPDATE ON income_categories
FOR EACH ROW EXECUTE FUNCTION sync_category_kind();