-- Restrict this action to equivalent spellings already in the identity index.
-- The existing refresh trigger will see no term delta and will not reconcile labels.
CREATE FUNCTION public.admin_save_ingredient_alias_only(
  p_canonical_id uuid, p_alias text, p_reason text, p_actor text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_key text := public.normalize_ingredient_identity(p_alias);
  v_strict text := 'strict:' || private.material_identity_strict_key(p_alias);
  v_loose text := 'loose:' || private.material_identity_key(p_alias);
  v_inserted uuid;
BEGIN
  IF v_key IS NULL OR length(p_alias) > 300
     OR nullif(btrim(p_reason), '') IS NULL OR length(p_reason) > 1000
     OR nullif(btrim(p_actor), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_alias_input' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('material_identity_terms', 0));
  IF NOT EXISTS (
    SELECT 1 FROM public.canonical_ingredients
    WHERE id = p_canonical_id AND status = 'active' AND legacy_ingredient_id IS NOT NULL
  ) OR (SELECT count(*) FROM private.material_identity_terms
        WHERE term IN (v_strict, v_loose) AND canonical_id = p_canonical_id) <> 2
     OR EXISTS (SELECT 1 FROM private.material_identity_terms
        WHERE term IN (v_strict, v_loose) AND canonical_id <> p_canonical_id) THEN
    RAISE EXCEPTION 'alias_identity_requires_review' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.canonical_ingredient_aliases
    (canonical_ingredient_id, alias_text, normalized_alias, language_code)
  VALUES (p_canonical_id, btrim(p_alias), v_key, 'ko')
  ON CONFLICT (normalized_alias, language_code) DO NOTHING
  RETURNING id INTO v_inserted;
  IF v_inserted IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.canonical_ingredient_aliases
               WHERE normalized_alias = v_key AND language_code = 'ko'
                 AND canonical_ingredient_id = p_canonical_id) THEN
      RETURN false;
    END IF;
    RAISE EXCEPTION 'alias_collision' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.admin_audit_log(actor, action, target_table, target_id, detail)
  VALUES (p_actor, 'saveCanonicalAliasOnly', 'canonical_ingredient_aliases', v_inserted::text,
          jsonb_build_object('canonicalId', p_canonical_id, 'alias', btrim(p_alias), 'reason', p_reason));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_save_ingredient_alias_only(uuid,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_ingredient_alias_only(uuid,text,text,text) TO service_role;
