-- Preserve publication intent and require review of conflicting registered labels.
BEGIN;
ALTER TABLE public.ingredients ADD COLUMN IF NOT EXISTS is_visible BOOLEAN NOT NULL DEFAULT TRUE;

-- Hiding an ingredient also hides affected products. A label must never silently
-- lose ingredients or warnings because an individual dictionary record is hidden.
CREATE FUNCTION private.product_ingredients_publishable(product UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.product_ingredients pi JOIN public.ingredients g ON g.id = pi.ingredient_id
    WHERE pi.product_id = product AND NOT g.is_visible
  ) AND NOT EXISTS (
    SELECT 1 FROM public.product_ingredient_label_sets ls
    JOIN public.product_ingredient_label_items li ON li.label_set_id = ls.id
    LEFT JOIN public.canonical_ingredients c ON c.id = li.canonical_ingredient_id
    JOIN public.ingredients g ON g.id = COALESCE(li.legacy_ingredient_id,c.legacy_ingredient_id)
    WHERE ls.product_id = product AND ls.is_current AND NOT g.is_visible
  );
$$;
REVOKE ALL ON FUNCTION private.product_ingredients_publishable(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.product_ingredients_publishable(UUID) TO anon, authenticated, service_role;
CREATE POLICY products_no_blocked_analysis ON public.products AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (analysis_status <> 'blocked' AND private.product_ingredients_publishable(id));

CREATE OR REPLACE VIEW public.product_ratings WITH (security_barrier = true) AS
  SELECT r.id, r.product_id, r.rating, r.created_at, (r.user_id = auth.uid()) AS is_mine
  FROM public.reviews r JOIN public.products p ON p.id = r.product_id
  WHERE NOT r.is_hidden AND p.is_visible = TRUE
    AND p.analysis_status <> 'blocked' AND private.product_ingredients_publishable(p.id)
    AND p.verification_status IN ('reviewed', 'verified')
    AND (NOT private.hide_unverified_products_enabled() OR p.verification_status = 'verified');
COMMIT;
