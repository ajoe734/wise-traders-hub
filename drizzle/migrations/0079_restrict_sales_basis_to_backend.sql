SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
DROP POLICY IF EXISTS "tw_sales_basis_authenticated_read" ON public.tw_sales_basis;
DROP POLICY IF EXISTS "sales basis public read" ON public.tw_sales_basis;
REVOKE ALL PRIVILEGES ON TABLE public.tw_sales_basis FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.tw_sales_basis TO service_role;
ALTER TABLE public.tw_sales_basis ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.tw_sales_basis IS 'Backend-only per-share revenue basis. valuation-ps-sync reads eligible rows via filingVersionStore; commit_valuation_filing publishes atomically as service_role. Members receive peer multiples only through valuation_peer_multiples, never direct table access.';
DO $verify$
DECLARE audience text; action text;
BEGIN
  FOREACH audience IN ARRAY ARRAY['anon','authenticated'] LOOP
    FOREACH action IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
      IF has_table_privilege(audience, 'public.tw_sales_basis', action) THEN
        RAISE EXCEPTION 'Unexpected direct sales basis privilege: % %', audience, action;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH action IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
    IF NOT has_table_privilege('service_role', 'public.tw_sales_basis', action) THEN
      RAISE EXCEPTION 'Missing backend sales basis privilege: %', action;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated','public.valuation_peer_multiples(text[])','EXECUTE') THEN
    RAISE EXCEPTION 'Member peer valuation access must remain available';
  END IF;
END;
$verify$;