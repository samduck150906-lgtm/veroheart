BEGIN;
-- Hydrate a bounded ranked page with the same explicit product projection.
-- Secondary filters remain server-side and the client retains ranked order.
CREATE FUNCTION public.get_public_catalog_rows(p_product_ids uuid[],p_verified_only boolean DEFAULT false,p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH candidates AS MATERIALIZED (SELECT p.id FROM public.products p WHERE p.id=ANY(p_product_ids) AND cardinality(p_product_ids)<=20
 AND (coalesce(p_filters->>'category','')='' OR p.main_category=p_filters->>'category')
 AND (coalesce(p_filters->>'species','')='' OR p.target_pet_type::text=p_filters->>'species' OR (p_filters->>'species' IN ('dog','cat') AND p.target_pet_type::text='all'))
 AND (coalesce(p_filters->>'subCategory','')='' OR p.sub_category=p_filters->>'subCategory')
 AND (coalesce(p_filters->>'formulation','')='' OR p.formulation=p_filters->>'formulation')
 AND (coalesce(p_filters->>'brand','')='' OR p.brand_name=p_filters->>'brand')
 AND (coalesce(jsonb_array_length(p_filters->'lifeStages'),0)=0 OR p.target_life_stage && ARRAY(SELECT jsonb_array_elements_text(p_filters->'lifeStages')))
 AND (coalesce(jsonb_array_length(p_filters->'healthConcerns'),0)=0 OR p.product_health_concerns && ARRAY(SELECT jsonb_array_elements_text(p_filters->'healthConcerns')))
 ), details AS MATERIALIZED (SELECT public.get_public_product_detail(id,p_verified_only)->'product' AS row FROM candidates)
 SELECT jsonb_build_object('products',coalesce(jsonb_agg(row) FILTER(WHERE row IS NOT NULL AND row<>'null'::jsonb),'[]'::jsonb)) FROM details;
$$;
REVOKE ALL ON FUNCTION public.get_public_catalog_rows(uuid[],boolean,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_catalog_rows(uuid[],boolean,jsonb) TO anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
