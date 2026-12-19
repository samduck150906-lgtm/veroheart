-- Publication settings are independent of a manufacturer label's content.
-- Keep pre-visibility-column comparison revisions stable, and give the
-- security-definer receipt endpoint the same gate as the public product RLS.
BEGIN;
CREATE OR REPLACE FUNCTION private.label_review_snapshot(p_id UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
 SELECT jsonb_build_object(
   'generation',COALESCE((SELECT revision FROM private.ingredient_label_revisions WHERE product_id=p.id),0),
   'productRevision',to_jsonb(p)->'updated_at',
   'product', jsonb_build_array(p.id,p.name,p.brand_name,p.variant_name,p.net_weight_text,p.barcode,
     CASE WHEN to_jsonb(p)->>'target_pet_type' IN ('dog','cat','all') THEN to_jsonb(p)->>'target_pet_type' END,
     to_jsonb(p)->'target_life_stage',to_jsonb(p)->'product_type',to_jsonb(p)->'formulation'),
   'labels', COALESCE((SELECT jsonb_agg(jsonb_build_object(
     'id',l.id,'raw',l.raw_label_text,'source',l.source_reference,'sourceType',l.source_type,
     'revision',l.updated_at,'items',COALESCE((SELECT jsonb_agg(jsonb_build_object(
       'id',i.id,'order',i.display_order,'raw',i.raw_ingredient_text,'match',i.match_status,
       'resolvedDefinition',to_jsonb(g)-'is_visible','canonicalDefinition',to_jsonb(c),
       'legacy',i.legacy_ingredient_id,'canonical',i.canonical_ingredient_id,
       'updated',i.updated_at,'parser',i.parser_metadata,'amount',i.amount_text,'percentage',i.percentage,
       'canonicalRow',CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_array(c.id,c.status,c.canonical_name_ko,c.canonical_name_en,c.legacy_ingredient_id) END,
       'resolved',CASE WHEN g.id IS NULL THEN NULL ELSE jsonb_build_array(g.id,c.id,COALESCE(NULLIF(c.canonical_name_ko,''),g.name_ko,i.raw_ingredient_text),COALESCE(NULLIF(c.canonical_name_en,''),g.name_en,''),CASE g.risk_level::text WHEN 'warning' THEN 'caution' ELSE g.risk_level END,i.raw_ingredient_text) END
     ) ORDER BY i.display_order,i.id) FROM public.product_ingredient_label_items i
       LEFT JOIN public.canonical_ingredients c ON c.id=i.canonical_ingredient_id
       LEFT JOIN public.ingredients g ON g.id=COALESCE(i.legacy_ingredient_id,c.legacy_ingredient_id)
       WHERE i.label_set_id=l.id),'[]'::jsonb)) || COALESCE((SELECT jsonb_build_object('sourceRegistration',jsonb_build_object('id',r.id,'stage',r.payload->>'stage')) FROM private.label_source_registrations r WHERE r.label_set_id=l.id),'{}'::jsonb) ORDER BY l.id)
     FROM public.product_ingredient_label_sets l WHERE l.product_id=p.id AND l.is_current),'[]'::jsonb)
 ) FROM public.products p WHERE p.id=p_id
$$;

CREATE OR REPLACE FUNCTION public.get_public_label_comparison(p_product_ids UUID[]) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT COALESCE(jsonb_agg(jsonb_build_object('productId',q.id,'state',
   CASE WHEN e.id IS NULL THEN 'absent'
     WHEN NOT private.label_review_valid(q.s) THEN 'blocked'
     WHEN e.revision<>q.r THEN 'stale' ELSE 'verified' END,
   'labelSetId',q.s#>>'{labels,0,id}','revision',q.r,
   'binding',CASE WHEN e.revision=q.r AND private.label_review_valid(q.s) THEN jsonb_build_array(q.s->'product',COALESCE((SELECT jsonb_agg(x->'resolved' ORDER BY (x->>'order')::int,x->>'id')
     FROM jsonb_array_elements(q.s#>'{labels,0,items}') x WHERE x->>'match'='matched'),'[]'::jsonb)) ELSE '[]'::jsonb END)),'[]'::jsonb)
 FROM (SELECT p.id,private.label_review_snapshot(p.id) s,
   encode(sha256(convert_to(private.label_review_snapshot(p.id)::text,'UTF8')),'hex') r
   FROM public.products p WHERE p.id=ANY(p_product_ids) AND cardinality(p_product_ids)<=100
     AND p.is_visible=TRUE AND p.analysis_status <> 'blocked'
     AND private.product_ingredients_publishable(p.id) AND p.verification_status IN ('reviewed','verified')
     AND (NOT private.hide_unverified_products_enabled() OR p.verification_status='verified')) q
 LEFT JOIN LATERAL(SELECT e.id,e.revision FROM public.ingredient_label_comparisons e
   WHERE e.product_id=q.id ORDER BY e.sequence DESC LIMIT 1) e ON TRUE
$$;
REVOKE ALL ON FUNCTION public.get_public_label_comparison(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_label_comparison(UUID[]) TO anon,authenticated,service_role;
COMMIT;
