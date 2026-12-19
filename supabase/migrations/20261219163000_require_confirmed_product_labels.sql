BEGIN;
-- A product with any unresolved label item, missing evidence, or malformed
-- source label is unavailable on every public catalog surface.
CREATE FUNCTION private.label_item_identity_exact(i public.product_ingredient_label_items) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(i.parser_metadata->>'identityEngine','') <> 'exact-material-v1' OR EXISTS(
 SELECT 1 FROM private.material_identity_terms t WHERE t.canonical_id=i.canonical_ingredient_id
 AND t.term IN ('strict:'||private.material_identity_strict_key(regexp_replace(i.raw_ingredient_text,'[0-9]+(\.[0-9]+)?\s*%','','g')),
 'loose:'||private.material_identity_key(regexp_replace(i.raw_ingredient_text,'[0-9]+(\.[0-9]+)?\s*%','','g'))));
$$;
REVOKE ALL ON FUNCTION private.label_item_identity_exact(public.product_ingredient_label_items) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION private.product_label_confirmed(product UUID) RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE l public.product_ingredient_label_sets%ROWTYPE; item_count integer; snapshot jsonb; raw text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.products p WHERE p.id=product AND p.analysis_status='ready') THEN RETURN false; END IF;
 SELECT * INTO l FROM public.product_ingredient_label_sets s WHERE s.product_id=product AND s.is_current;
 IF l.id IS NULL OR length(btrim(l.raw_label_text))=0 THEN RETURN false; END IF;
 raw:=normalize(l.raw_label_text,NFKC);
 IF length(raw)-length(replace(raw,'(','')) <> length(raw)-length(replace(raw,')',''))
 OR length(raw)-length(replace(raw,'[','')) <> length(raw)-length(replace(raw,']','')) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM private.label_source_registrations r WHERE r.label_set_id=l.id AND r.payload->>'stage'='held') THEN RETURN false; END IF;
 SELECT count(*) INTO item_count FROM public.product_ingredient_label_items i WHERE i.label_set_id=l.id;
 IF item_count=0 OR EXISTS(SELECT 1 FROM public.product_ingredient_label_items i
 LEFT JOIN public.canonical_ingredients c ON c.id=i.canonical_ingredient_id
 LEFT JOIN public.ingredients g ON g.id=coalesce(i.legacy_ingredient_id,c.legacy_ingredient_id)
 WHERE i.label_set_id=l.id AND (i.match_status IS DISTINCT FROM 'matched' OR g.id IS NULL OR NOT g.is_visible
 OR g.risk_level::text NOT IN ('safe','caution','warning','danger')
 OR (i.canonical_ingredient_id IS NOT NULL AND c.status IS DISTINCT FROM 'active'))) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.ingredient_label_source_documents d
 WHERE d.source_url=l.source_reference AND d.raw_label_text=l.raw_label_text AND jsonb_array_length(d.ordered_items)=item_count
 AND NOT EXISTS(SELECT 1 FROM public.product_ingredient_label_items i WHERE i.label_set_id=l.id AND (NOT private.label_item_identity_exact(i) OR NOT EXISTS(
 SELECT 1 FROM public.ingredient_label_source_observations o WHERE o.label_item_id=i.id AND o.source_document_id=d.id
 AND o.label_revision=encode(sha256(convert_to(jsonb_build_array(l.id,l.product_id,l.raw_label_text,l.source_reference)::text,'UTF8')),'hex')
 AND o.item_revision=encode(sha256(convert_to(jsonb_build_array(i.id,i.display_order,i.raw_ingredient_text)::text,'UTF8')),'hex')
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(d.ordered_items) x WHERE (x->>'order')::integer=i.display_order AND x->>'raw'=i.raw_ingredient_text))))) THEN RETURN true; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ingredient_label_comparisons e WHERE e.product_id=product) THEN RETURN false; END IF;
 snapshot:=private.label_review_snapshot(product);
 RETURN private.label_review_valid(snapshot) AND COALESCE((SELECT e.revision=encode(sha256(convert_to(snapshot::text,'UTF8')),'hex')
 FROM public.ingredient_label_comparisons e WHERE e.product_id=product ORDER BY e.sequence DESC LIMIT 1),false);
END $$;
REVOKE ALL ON FUNCTION private.product_label_confirmed(UUID) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION private.product_ingredients_publishable(product UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT private.product_label_confirmed(product) AND NOT EXISTS(SELECT 1 FROM public.product_ingredients pi
 JOIN public.ingredients g ON g.id=pi.ingredient_id WHERE pi.product_id=product AND NOT g.is_visible);
$$;
-- The full raw source document can only be read for a public, confirmed product.
DROP POLICY public_manufacturer_document_read ON public.ingredient_label_source_documents;
CREATE POLICY public_manufacturer_document_read ON public.ingredient_label_source_documents FOR SELECT TO anon,authenticated
 USING(EXISTS(SELECT 1 FROM public.ingredient_label_source_observations o WHERE o.source_document_id=ingredient_label_source_documents.id));
-- Keep the admin queue separate from public catalog access.
CREATE FUNCTION public.admin_list_ingredient_review_queue(p_page integer,p_page_size integer,p_query text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH candidates AS MATERIALIZED (
 SELECT p.id,p.name,p.brand_name,p.is_visible,p.analysis_status,l.id AS label_id,l.source_reference,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',i.id,'raw',i.raw_ingredient_text,'status',i.match_status) ORDER BY i.display_order,i.id)
 FROM public.product_ingredient_label_items i LEFT JOIN public.canonical_ingredients c ON c.id=i.canonical_ingredient_id
 LEFT JOIN public.ingredients g ON g.id=coalesce(i.legacy_ingredient_id,c.legacy_ingredient_id)
 WHERE i.label_set_id=l.id AND (i.match_status IS DISTINCT FROM 'matched' OR g.id IS NULL OR NOT g.is_visible OR NOT private.label_item_identity_exact(i)
 OR (i.canonical_ingredient_id IS NOT NULL AND c.status IS DISTINCT FROM 'active'))),'[]'::jsonb) AS items
 FROM public.products p LEFT JOIN public.product_ingredient_label_sets l ON l.product_id=p.id AND l.is_current
 WHERE p.catalog_archived_at IS NULL AND NOT private.product_ingredients_publishable(p.id)
 AND (coalesce(btrim(p_query),'')='' OR strpos(lower(p.name),lower(btrim(p_query)))>0 OR strpos(lower(coalesce(p.brand_name,'')),lower(btrim(p_query)))>0
 OR EXISTS(SELECT 1 FROM public.product_ingredient_label_items i WHERE i.label_set_id=l.id AND strpos(lower(i.raw_ingredient_text),lower(btrim(p_query)))>0))
 ), ordered AS (SELECT *, CASE WHEN label_id IS NULL THEN '원문 등록 필요' WHEN jsonb_array_length(items)>0 THEN '미확인 원료 검수 필요' ELSE '라벨 전체 대조 필요' END AS reason
 FROM candidates ORDER BY is_visible DESC,(label_id IS NULL),jsonb_array_length(items),brand_name,name,id
 LIMIT least(100,greatest(1,p_page_size)) OFFSET (greatest(1,p_page)-1)*least(100,greatest(1,p_page_size)))
 SELECT jsonb_build_object('total',(SELECT count(*) FROM candidates),'rows',COALESCE((SELECT jsonb_agg(to_jsonb(ordered)) FROM ordered),'[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.admin_list_ingredient_review_queue(integer,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_ingredient_review_queue(integer,integer,text) TO service_role;
REVOKE SELECT ON public.unmatched_ingredients FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS unmatched_select ON public.unmatched_ingredients;
NOTIFY pgrst,'reload schema';
COMMIT;
