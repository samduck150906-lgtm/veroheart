-- Manufacturer product pages checked on 2026-12-19. Record their stated age
-- ranges on the exact corresponding catalog rows with previously missing ages.
-- The blocked ingredient review and publication state remain authoritative.
UPDATE public.products AS p
SET target_life_stage = ARRAY[verified.age_label]::TEXT[]
FROM (VALUES
  ('2cd5cf48-3701-480d-bc89-4bca91210c0e'::UUID, 'https://www.royalcanin.com/kr/dogs/products/retail-products/labrador-retriever-adult-2487', 'dog', '성견(15개월 이상)'),
  ('223e2acf-a75f-4f25-9549-8fdab8c821f9'::UUID, 'https://www.royalcanin.com/kr/dogs/products/retail-products/chihuahua-puppy-2438', 'dog', '성장기(2~8개월)'),
  ('492f2ebf-b6cc-44fa-a3e7-431757d6c245'::UUID, 'https://evolvepetfood.com/dry-cat-food/evolve-classic-chicken-brown-rice-recipe-cat-food', 'cat', '전연령'),
  ('e2f4d6b8-2345-5678-9012-34567890abcd'::UUID, 'https://apac.orijenpetfoods.com/en/dogs/dog-food/ap-ori-ds-original-dog.html', 'dog', '전연령')
) AS verified(id, source_url, species, age_label)
WHERE p.id = verified.id
  AND p.catalog_source_url = verified.source_url
  AND p.target_pet_type::TEXT = verified.species
  AND p.analysis_status = 'blocked'
  AND COALESCE(cardinality(p.target_life_stage), 0) = 0;
