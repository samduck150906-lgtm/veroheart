// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('ranks exact identity and global ratings before pagination, excluding unpublished products',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
      CREATE SCHEMA private;
      CREATE FUNCTION public.similarity(TEXT,TEXT) RETURNS REAL LANGUAGE SQL IMMUTABLE AS 'SELECT CASE WHEN $2 = '''' THEN 0::REAL ELSE 0.3::REAL END';
      CREATE TABLE products(id UUID PRIMARY KEY,name TEXT,display_name TEXT,barcode TEXT,brand_name TEXT,main_category TEXT,target_pet_type TEXT,is_visible BOOLEAN,verification_status TEXT,avg_rating REAL,review_count INTEGER,is_pinned BOOLEAN,pinned_order INTEGER,has_ingredients BOOLEAN,catalog_search_text TEXT,catalog_search_document TSVECTOR);
      CREATE TABLE product_aliases(product_id UUID,normalized_alias TEXT,is_searchable BOOLEAN);
      CREATE TABLE product_ingredient_label_sets(id UUID,product_id UUID,is_current BOOLEAN);
      CREATE TABLE product_ingredient_label_items(label_set_id UUID,raw_ingredient_text TEXT,match_status TEXT,canonical_ingredient_id UUID,legacy_ingredient_id UUID);
      CREATE TABLE canonical_ingredients(id UUID,canonical_name_ko TEXT,canonical_name_en TEXT,status TEXT,legacy_ingredient_id UUID);
      CREATE TABLE ingredients(id UUID,name_ko TEXT,name_en TEXT,is_visible BOOLEAN NOT NULL DEFAULT TRUE);
      CREATE TABLE product_ingredients(product_id UUID,ingredient_id UUID);
      INSERT INTO products SELECT ('00000000-0000-0000-0000-'||LPAD(n::TEXT,12,'0'))::UUID,'다른 제품 '||n,NULL,NULL,'미니 인도어 어덜트','사료','dog',TRUE,'reviewed',n::REAL/100,1,FALSE,NULL,FALSE,'미니 인도어 어덜트',TO_TSVECTOR('simple','미니 인도어 어덜트') FROM generate_series(1,150) n;
      INSERT INTO product_aliases SELECT id,'미니 인도어 어덜트',TRUE FROM products;
      INSERT INTO products VALUES('00000000-0000-0000-0000-000000000201','미니 인도어 어덜트',NULL,NULL,'브랜드','사료','dog',TRUE,'reviewed',0,0,FALSE,NULL,FALSE,'미니 인도어 어덜트',TO_TSVECTOR('simple','미니 인도어 어덜트'));
      INSERT INTO products VALUES('00000000-0000-0000-0000-000000000202','미니 인도어 어덜트',NULL,NULL,'브랜드','사료','dog',TRUE,'pending',5,999,FALSE,NULL,FALSE,'미니 인도어 어덜트',TO_TSVECTOR('simple','미니 인도어 어덜트'));`);
    await db.exec(readFileSync('supabase/migrations/20261128130000_exact_catalog_identity_priority.sql','utf8'));
    const browseBefore=await db.query(`SELECT * FROM search_catalog_products('','사료','dog',100,0,'relevance')`);
    const keywordBefore=await db.query(`SELECT * FROM search_catalog_products('미니 인도어 어덜트','사료','dog',100,0,'relevance')`);
    await db.exec(readFileSync('supabase/migrations/20261219161000_fast_public_catalog_browse.sql','utf8'));
    expect((await db.query(`SELECT * FROM search_catalog_products('','사료','dog',100,0,'relevance')`)).rows).toEqual(browseBefore.rows);
    expect((await db.query(`SELECT * FROM search_catalog_products('미니 인도어 어덜트','사료','dog',100,0,'relevance')`)).rows).toEqual(keywordBefore.rows);
    for(const query of ['미니 인도어 어덜트','미니인도어어덜트','00000000-0000-0000-0000-000000000201']){
      const result=await db.query<{product_id:string}>(`SELECT * FROM search_catalog_products($1,'사료','dog',100,0,'relevance')`,[query]);
      expect(result.rows[0].product_id).toBe('00000000-0000-0000-0000-000000000201');
      expect(result.rows.some(row=>row.product_id.endsWith('202'))).toBe(false);
    }
    const first=await db.query<{product_id:string}>(`SELECT * FROM search_catalog_products('','사료','dog',100,0,'rating')`);
    const second=await db.query<{product_id:string}>(`SELECT * FROM search_catalog_products('','사료','dog',100,100,'rating')`);
    expect(first.rows[0].product_id).toBe('00000000-0000-0000-0000-000000000150');
    expect(first.rows).toHaveLength(100);expect(second.rows).toHaveLength(51);
    expect(new Set([...first.rows,...second.rows].map(row=>row.product_id)).size).toBe(151);
  }finally{await db.close();}
},15000);
