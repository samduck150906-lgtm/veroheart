BEGIN;
-- Public child reads can use the same current publication set directly.
-- Historical and superseded label sets remain accessible to administrators.
DROP POLICY product_ingredients_publication_required ON public.product_ingredients;
CREATE POLICY product_ingredients_publication_required ON public.product_ingredients AS RESTRICTIVE FOR SELECT TO anon,authenticated
 USING(product_id IN (SELECT private.public_confirmed_product_ids()));
DROP POLICY nutritional_profiles_publication_required ON public.nutritional_profiles;
CREATE POLICY nutritional_profiles_publication_required ON public.nutritional_profiles AS RESTRICTIVE FOR SELECT TO anon,authenticated
 USING(product_id IN (SELECT private.public_confirmed_product_ids()));
DROP POLICY product_ingredient_label_sets_publication_required ON public.product_ingredient_label_sets;
CREATE POLICY product_ingredient_label_sets_publication_required ON public.product_ingredient_label_sets AS RESTRICTIVE FOR SELECT TO anon,authenticated
 USING(is_current AND product_id IN (SELECT private.public_confirmed_product_ids()));
DROP POLICY product_ingredient_label_items_publication_required ON public.product_ingredient_label_items;
CREATE POLICY product_ingredient_label_items_publication_required ON public.product_ingredient_label_items AS RESTRICTIVE FOR SELECT TO anon,authenticated
 USING(label_set_id IN (SELECT l.id FROM public.product_ingredient_label_sets l WHERE l.is_current));
-- A computed evidence field is evaluated for every item in a detail response.
-- Resolve its actual row and its own product once, without re-running the
-- full public catalog policy through three nested relations for each item.
CREATE FUNCTION private.public_item_source_evidence(item public.product_ingredient_label_items) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('verified',true,'sourceUrl',d.source_url,'observedAt',d.observed_at)
 FROM public.product_ingredient_label_items i
 JOIN public.product_ingredient_label_sets l ON l.id=i.label_set_id AND l.is_current
 JOIN public.products p ON p.id=l.product_id
 JOIN public.ingredient_label_source_observations o ON o.label_item_id=i.id
 JOIN public.ingredient_label_source_documents d ON d.id=o.source_document_id
 WHERE i.id=item.id AND i.label_set_id=item.label_set_id AND i.display_order=item.display_order AND i.raw_ingredient_text=item.raw_ingredient_text
 AND p.is_visible AND p.catalog_archived_at IS NULL AND p.verification_status IN ('reviewed','verified')
 AND (NOT private.hide_unverified_products_enabled() OR p.verification_status='verified')
 AND private.product_ingredients_publishable(p.id)
 AND o.label_revision=encode(sha256(convert_to(jsonb_build_array(l.id,l.product_id,l.raw_label_text,l.source_reference)::text,'UTF8')),'hex')
 AND o.item_revision=encode(sha256(convert_to(jsonb_build_array(i.id,i.display_order,i.raw_ingredient_text)::text,'UTF8')),'hex')
 ORDER BY d.observed_at DESC,o.id LIMIT 1;
$$;
REVOKE ALL ON FUNCTION private.public_item_source_evidence(public.product_ingredient_label_items) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.public_item_source_evidence(public.product_ingredient_label_items) TO anon,authenticated;
CREATE OR REPLACE FUNCTION public.label_source_evidence(item public.product_ingredient_label_items) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE WHEN current_user IN ('anon','authenticated') THEN private.public_item_source_evidence(item) ELSE (
 SELECT jsonb_build_object('verified',true,'sourceUrl',d.source_url,'observedAt',d.observed_at)
 FROM public.ingredient_label_source_observations o
 JOIN public.ingredient_label_source_documents d ON d.id=o.source_document_id
 JOIN public.product_ingredient_label_sets l ON l.id=item.label_set_id AND l.is_current
 WHERE o.label_item_id=item.id
 AND o.label_revision=encode(sha256(convert_to(jsonb_build_array(l.id,l.product_id,l.raw_label_text,l.source_reference)::text,'UTF8')),'hex')
 AND o.item_revision=encode(sha256(convert_to(jsonb_build_array(item.id,item.display_order,item.raw_ingredient_text)::text,'UTF8')),'hex')
 ORDER BY d.observed_at DESC,o.id LIMIT 1) END;
$$;
COMMIT;
