-- Exact names observed in the captured manufacturer label documents. Preserve
-- specified animal species and processing; do not infer unspecified subingredients,
-- quantities, safety or nutritional adequacy from a source label.
BEGIN;
INSERT INTO public.ingredients(name_ko,name_en,category,risk_level,description,allergy_triggers)
SELECT v.ko,v.en,v.category,'caution'::public.risk_level_enum,v.note,v.allergens
FROM (VALUES
 ('동물성 유도단백질(닭, 칠면조, 돼지)','Animal protein derivatives (chicken, turkey, pork)','동물성 단백질','제조사 표시의 닭·칠면조·돼지 유래 단백질 혼합 원료. 가공 방식과 각 성분 비율은 원료 규격 확인이 필요합니다.',ARRAY['닭','칠면조','돼지']),
 ('동물성 유도단백질(닭, 칠면조)','Animal protein derivatives (chicken, turkey)','동물성 단백질','제조사 표시의 닭·칠면조 유래 단백질 원료. 가공 방식과 각 성분 비율은 원료 규격 확인이 필요합니다.',ARRAY['닭','칠면조']),
 ('육류(닭, 돼지)','Meat (chicken, pork)','동물성 단백질','닭과 돼지 유래 육류로 표시된 혼합 원료. 부위 및 배합량은 표시만으로 확정할 수 없습니다.',ARRAY['닭','돼지']),
 ('뮤코다당단백(콘드로이틴의 원료)','Mucopolysaccharide protein (chondroitin source)','기능성 성분','제조사에서 콘드로이틴의 원료로 표시한 성분입니다. 순수 콘드로이틴이나 함량, 동물 유래 종을 확정할 수 없습니다.',ARRAY[]::text[]),
 ('금잔화 분말','Marigold powder','기능성 성분','금잔화 분말로 표시된 식물 원료입니다. 추출물과 구분하며 원료 규격과 배합량을 확인해야 합니다.',ARRAY[]::text[]),
 ('차전자피식이섬유','Psyllium husk dietary fiber','과일·채소·식이섬유','차전자피 유래 식이섬유로 표시된 원료입니다. 섬유 함량과 제품 내 배합량은 별도 확인이 필요합니다.',ARRAY[]::text[]),
 ('베타카로틴','Beta-carotene','비타민·미네랄','카로티노이드 계열 물질로 표시된 원료입니다. 화학형, 용도, 함량과 대상 동물에 따른 영양 적용을 확인해야 합니다.',ARRAY[]::text[]),
 ('황산칼슘','Calcium sulfate','비타민·미네랄','황산칼슘으로 표시된 무기질 원료입니다. 원료 규격과 제품의 전체 무기질 함량을 확인해야 합니다.',ARRAY[]::text[]),
 ('젖산','Lactic acid','기능성 성분','젖산으로 표시된 원료입니다. 제조 목적, 원료 규격과 배합량은 별도 확인이 필요합니다.',ARRAY[]::text[]),
 ('L-트립토판','L-Tryptophan','기능성 성분','L형 트립토판으로 표시된 아미노산 원료입니다. 제품 전체 아미노산 구성과 배합량을 확인해야 합니다.',ARRAY[]::text[]),
 ('구연산칼륨','Potassium citrate','비타민·미네랄','구연산칼륨으로 표시된 원료입니다. 화학형과 배합량, 전체 식단의 무기질 구성을 확인해야 합니다.',ARRAY[]::text[]),
 ('염화칼슘','Calcium chloride','비타민·미네랄','염화칼슘으로 표시된 무기질 원료입니다. 배합량과 식단 전체의 무기질 구성을 확인해야 합니다.',ARRAY[]::text[]),
 ('알긴산칼륨','Potassium alginate','기능성 성분','알긴산칼륨으로 표시된 원료입니다. 원료 규격과 용도 및 배합량을 확인해야 합니다.',ARRAY[]::text[]),
 ('로커스트콩검','Locust bean gum','기능성 성분','로커스트콩검으로 표시된 원료입니다. 원료 규격, 용도와 배합량을 확인해야 합니다.',ARRAY[]::text[]),
 ('통밀','Whole wheat','탄수화물·곡물','통밀로 표시된 곡물 원료입니다. 밀가루와 가공 형태를 구분하여 전체 식단을 확인해야 합니다.',ARRAY['밀']),
 ('통귀리','Whole oats','탄수화물·곡물','통귀리로 표시된 곡물 원료입니다. 가공 형태와 배합량은 별도 확인이 필요합니다.',ARRAY['귀리']),
 ('통옥수수','Whole corn','탄수화물·곡물','통옥수수로 표시된 곡물 원료입니다. 옥수수 전분·단백질박과 구분합니다.',ARRAY['옥수수']),
 ('돼지간','Pork liver','동물성 단백질','돼지 간으로 표시된 원료입니다. 원료 규격과 배합량은 별도 확인이 필요합니다.',ARRAY['돼지']),
 ('피칸껍질','Pecan shell','과일·채소·식이섬유','피칸 껍질로 표시된 원료입니다. 피칸 알맹이와 구분하며 가공 형태 및 원료 규격을 확인해야 합니다.',ARRAY[]::text[]),
 ('아미노산제 합제','Amino acid premix','기능성 성분','제조사가 아미노산제 합제로 표시한 원료입니다. 개별 아미노산의 종류와 배합량이 명시되지 않아 세부 조성을 확인해야 합니다.',ARRAY[]::text[])
) v(ko,en,category,note,allergens)
WHERE EXISTS (SELECT 1 FROM public.ingredient_label_source_documents d CROSS JOIN LATERAL jsonb_array_elements(d.ordered_items) j
  WHERE private.material_identity_strict_key(j->>'raw')=private.material_identity_strict_key(v.ko))
AND NOT EXISTS (SELECT 1 FROM public.canonical_ingredients c WHERE c.status='active' AND private.material_identity_strict_key(c.canonical_name_ko)=private.material_identity_strict_key(v.ko))
ON CONFLICT(name_ko) DO NOTHING;

-- Direct spelling or translation equivalents of specific existing identities.
INSERT INTO public.canonical_ingredient_aliases(canonical_ingredient_id,alias_text,normalized_alias,language_code,alias_type)
SELECT c.id,a.alias,public.normalize_ingredient_identity(a.alias),a.lang,'label'
FROM (VALUES ('보리지 오일','보리지유','ko'),('인산이칼슘','제이인산칼슘','ko'),
 ('녹차 추출물','緑茶エキス','ja'),('단백질 가수분해물','タンパク加水分解物','ja'),
 ('비타민 E','ビタミンE','ja'),('참치','まぐろ','ja'),('참치','マグロ','ja'),('닭고기 지방','계유','ko')) a(ko,alias,lang)
JOIN public.canonical_ingredients c ON c.canonical_name_ko=a.ko AND c.status='active'
WHERE EXISTS (SELECT 1 FROM public.ingredient_label_source_documents d CROSS JOIN LATERAL jsonb_array_elements(d.ordered_items) j
 WHERE private.material_identity_strict_key(j->>'raw')=private.material_identity_strict_key(a.alias))
ON CONFLICT(normalized_alias,language_code) DO NOTHING;
COMMIT;
