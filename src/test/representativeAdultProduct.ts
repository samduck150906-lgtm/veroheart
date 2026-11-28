import type { Product } from '../types';
import { reviewedLabelFixture } from './reviewedLabelFixture';

/** Synthetic, explicitly sourced adult fixture for calculator regression tests.
 * Production rows must supply their own evidence; this helper is test-only. */
export function representativeAdultProduct(product: Product): Product {
  const keys = { crudeProtein:'crude_protein',crudeFat:'crude_fat',crudeFiber:'crude_fiber',crudeAsh:'crude_ash',moisture:'moisture',calcium:'calcium',phosphorus:'phosphorus' };
  const scoped: Product = {targetPetType:'dog',targetLifeStage:['adult'],...product,
    nutrientEvidence:product.nutrientEvidence??Object.entries(product.guaranteedAnalysis??{}).flatMap(([key,value])=>
      keys[key as keyof typeof keys]&&typeof value==='number'?[{
        nutrientCode:keys[key as keyof typeof keys],name:key,value,unit:'g/100g',basis:'as_fed' as const,qualifier:'typical' as const,
        sourceUrl:'https://synthetic.example/adult-fixture',sourceVersion:'synthetic-qa-only-v1',
      }]:[]),
  };
  return scoped.ingredientLabelEvidence ? scoped : reviewedLabelFixture(scoped);
}
