BEGIN;
-- Evaluate the live publication rules once per SQL statement instead of once
-- per nested product-label item. The set is derived from the current tables;
-- it is never a cached approval that could survive an ingredient edit.
CREATE FUNCTION private.public_confirmed_product_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public ROWS 100 AS $$
 SELECT p.id FROM public.products p WHERE p.is_visible AND p.catalog_archived_at IS NULL
 AND p.verification_status IN ('reviewed','verified') AND p.analysis_status='ready'
 AND (NOT private.hide_unverified_products_enabled() OR p.verification_status='verified')
 AND private.product_ingredients_publishable(p.id);
$$;
REVOKE ALL ON FUNCTION private.public_confirmed_product_ids() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.public_confirmed_product_ids() TO anon,authenticated;
DROP POLICY products_no_blocked_analysis ON public.products;
CREATE POLICY products_no_blocked_analysis ON public.products AS RESTRICTIVE FOR SELECT TO anon,authenticated
 USING (id IN (SELECT private.public_confirmed_product_ids()));
COMMIT;
