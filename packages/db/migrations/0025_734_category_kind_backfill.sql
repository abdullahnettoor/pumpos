UPDATE expense_categories
SET kind = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END,
    nature = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END;

UPDATE income_categories
SET kind = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END,
    nature = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END;