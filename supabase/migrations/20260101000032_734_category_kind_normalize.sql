-- DERIVED from packages/db/migrations/0032_734_category_kind_normalize.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

UPDATE expense_categories
SET kind = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END,
    nature = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END;

UPDATE income_categories
SET kind = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END,
    nature = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END;

CREATE OR REPLACE FUNCTION sync_category_kind()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF upper(trim(COALESCE(NEW.nature, 'INDIRECT'))) = 'DIRECT' THEN
      NEW.kind := 'DIRECT';
      NEW.nature := 'DIRECT';
    ELSE
      NEW.kind := upper(trim(COALESCE(NEW.kind, 'INDIRECT')));
      NEW.nature := NEW.kind;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND NEW.kind IS DISTINCT FROM OLD.kind THEN
    NEW.kind := upper(trim(COALESCE(NEW.kind, 'INDIRECT')));
    NEW.nature := NEW.kind;
  ELSIF TG_OP = 'UPDATE' AND NEW.nature IS DISTINCT FROM OLD.nature THEN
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
