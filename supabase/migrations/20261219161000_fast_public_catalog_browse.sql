-- Reduce the cost of the public product visibility gate and empty catalog browsing.
-- Keep the exact same RLS, sort order, ranking, filters and RPC signatures.
BEGIN;
CREATE INDEX IF NOT EXISTS ingredients_hidden_visibility_idx ON public.ingredients(id) WHERE NOT is_visible;

CREATE OR REPLACE FUNCTION private.product_ingredients_publishable(product UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.ingredients WHERE NOT is_visible) THEN TRUE
  ELSE NOT EXISTS (
    SELECT 1 FROM public.product_ingredients pi JOIN public.ingredients g ON g.id = pi.ingredient_id
    WHERE pi.product_id = product AND NOT g.is_visible
  ) AND NOT EXISTS (
    SELECT 1 FROM public.product_ingredient_label_sets ls
    JOIN public.product_ingredient_label_items li ON li.label_set_id = ls.id
    LEFT JOIN public.canonical_ingredients c ON c.id = li.canonical_ingredient_id
    JOIN public.ingredients g ON g.id = COALESCE(li.legacy_ingredient_id,c.legacy_ingredient_id)
    WHERE ls.product_id = product AND ls.is_current AND NOT g.is_visible
  ) END;
$$;

CREATE OR REPLACE FUNCTION public.search_catalog_products(
  p_query TEXT,
  p_category TEXT,
  p_pet_type TEXT,
  p_limit INTEGER,
  p_offset INTEGER,
  p_sort TEXT
)
RETURNS TABLE (
  product_id UUID,
  rank DOUBLE PRECISION
)
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH normalized AS (
    SELECT
      BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_query, '')), '\s+', ' ', 'g')) AS query_text,
      BTRIM(COALESCE(p_category, '')) AS category,
      LOWER(BTRIM(COALESCE(p_pet_type, ''))) AS pet_type
  ),
  parsed AS (
    SELECT
      query_text,
      category,
      pet_type,
      CASE
        WHEN query_text = '' THEN NULL::TSQUERY
        ELSE WEBSEARCH_TO_TSQUERY('simple', query_text)
      END AS text_query
    FROM normalized
  ),
  browse AS (
    SELECT p.id AS product_id, 0 AS exact_identity, 0::DOUBLE PRECISION AS score,
      p.avg_rating, p.review_count, p.is_pinned, p.pinned_order, p.has_ingredients
    FROM public.products AS p CROSS JOIN parsed AS q
    WHERE q.query_text = ''
      AND p.is_visible = TRUE
      AND p.verification_status IN ('reviewed', 'verified')
      AND (q.category = '' OR q.category = '전체' OR p.main_category = q.category)
      AND (q.pet_type = '' OR (q.pet_type IN ('dog', 'cat') AND p.target_pet_type IN (q.pet_type, 'all'))
        OR (q.pet_type = 'all' AND p.target_pet_type = 'all'))
  ),
  scored AS (
    SELECT
      p.id AS product_id,
      CASE WHEN q.query_text <> '' AND (REGEXP_REPLACE(LOWER(COALESCE(NULLIF(p.display_name, ''), p.name)), '[[:space:]]+', '', 'g') = REGEXP_REPLACE(q.query_text, '[[:space:]]+', '', 'g') OR LOWER(p.id::TEXT) = q.query_text OR COALESCE(p.barcode, '') = q.query_text) THEN 1 ELSE 0 END AS exact_identity,
      (
        -- weight: barcode 1000
        CASE
          WHEN q.query_text ~ '^\d{8,14}$'
            AND REGEXP_REPLACE(COALESCE(p.barcode, ''), '\D', '', 'g') = q.query_text
            THEN 1000
          ELSE 0
        END +
        -- weight: name 800
        CASE
          WHEN q.query_text <> '' AND LOWER(COALESCE(NULLIF(p.display_name, ''), p.name)) = q.query_text THEN 800
          WHEN q.query_text <> '' AND LEFT(LOWER(COALESCE(NULLIF(p.display_name, ''), p.name)), LENGTH(q.query_text)) = q.query_text THEN 750
          WHEN q.query_text <> '' AND STRPOS(LOWER(COALESCE(NULLIF(p.display_name, ''), p.name)), q.query_text) > 0 THEN 700
          ELSE 0
        END +
        -- weight: brand 600
        CASE
          WHEN q.query_text <> '' AND LOWER(COALESCE(p.brand_name, '')) = q.query_text THEN 600
          WHEN q.query_text <> '' AND LEFT(LOWER(COALESCE(p.brand_name, '')), LENGTH(q.query_text)) = q.query_text THEN 550
          WHEN q.query_text <> '' AND STRPOS(LOWER(COALESCE(p.brand_name, '')), q.query_text) > 0 THEN 500
          ELSE 0
        END +
        -- weight: alias 400
        CASE WHEN q.query_text <> '' AND STRPOS(COALESCE(a.alias_text, ''), q.query_text) > 0 THEN 400 ELSE 0 END +
        -- weight: ingredient 300
        CASE WHEN q.query_text <> '' AND STRPOS(COALESCE(i.ingredient_text, ''), q.query_text) > 0 THEN 300 ELSE 0 END +
        CASE
          WHEN q.text_query IS NOT NULL
            THEN TS_RANK_CD(
              TO_TSVECTOR(
                'simple'::REGCONFIG,
                p.catalog_search_text || ' ' || COALESCE(a.alias_text, '') || ' ' || COALESCE(i.ingredient_text, '')
              ),
              q.text_query
            ) * 200
          ELSE 0
        END +
        -- weight: trigram 100
        GREATEST(
          public.SIMILARITY(p.catalog_search_text, q.query_text),
          public.SIMILARITY(COALESCE(a.alias_text, ''), q.query_text),
          public.SIMILARITY(COALESCE(i.ingredient_text, ''), q.query_text)
        ) * 100
      )::DOUBLE PRECISION AS score,
      p.avg_rating,
      p.review_count,
      p.is_pinned,
      p.pinned_order,
      p.has_ingredients
    FROM public.products AS p
    CROSS JOIN parsed AS q
    LEFT JOIN LATERAL (
      SELECT STRING_AGG(LOWER(pa.normalized_alias), ' ') AS alias_text
      FROM public.product_aliases AS pa
      WHERE pa.product_id = p.id
        AND pa.is_searchable = TRUE
    ) AS a ON TRUE
    LEFT JOIN LATERAL (
      SELECT CASE WHEN EXISTS (
        SELECT 1 FROM public.product_ingredient_label_sets AS current_label
        WHERE current_label.product_id = p.id AND current_label.is_current
      ) THEN (
        SELECT STRING_AGG(LOWER(
          COALESCE(item.raw_ingredient_text, '') || ' ' ||
          COALESCE(canonical.canonical_name_ko, '') || ' ' ||
          COALESCE(canonical.canonical_name_en, '') || ' ' ||
          COALESCE(ingredient.name_ko, '') || ' ' || COALESCE(ingredient.name_en, '')
        ), ' ')
        FROM public.product_ingredient_label_sets AS label_set
        JOIN public.product_ingredient_label_items AS item ON item.label_set_id = label_set.id
        LEFT JOIN public.canonical_ingredients AS canonical
          ON canonical.id = item.canonical_ingredient_id
          AND canonical.status = 'active' AND item.match_status = 'matched'
        LEFT JOIN public.ingredients AS ingredient
          ON ingredient.id = COALESCE(item.legacy_ingredient_id, canonical.legacy_ingredient_id)
          AND item.match_status = 'matched'
          AND (item.canonical_ingredient_id IS NULL OR canonical.id IS NOT NULL)
        WHERE label_set.product_id = p.id AND label_set.is_current
          AND item.match_status <> 'ignored'
      ) ELSE (
        SELECT STRING_AGG(
          LOWER(COALESCE(ingredient.name_ko, '') || ' ' || COALESCE(ingredient.name_en, '')),
          ' '
        )
        FROM public.product_ingredients AS link
        JOIN public.ingredients AS ingredient ON ingredient.id = link.ingredient_id
        WHERE link.product_id = p.id
      ) END AS ingredient_text
    ) AS i ON TRUE
    WHERE q.query_text <> '' AND p.is_visible = TRUE
      AND p.verification_status IN ('reviewed', 'verified')
      AND (q.category = '' OR q.category = '전체' OR p.main_category = q.category)
      AND (
        q.pet_type = '' OR
        (q.pet_type IN ('dog', 'cat') AND p.target_pet_type IN (q.pet_type, 'all')) OR
        (q.pet_type = 'all' AND p.target_pet_type = 'all')
      )
      AND (
        q.query_text = '' OR
        REGEXP_REPLACE(LOWER(COALESCE(NULLIF(p.display_name, ''), p.name)), '[[:space:]]+', '', 'g') = REGEXP_REPLACE(q.query_text, '[[:space:]]+', '', 'g') OR
        LOWER(p.id::TEXT) = q.query_text OR
        p.catalog_search_document @@ q.text_query OR
        TO_TSVECTOR(
          'simple'::REGCONFIG,
          COALESCE(a.alias_text, '') || ' ' || COALESCE(i.ingredient_text, '')
        ) @@ q.text_query OR
        STRPOS(p.catalog_search_text, q.query_text) > 0 OR
        STRPOS(COALESCE(a.alias_text, ''), q.query_text) > 0 OR
        STRPOS(COALESCE(i.ingredient_text, ''), q.query_text) > 0 OR
        GREATEST(
          public.SIMILARITY(p.catalog_search_text, q.query_text),
          public.SIMILARITY(COALESCE(a.alias_text, ''), q.query_text),
          public.SIMILARITY(COALESCE(i.ingredient_text, ''), q.query_text)
        ) >= 0.2
      )
  )
  SELECT product_id, score AS rank
  FROM (SELECT * FROM browse UNION ALL SELECT * FROM scored) AS results
  ORDER BY
    exact_identity DESC,
    CASE WHEN p_sort = 'rating' THEN COALESCE(avg_rating, 0) ELSE 0 END DESC,
    CASE WHEN p_sort = 'rating' THEN COALESCE(review_count, 0) ELSE 0 END DESC,
    score DESC,
    is_pinned DESC NULLS LAST,
    pinned_order ASC NULLS LAST,
    has_ingredients DESC,
    product_id ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 100))
  OFFSET GREATEST(COALESCE(p_offset, 0), 0);
$$;

REVOKE ALL ON FUNCTION public.search_catalog_products(TEXT, TEXT, TEXT, INTEGER, INTEGER, TEXT)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_catalog_products(TEXT, TEXT, TEXT, INTEGER, INTEGER, TEXT)
  TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
