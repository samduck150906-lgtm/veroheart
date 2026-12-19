import type { Product, UserPetProfile } from '../types';
import { assessIngredient } from '../analysis/ingredientAssessment';
import { productAnalysisReadiness } from '../analysis/analysisReadiness';
import { isRealPetProfile } from './displayVerdict';

/** Share of individually checked, registered ingredients without a recorded
 * avoidance or caution signal. This is a count, not a nutritional score. */
export function ingredientCompatibility(product: Product, profile: UserPetProfile) {
  const total = product.ingredients.length;
  const readiness = productAnalysisReadiness(product);
  const species = profile.species === 'Cat' ? 'cat' : 'dog';
  if (!isRealPetProfile(profile) || !total || product.ingredientDataLoaded === false
    || readiness.status === 'blocked' || readiness.status === 'unavailable'
    || product.requiresVeterinaryGuidance
    || (product.targetPetType !== species && product.targetPetType !== 'all')) return null;
  const matched = product.ingredients.filter(ingredient => assessIngredient(ingredient, profile).kind === 'general').length;
  return { matched, total, percent: Math.floor(matched * 100 / total), partial: readiness.status !== 'ready' };
}

export function ingredientCompatibilityText(result: NonNullable<ReturnType<typeof ingredientCompatibility>>) {
  return `등록 원료 대조 ${result.percent}% 부합 (${result.matched}/${result.total}개${result.partial ? ' · 일부 원료 기준' : ''})`;
}
