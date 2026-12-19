import { describe, expect, it } from 'vitest';
import { DEFAULT_USER_PET_PROFILE, type Product, type Ingredient } from '../types';
import { reviewedLabelFixture } from '../test/reviewedLabelFixture';
import { ingredientCompatibility, ingredientCompatibilityText } from './ingredientCompatibility';

function ingredient(id: string, nameKo: string, riskLevel: Ingredient['riskLevel'] = 'safe'): Ingredient {
  return { id, nameKo, nameEn: '', purpose: '', riskLevel };
}
const profile = { ...DEFAULT_USER_PET_PROFILE, id: 'pet', allergies: ['닭고기'] };
const product: Product = reviewedLabelFixture({
  id: 'product', brand: '브랜드', name: '사료', category: 'food', targetPetType: 'dog',
  imageUrl: '', reviewsCount: 0, averageRating: 0, analysisStatus: 'ready',
  ingredients: [ingredient('1', '닭고기'), ingredient('2', '현미'), ingredient('3', '양파', 'danger')],
});

describe('registered ingredient compatibility', () => {
  it('counts individually checked ingredients rather than converting the score to a percent', () => {
    expect(ingredientCompatibility(product, profile)).toEqual({ matched: 1, total: 3, percent: 33, partial: false });
    expect(ingredientCompatibilityText(ingredientCompatibility(product, profile)!)).toContain('33% 부합');
  });
  it('labels partial coverage and withholds conflict, unloaded and guest results', () => {
    const partial = { ...product, ingredientLabelEvidence: undefined, unknownIngredientTerms: ['미확인'] };
    expect(ingredientCompatibilityText(ingredientCompatibility(partial, profile)!)).toContain('일부 원료 기준');
    expect(ingredientCompatibility({ ...product, analysisStatus: 'blocked' }, profile)).toBeNull();
    expect(ingredientCompatibility({ ...product, ingredientDataLoaded: false }, profile)).toBeNull();
    expect(ingredientCompatibility(product, DEFAULT_USER_PET_PROFILE)).toBeNull();
  });
});
