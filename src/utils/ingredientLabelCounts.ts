import type { Product } from '../types';

export function ingredientLabelCounts(product: Product) {
  return {
    declared: product.ingredientLabelEntries?.length ?? product.ingredients.length + (product.unknownIngredientTerms?.length ?? 0),
    sourceConfirmed: product.confirmedLabelIngredientCount,
    traitsResolved: product.ingredientLabelEntries?.filter(entry=>entry.traitResolved).length ?? product.ingredients.length,
  };
}

export function hasConfirmedIngredientSources(product: Product): boolean {
  const counts = ingredientLabelCounts(product);
  return product.analysisStatus === 'ready' && counts.declared > 0 && counts.sourceConfirmed === counts.declared &&
    counts.traitsResolved === counts.declared && product.ingredients.length === counts.declared && !product.unknownIngredientTerms?.length;
}
