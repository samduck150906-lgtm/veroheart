import type { Product } from '../types';
const nutrientAliases: Record<string, string> = {crude_protein:'protein',crude_fat:'fat',crude_fiber:'fiber',crude_ash:'ash'};
export function nutrientCodeMatches(actual: string, expected: string): boolean {
  return (nutrientAliases[actual] ?? actual) === (nutrientAliases[expected] ?? expected);
}
/** An unspecified duplicate does not cancel a recorded bound. Conflicting
 * explicit qualifiers are left unresolved; no first-row selection. */
export function nutrientQualifier(product: Product, code: string, value: number) {
  const facts = (product.nutrientEvidence ?? []).filter(fact => nutrientCodeMatches(fact.nutrientCode, code) &&
    fact.value === value && fact.unit === 'g/100g' && fact.basis === 'as_fed' && fact.sourceUrl && fact.sourceVersion && fact.qualifier !== 'unspecified');
  const qualifiers = new Set(facts.map(fact => fact.qualifier));
  return qualifiers.size === 1 ? facts[0].qualifier : undefined;
}
export function isMilkProduct(product: Product): boolean {
  return /milk|분유|밀크|대용유/i.test([product.name, product.displayName, product.subCategory].join(' '));
}

/** A product category and an absent stage cannot establish adult sole-diet use. */
export function adultDietScope(product: Product): boolean {
  const stages = product.targetLifeStage ?? [];
  return product.category === 'food' && ['dog', 'cat'].includes(product.targetPetType ?? '') &&
    !product.requiresVeterinaryGuidance && stages.some(stage => /^(adult|어덜트|성견|성묘|성체)$/i.test(stage)) &&
    !stages.some(stage => /puppy|kitten|growth|reproduction|퍼피|키튼|성장|임신|수유|올스테이지/i.test(stage)) &&
    !isMilkProduct(product);
}

/** Minimum and maximum bounds must not be treated as typical concentrations.
 * Require matching profile values and a common, explicit as-fed mass basis. */
export function hasRepresentativeNutrients(product: Product, codes: string[]): boolean {
  const keys = { crude_protein: 'crudeProtein', crude_fat: 'crudeFat', crude_fiber: 'crudeFiber', crude_ash: 'crudeAsh', moisture: 'moisture', calcium: 'calcium', phosphorus: 'phosphorus' } as const;
  let source: string | undefined;
  return codes.every(code => {
    const key = keys[code as keyof typeof keys];
    const facts = (product.nutrientEvidence ?? []).filter(fact => nutrientCodeMatches(fact.nutrientCode, code));
    if (!key || facts.length !== 1) return false;
    const fact = facts[0];
    const identity = `${fact.sourceUrl}|${fact.sourceVersion}`;
    if (!source) source = identity;
    return Boolean(fact.sourceUrl && fact.sourceVersion) && identity === source &&
      fact.unit === 'g/100g' && fact.basis === 'as_fed' && ['typical', 'exact'].includes(fact.qualifier) &&
      Number.isFinite(fact.value) && fact.value === product.guaranteedAnalysis?.[key];
  });
}
