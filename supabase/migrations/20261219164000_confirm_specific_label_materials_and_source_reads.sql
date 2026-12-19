BEGIN;
-- Second review pass: retain species, source material and processing as stated
-- by the manufacturer. A generic parent term is insufficient when the label
-- names specific constituents. No amount, isolated compound, or efficacy is assumed.
INSERT INTO public.ingredients(name_ko,name_en,category,risk_level,description,allergy_triggers,aliases)
SELECT v.ko,v.en,v.category,'caution'::public.risk_level_enum,v.note,v.allergens,v.aliases
FROM (VALUES
 ('육류(닭)','Meat (chicken)','동물성 단백질','닭으로 표시된 육류 원료. 부위와 배합량은 별도 확인이 필요합니다.',ARRAY['닭','chicken'],ARRAY[]::text[]),
 ('육류(오리)','Meat (duck)','동물성 단백질','오리로 표시된 육류 원료. 부위와 배합량은 별도 확인이 필요합니다.',ARRAY['오리','duck'],ARRAY[]::text[]),
 ('어류(연어)','Fish (salmon)','동물성 단백질','연어로 표시된 어류 원료. 부위와 배합량은 별도 확인이 필요합니다.',ARRAY['연어','salmon','fish'],ARRAY[]::text[]),
 ('동물성 유도단백질(돼지)','Animal protein derivatives (pork)','동물성 단백질','돼지 유래 유도단백질. 가공 방식 및 원료 규격을 확인해야 합니다.',ARRAY['돼지','pork'],ARRAY[]::text[]),
 ('동물성 유도단백질(닭)','Animal protein derivatives (chicken)','동물성 단백질','닭 유래 유도단백질. 가공 방식 및 원료 규격을 확인해야 합니다.',ARRAY['닭','chicken'],ARRAY[]::text[]),
 ('동물성 유도단백질(닭, 돼지)','Animal protein derivatives (chicken, pork)','동물성 단백질','닭과 돼지 유래 유도단백질. 가공 방식과 배합량은 별도 확인이 필요합니다.',ARRAY['닭','chicken','돼지','pork'],ARRAY['동물성 유도단백질(돼지,닭)']),
 ('동물성 유도단백질(닭, 칠면조, 어류)','Animal protein derivatives (chicken, turkey, fish)','동물성 단백질','닭·칠면조·어류 유래 유도단백질. 어종, 가공 방식과 배합량은 원료 규격 확인이 필요합니다.',ARRAY['닭','chicken','칠면조','turkey','어류','fish'],ARRAY[]::text[]),
 ('육분(닭, 오리)','Meat meal (chicken, duck)','동물성 단백질','닭과 오리를 원료로 표기한 육분. 종별 함량과 가공 규격을 확인해야 합니다.',ARRAY['닭','chicken','오리','duck'],ARRAY[]::text[]),
 ('육분(닭, 칠면조)','Meat meal (chicken, turkey)','동물성 단백질','닭과 칠면조를 원료로 표기한 육분. 종별 함량과 가공 규격을 확인해야 합니다.',ARRAY['닭','chicken','칠면조','turkey'],ARRAY[]::text[]),
 ('육분(닭, 칠면조, 오리)','Meat meal (chicken, turkey, duck)','동물성 단백질','닭·칠면조·오리를 원료로 표기한 육분. 종별 함량과 가공 규격을 확인해야 합니다.',ARRAY['닭','chicken','칠면조','turkey','오리','duck'],ARRAY[]::text[]),
 ('육분(오리)','Meat meal (duck)','동물성 단백질','오리로 표시된 육분. 가공 규격과 배합량 확인이 필요합니다.',ARRAY['오리','duck'],ARRAY[]::text[]),
 ('육분(돼지)','Meat meal (pork)','동물성 단백질','돼지로 표시된 육분. 가공 규격과 배합량 확인이 필요합니다.',ARRAY['돼지','pork'],ARRAY[]::text[]),
 ('동물성 지방(닭, 오리)','Animal fat (chicken, duck)','지방·오일','닭과 오리 유래 동물성 지방. 종별 함량 및 원료 규격은 별도 확인이 필요합니다.',ARRAY['닭','chicken','오리','duck'],ARRAY['동물성유지(닭, 오리)']),
 ('동물성 지방(닭, 오리, 돼지)','Animal fat (chicken, duck, pork)','지방·오일','닭·오리·돼지 유래 동물성 지방. 종별 함량 및 원료 규격은 별도 확인이 필요합니다.',ARRAY['닭','chicken','오리','duck','돼지','pork'],ARRAY['동물성유지(닭, 오리, 돼지)','동물성 지방(돼지, 닭, 오리)','동물성유지(돼지, 닭, 오리)']),
 ('동물성 지방(닭, 칠면조, 오리)','Animal fat (chicken, turkey, duck)','지방·오일','닭·칠면조·오리 유래 동물성 지방. 종별 함량 및 원료 규격은 별도 확인이 필요합니다.',ARRAY['닭','chicken','칠면조','turkey','오리','duck'],ARRAY['동물성유지(닭, 칠면조, 오리)']),
 ('동물성 지방(가금류)','Animal fat (poultry)','지방·오일','가금류 유래 동물성 지방. 개별 가금류 종은 제품 표시로 확정할 수 없습니다.',ARRAY['가금류','poultry'],ARRAY['동물성유지(가금류)']),
 ('대두박(가수분해 대두단백질)','Soybean meal (hydrolyzed soy protein)','식물성 단백질','제조사에서 가수분해 대두단백질로 명시한 대두 원료. 가수분해 규격과 잔존 단백질 등은 확인이 필요합니다.',ARRAY['대두','soy'],ARRAY[]::text[]),
 ('효모(만난올리고당의 원료)','Yeast (mannan oligosaccharide source)','기능성 성분','만난올리고당의 원료로 표시된 효모. 분리된 만난올리고당 함량이나 효능은 확정할 수 없습니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('가수분해효모(만난올리고당의 원료)','Hydrolyzed yeast (mannan oligosaccharide source)','기능성 성분','만난올리고당의 원료로 표시된 가수분해 효모. 원료 규격과 함량은 별도 확인이 필요합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('효모추출물(베타글루칸의 원료)','Yeast extract (beta-glucan source)','기능성 성분','베타글루칸의 원료로 표시된 효모추출물. 베타글루칸 함량과 원료 규격은 별도 확인이 필요합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('효모(만난올리고당 및 베타글루칸의 원료)','Yeast (mannan oligosaccharide and beta-glucan source)','기능성 성분','만난올리고당과 베타글루칸의 원료로 표시된 효모. 두 성분의 함량은 별도 확인이 필요합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('뮤코다당단백','Mucopolysaccharide protein','기능성 성분','뮤코다당단백으로 표시된 원료. 세부 화학 조성, 유래와 배합량은 별도 확인이 필요합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('치커리 펄프','Chicory pulp','과일·채소·식이섬유','치커리 펄프로 표시된 식물 원료. 뿌리 분말 및 추출물과 가공 형태를 구분합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('토마토 분말','Tomato powder','과일·채소·식이섬유','토마토 분말로 표시된 원료. 토마토박과 가공 형태 및 원료 규격을 구분합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('금잔화 추출물','Marigold extract','기능성 성분','금잔화 추출물로 표시된 원료. 금잔화 분말 또는 순수 루테인과 구분합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('금잔화추출물(루테인의 원료)','Marigold extract (lutein source)','기능성 성분','루테인의 원료로 표시된 금잔화 추출물. 루테인 함량을 표시만으로 확정할 수 없습니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('초록입홍합추출물','Green-lipped mussel extract','기능성 성분','초록입홍합 유래 추출물로 표시된 원료. 추출 규격과 배합량을 확인해야 합니다.',ARRAY['홍합','mussel','shellfish'],ARRAY[]::text[]),
 ('카제인칼슘','Calcium caseinate','동물성 단백질','카제인칼슘으로 표시된 우유 유래 단백질 원료. 원료 규격 및 배합량을 확인해야 합니다.',ARRAY['우유','milk','dairy'],ARRAY[]::text[]),
 ('쌀전분','Rice starch','탄수화물·곡물','쌀에서 분리한 전분으로 표시된 원료. 쌀과 쌀 단백질 원료와 구분합니다.',ARRAY['쌀','rice'],ARRAY[]::text[]),
 ('천연향료(닭간)','Natural flavor (chicken liver)','기능성 성분','닭 간으로 표시된 천연향료. 실제 유래, 원료 규격, 제조 방식과 배합량은 별도 확인이 필요합니다.',ARRAY['닭','chicken'],ARRAY['천연착향료(닭간)']),
 ('천연향료(돼지간)','Natural flavor (pork liver)','기능성 성분','돼지 간으로 표시된 천연향료. 실제 유래, 원료 규격, 제조 방식과 배합량은 별도 확인이 필요합니다.',ARRAY['돼지','pork'],ARRAY['천연착향료(돼지간)']),
 ('비타민제(비타민E, 비타민C)','Vitamin premix (vitamins E, C)','비타민·미네랄','비타민 E와 C로 표시된 비타민제 합제. 화학형과 각 함량은 별도 확인이 필요합니다.',ARRAY[]::text[],ARRAY['비타민류합제(비타민E,비타민C)']),
 ('미량광물질류합제(황산제일철, 산화아연)','Trace mineral premix (ferrous sulfate, zinc oxide)','비타민·미네랄','황산제일철과 산화아연으로 표시된 미량광물질류 합제. 각 원료 규격과 배합량을 확인해야 합니다.',ARRAY[]::text[],ARRAY['미량광물질류합제(산화아연,황산제일철)','미광량물질류합제(황산제일철,산화아연)']),
 ('제삼인산나트륨','Trisodium phosphate','비타민·미네랄','제삼인산나트륨으로 표시된 무기질 원료. 전체 식단의 나트륨·인 함량을 확인해야 합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('제일인산나트륨','Monosodium phosphate','비타민·미네랄','제일인산나트륨으로 표시된 무기질 원료. 전체 식단의 나트륨·인 함량을 확인해야 합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('젖산칼슘','Calcium lactate','비타민·미네랄','젖산칼슘으로 표시된 무기질 원료. 원료 규격과 식단 전체 칼슘 함량을 확인해야 합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('글루콘산칼슘','Calcium gluconate','비타민·미네랄','글루콘산칼슘으로 표시된 무기질 원료. 원료 규격과 식단 전체 칼슘 함량을 확인해야 합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('가공소금','Processed salt','비타민·미네랄','가공소금으로 표시된 원료. 가공 방식 및 전체 식단의 나트륨 함량을 확인해야 합니다.',ARRAY[]::text[],ARRAY[]::text[]),
 ('d-토코페롤(혼합형)','Mixed d-tocopherols','비타민·미네랄','혼합형 d-토코페롤로 표시된 원료. 화학형별 함량 및 제조 목적을 별도 확인해야 합니다.',ARRAY[]::text[],ARRAY[]::text[])
) v(ko,en,category,note,allergens,aliases)
WHERE EXISTS (SELECT 1 FROM public.ingredient_label_source_documents d CROSS JOIN LATERAL jsonb_array_elements(d.ordered_items) j
 WHERE private.material_identity_strict_key(j->>'raw')=private.material_identity_strict_key(v.ko)
 OR private.material_identity_strict_key(j->>'raw') IN (SELECT private.material_identity_strict_key(a) FROM unnest(v.aliases) a))
AND NOT EXISTS(SELECT 1 FROM public.canonical_ingredients c WHERE c.status='active' AND private.material_identity_strict_key(c.canonical_name_ko)=private.material_identity_strict_key(v.ko))
ON CONFLICT(name_ko) DO NOTHING;
INSERT INTO public.canonical_ingredient_aliases(canonical_ingredient_id,alias_text,normalized_alias,language_code,alias_type)
SELECT c.id,a.alias,public.normalize_ingredient_identity(a.alias),'ko','label'
FROM (VALUES ('육류(닭, 돼지)','육류(돼지, 닭)'),('동물성 유도단백질(닭, 칠면조)','유도단백질(닭, 칠면조)'),
 ('계육분','육분(닭)'),('아마씨','아마인'),('프락토올리고당','프락토올리고당(FOS)'),('베타카로틴','프로비타민A(베타-카로틴)'),
 ('천연향료','천연착향료')) a(ko,alias)
JOIN public.canonical_ingredients c ON c.canonical_name_ko=a.ko AND c.status='active'
WHERE EXISTS (SELECT 1 FROM public.ingredient_label_source_documents d CROSS JOIN LATERAL jsonb_array_elements(d.ordered_items) j
 WHERE private.material_identity_strict_key(j->>'raw')=private.material_identity_strict_key(a.alias))
ON CONFLICT(normalized_alias,language_code) DO NOTHING;
-- RLS on observations is intentionally restrictive. Resolve a document's
-- current product through its indexed source URL first, avoiding repeated
-- per-observation RLS scans when fetching the public evidence document.
CREATE FUNCTION private.source_document_publishable(document UUID,source_url text,raw_label text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.product_ingredient_label_sets l JOIN public.products p ON p.id=l.product_id
 WHERE l.is_current AND l.source_reference=source_url AND l.raw_label_text=raw_label
 AND p.is_visible AND p.catalog_archived_at IS NULL AND p.verification_status IN ('reviewed','verified')
 AND (NOT private.hide_unverified_products_enabled() OR p.verification_status='verified')
 AND private.product_ingredients_publishable(p.id)
 AND EXISTS(SELECT 1 FROM public.ingredient_label_source_observations o JOIN public.product_ingredient_label_items i ON i.id=o.label_item_id
 WHERE i.label_set_id=l.id AND o.source_document_id=document));
$$;
REVOKE ALL ON FUNCTION private.source_document_publishable(UUID,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.source_document_publishable(UUID,text,text) TO anon,authenticated;
DROP POLICY public_manufacturer_document_read ON public.ingredient_label_source_documents;
CREATE POLICY public_manufacturer_document_read ON public.ingredient_label_source_documents FOR SELECT TO anon,authenticated
 USING(private.source_document_publishable(id,source_url,raw_label_text));
COMMIT;
