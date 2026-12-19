BEGIN;
-- A single confirmed product's explicit public projection. Resolve its live
-- visibility once, before reading its child evidence; avoid repeated RLS
-- expansion of the complete catalog in each PostgREST nested relation.
CREATE FUNCTION private.public_ingredient_detail(g public.ingredients) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN g.id IS NULL THEN NULL ELSE jsonb_build_object('id',g.id,'name_ko',g.name_ko,'name_en',g.name_en,
 'risk_level',g.risk_level,'description',g.description,'material_profile',public.material_profile(g),
 'material_nutrient_profile',public.material_nutrient_profile(g)) END;
$$;
REVOKE ALL ON FUNCTION private.public_ingredient_detail(public.ingredients) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.get_public_product_detail(p_product_id uuid,p_verified_only boolean DEFAULT false) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH eligible AS MATERIALIZED (
 SELECT p.* FROM public.products p WHERE p.id=p_product_id AND p.is_visible AND p.catalog_archived_at IS NULL
 AND p.verification_status IN ('reviewed','verified') AND p.analysis_status='ready'
 AND (NOT (coalesce(p_verified_only,false) OR private.hide_unverified_products_enabled()) OR p.verification_status='verified')
 AND private.product_ingredients_publishable(p.id)
 ), product AS (
 SELECT p.id,p.name,p.display_name,p.variant_name,p.net_weight_text,p.slug,p.catalog_source,p.analysis_status,p.catalog_source_url,p.catalog_source_note,p.requires_veterinary_guidance,
 p.brand_name,p.manufacturer_name,p.product_type,p.main_category,p.sub_category,p.target_pet_type,p.target_life_stage,p.formulation,p.product_health_concerns,p.has_risk_factors,
 p.verification_status,p.verified_at,p.barcode,p.kcal_per_100g,p.image_url,p.review_count,p.avg_rating,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('ingredient_id',pi.ingredient_id,'sort_order',pi.sort_order,'ingredients',private.public_ingredient_detail(g)) ORDER BY pi.sort_order,pi.ingredient_id)
 FROM public.product_ingredients pi JOIN public.ingredients g ON g.id=pi.ingredient_id AND g.is_visible WHERE pi.product_id=p.id),'[]') product_ingredients,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',l.id,'is_current',l.is_current,'product_ingredient_label_items',
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',i.id,'display_order',i.display_order,'raw_ingredient_text',i.raw_ingredient_text,'match_status',i.match_status,
 'label_source_evidence',public.label_source_evidence(i),'ingredients',private.public_ingredient_detail(g),
 'canonical_ingredients',CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id',c.id,'canonical_name_ko',c.canonical_name_ko,'canonical_name_en',c.canonical_name_en,
 'status',c.status,'material_profile',public.material_profile(c),'material_nutrient_profile',public.material_nutrient_profile(c),'ingredients',private.public_ingredient_detail(cg)) END)
 ORDER BY i.display_order,i.id) FROM public.product_ingredient_label_items i LEFT JOIN public.ingredients g ON g.id=i.legacy_ingredient_id AND g.is_visible
 LEFT JOIN public.canonical_ingredients c ON c.id=i.canonical_ingredient_id AND c.status='active'
 LEFT JOIN public.ingredients cg ON cg.id=c.legacy_ingredient_id AND cg.is_visible WHERE i.label_set_id=l.id),'[]')))
 FROM public.product_ingredient_label_sets l WHERE l.product_id=p.id AND l.is_current),'[]') product_ingredient_label_sets,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('nutrient_code',e.nutrient_code,'value',e.value,'unit',e.unit,'basis',e.basis,'qualifier',e.qualifier,
 'source_url',e.source_url,'source_version',e.source_version,'nutrient_definitions',jsonb_build_object('name_ko',n.name_ko)))
 FROM public.product_nutrient_evidence e JOIN public.nutrient_definitions n ON n.code=e.nutrient_code WHERE e.product_id=p.id),'[]') product_nutrient_evidence,
 (SELECT jsonb_build_object('crude_protein',n.crude_protein,'crude_fat',n.crude_fat,'crude_fiber',n.crude_fiber,'crude_ash',n.crude_ash,
 'moisture',n.moisture,'calcium',n.calcium,'phosphorus',n.phosphorus) FROM public.nutritional_profiles n WHERE n.product_id=p.id LIMIT 1) nutritional_profiles
 FROM eligible p)
 SELECT jsonb_build_object('product', (SELECT to_jsonb(product) FROM product));
$$;
REVOKE ALL ON FUNCTION public.get_public_product_detail(uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_product_detail(uuid,boolean) TO anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
