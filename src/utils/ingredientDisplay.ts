import standardFeed from '../data/standard_feed_data.json';
import standardFeed2022 from '../data/standard_feed_2022.json';

// English label presentation only. Never changes source evidence, ingredient
// identity, risk classifications or the registered quantity.
const labelTranslations: Record<string, string> = {
  'e1 (iron)': '철(E1)', 'e2 (iodine)': '요오드(E2)', 'e4 (copper)': '구리(E4)', 'e5 (manganese)': '망간(E5)', 'e6 (zinc)': '아연(E6)', 'vitamin d3': '비타민 D3', 'nfe': '가용무질소물(NFE)',
  'ビタミンe': '비타민 E', 'ミネラル類（na、p、cl）': '미네랄류(나트륨·인·염소)',
  'bha': '부틸히드록시아니솔(BHA)', 'shmp': '헥사메타인산나트륨(SHMP)', 'stay-c': '스테이-C(상표명)',
  'beta-carotene': '베타카로틴', 'brewers rice': '쇄미', 'brown rice': '현미',
  'dehydrated poultry protein': '건조 가금류 단백질', 'meat and animal derivatives': '육류 및 동물성 유래 원료',
  'meat and animal derivatives (chicken)': '육류 및 동물성 유래 원료(닭)', 'meat and animal derivatives (pork)': '육류 및 동물성 유래 원료(돼지)',
  'milk and milk derivatives': '우유 및 유제품 유래 원료', 'milk retentate': '우유 농축 여과물', 'purified water': '정제수',
  'calcium chloride': '염화칼슘', 'calcium gluconate': '글루콘산칼슘', 'calcium lactate': '젖산칼슘', 'calcium sulfate': '황산칼슘', 'calcium sulphate': '황산칼슘', 'calcium carbonate': '탄산칼슘', 'calcium iodate': '요오드산칼슘',
  'caramel color': '카라멜 색소', 'carrots': '당근', 'chicken': '닭고기', 'chicken broth': '닭고기 육수', 'chicken fat': '닭 지방', 'chicken liver flavor': '닭 간 향미제', 'chicken meal': '닭고기분',
  'choline chloride': '염화콜린', 'corn starch': '옥수수 전분', 'cracked pearled barley': '분쇄 도정 보리', 'cysteine': '시스테인', 'dextrose': '포도당', 'dicalcium phosphate': '제이인산칼슘', 'dicalciumphosphate': '제이인산칼슘',
  'dried beet pulp': '건조 비트 펄프', 'dried citrus pulp': '건조 감귤류 펄프', 'egg product': '계란 가공품', 'egg whites': '난백', 'fish oil': '어유', 'flaxseed': '아마씨', 'fructooligosaccharides (fos)': '프락토올리고당(FOS)', 'fructo-oligo-saccharides': '프락토올리고당',
  'green peas': '완두콩', 'ground pecan shells': '분쇄 피칸 껍질', 'guar gum': '구아검', 'hydrolyzed chicken flavor': '가수분해 닭고기 향미제', 'iodized salt': '요오드 첨가 소금',
  'l-arginine': 'L-아르기닌', 'l-carnitine': 'L-카르니틴', 'l-lysine': 'L-라이신', 'lactic acid': '젖산', 'magnesium oxide': '산화마그네슘', 'mixed tocopherols for freshness': '혼합 토코페롤(신선도 유지)',
  'modified rice starch': '변성 쌀 전분', 'monosodium phosphate': '제일인산나트륨', 'natural flavor': '천연 향미제', 'natural flavors': '천연 향미제', 'pork kidney': '돼지 신장', 'pork liver': '돼지 간', 'pork liver flavor': '돼지 간 향미제', 'pork plasma': '돼지 혈장',
  'potassium alginate': '알긴산칼륨', 'potassium chloride': '염화칼륨', 'potassium citrate': '구연산칼륨', 'potatoes': '감자', 'powdered cellulose': '분말 셀룰로스', 'pressed cranberries': '압착 크랜베리', 'psyllium seed husk': '차전자피',
  'rice': '쌀', 'rice starch': '쌀 전분', 'salt': '소금', 'sodium tripolyphosphate': '삼중인산나트륨', 'soybean oil': '대두유', 'spinach': '시금치', 'sugar': '설탕', 'taurine': '타우린', 'turkey giblets': '칠면조 내장', 'water': '물',
  'wheat flour': '밀가루', 'wheat gluten': '밀 글루텐', 'whole grain sorghum': '통수수', 'yellow peas': '노란 완두콩', 'algae oil (source of epa+dha)': '조류 오일(EPA·DHA 공급원)', 'animal fats': '동물성 지방', 'beet pulp': '비트 펄프', 'borage oil': '보리지 오일',
  'carrageenan': '카라기난', 'cereals': '곡류', 'corn flour': '옥수수 가루', 'derivatives of vegetable origin': '식물성 유래 원료', 'fish and fish derivatives': '어류 및 어류 유래 원료', 'fish oil (source of dha)': '어유(DHA 공급원)', 'fungi oil': '균류 유래 오일',
  'hydrolysed animal proteins': '가수분해 동물성 단백질', 'hydrolysed crustaceans (source of glucosamine)': '가수분해 갑각류(글루코사민 공급원)', 'hydrolysed yeast (source of manno-oligo-saccharides)': '가수분해 효모(만난올리고당 공급원)',
  'locust bean gum': '로커스트콩검', 'maize': '옥수수', 'maize gluten': '옥수수 글루텐', 'marigold extract (source of lutein)': '메리골드 추출물(루테인 공급원)', 'marigold meal': '메리골드 분말', 'milk fat': '유지방',
  'mineral mix': '미네랄 혼합물', 'minerals': '미네랄류', 'oils and fats': '유지류', 'psyllium husks and seeds': '차전자피 및 차전자', 'refined coprah oil': '정제 코프라유', 'refined palm oil (from sustainable sources)': '정제 팜유(지속가능한 공급원)',
  'refined soya oil': '정제 대두유', 'soya oil': '대두유', 'spray dried pork stock': '분무건조 돼지고기 육수', 'sunflower oil': '해바라기유', 'various sugars': '당류', 'vegetable fibres': '식물성 섬유', 'vegetable protein extracts': '식물성 단백질 추출물', 'vegetable protein isolate': '분리 식물성 단백질',
  'vitamin c': '비타민 C', 'vitamin mix': '비타민 혼합물', 'wheat': '밀', 'whey protein': '유청 단백질', 'yeasts': '효모', 'yeasts and parts thereof': '효모 및 효모 유래 원료', 'yeasts extracts (source of betaglucans)': '효모 추출물(베타글루칸 공급원)', 'zeolite': '제올라이트',
};

// Exact, unambiguous bilingual entries from the existing public feed tables.
const names = new Map<string, Set<string>>();
for (const row of [...standardFeed, ...standardFeed2022.items]) {
  const key = row.name_en?.trim().toLowerCase();
  if (!key || !row.name_ko) continue;
  const values = names.get(key) ?? new Set<string>();
  values.add(row.name_ko);
  names.set(key, values);
}

export function ingredientDisplayName(raw: string, korean?: string, english?: string): string {
  if (!raw) return korean || english || '원료명 미확인';
  if (/[가-힣]/.test(raw)) return raw;
  if (korean && /[가-힣]/.test(korean)) return `${korean} (${raw})`;
  const key = raw.trim().toLowerCase().replace(/\u00ad/g, '').replace(/^composition:\s*/, '').replace(/[.*]+$/, '').replace(/\s*\(\d+(?:\.\d+)?%\)$/, '');
  const quantifiedKey = key.replace(/:\s*\d+(?:\.\d+)?\s*(?:mg|iu)$/, '').replace(/\s*\d+(?:\.\d+)?%$/, '');
  const label = labelTranslations[key] || labelTranslations[quantifiedKey];
  if (label) return `${label} (${raw})`;
  if (/^minerals \(/.test(key)) return `미네랄 혼합물 (${raw})`;
  if (/^vitamins \(/.test(key)) return `비타민 혼합물 (${raw})`;
  const translations = names.get(key);
  if (translations?.size === 1) return `${[...translations][0]} (${raw})`;
  return raw;
}
