import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import { adultDietScope, hasRepresentativeNutrients } from './nutritionAssessmentScope';
import { analyzeFeed } from './feedAnalysis';
import { DEFAULT_USER_PET_PROFILE } from '../types';
const food:Product={id:'qa',name:'성체용 사료',brand:'QA',category:'food',targetPetType:'dog',targetLifeStage:['어덜트'],imageUrl:'',ingredients:[],reviewsCount:0,averageRating:0,
  guaranteedAnalysis:{crudeProtein:25,crudeFat:12,moisture:10}};
describe('nutrition comparison scope',()=>{
  it('does not recommend feeding grams from guaranteed bounds even with ready adult ingredients',()=>{
    const p:Product={...food,analysisStatus:'ready',ingredients:[{id:'rice',nameKo:'쌀',nameEn:'rice',purpose:'',riskLevel:'safe'}],guaranteedAnalysis:{crudeProtein:25,crudeFat:12,crudeFiber:3,crudeAsh:7,moisture:10}};
    expect(analyzeFeed(p,{...DEFAULT_USER_PET_PROFILE,weightKg:5}).feeding).toBeNull();
  });
  it.each([
    {targetLifeStage:[]},{targetPetType:undefined},{targetLifeStage:['퍼피']},
    {targetLifeStage:['어덜트','임신']},{requiresVeterinaryGuidance:true},{name:'베이비독 밀크'},
    {category:'supplement'},{category:'snack'},
  ])('does not assume adult sole-diet use from missing or different scope: %j',override=>{
    const p={...food,...override} as Product;
    expect(adultDietScope(p)).toBe(false);
    const result=analyzeFeed(p,{...DEFAULT_USER_PET_PROFILE,weightKg:5});
    expect(result.aafco.evaluated).toBe(false);expect(result.feeding).toBeNull();
  });
  it('requires a single same-source representative as-fed measurement per nutrient',()=>{
    const nutrientEvidence:Product['nutrientEvidence']=[['crude_protein',25],['crude_fat',12],['moisture',10]].map(([nutrientCode,value])=>({nutrientCode:String(nutrientCode),name:String(nutrientCode),value:Number(value),unit:'g/100g',basis:'as_fed',qualifier:'typical',sourceUrl:'https://manufacturer.example/qa',sourceVersion:'sha256:qa'}));
    expect(hasRepresentativeNutrients({...food,nutrientEvidence},['crude_protein','crude_fat','moisture'])).toBe(true);
    for(const changed of [{qualifier:'minimum'},{unit:'g/100mL'},{basis:'dry_matter'},{sourceVersion:'other'},{value:99}]){
      const p={...food,nutrientEvidence:[{...nutrientEvidence[0],...changed},...nutrientEvidence.slice(1)]} as Product;
      expect(hasRepresentativeNutrients(p,['crude_protein','crude_fat','moisture'])).toBe(false);
    }
    expect(hasRepresentativeNutrients({...food,nutrientEvidence:[...nutrientEvidence,nutrientEvidence[0]]},['crude_protein'])).toBe(false);
  });
});
