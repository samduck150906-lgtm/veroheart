-- The manufacturer identifies BabyDog Milk as a milk replacer for puppies
-- from birth through weaning (0–2 months). Reviewed on 2026-12-18.
-- https://www.royalcanin.com/kr/dogs/products/retail-products/babydog-milk-2300
-- Scope the correction to the exact source and only the missing age value.
-- The product's existing blocked analysis and publication intent are preserved.
UPDATE public.products
SET target_life_stage = ARRAY['성장기(0~2개월)']::TEXT[]
WHERE id = '6eb21c72-f612-446f-bba6-3de481f847f5'::UUID
  AND catalog_source_url = 'https://www.royalcanin.com/kr/dogs/products/retail-products/babydog-milk-2300'
  AND target_pet_type = 'dog'
  AND COALESCE(cardinality(target_life_stage), 0) = 0;
