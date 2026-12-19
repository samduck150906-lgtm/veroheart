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
  'あごだし': '날치 육수', 'アメリカンロブスター': '아메리칸 랍스터', 'いか': '오징어', 'いかエキス': '오징어 추출물', 'いわし': '정어리', 'うなぎ': '장어', 'うなぎエキス': '장어 추출물', 'えびエキス': '새우 추출물',
  'かつお': '가다랑어', 'かつお節': '가다랑어포', 'かつお節エキス': '가다랑어포 추출물', 'かに': '게', 'カニエキス': '게 추출물', 'カラメル色素': '카라멜 색소', 'カロテノイド色素': '카로티노이드 색소',
  'サーモン': '연어', 'タラバガニ': '왕게(킹크랩)', 'タンパク加水分解物': '단백질 가수분해물', 'チキンエキス': '닭고기 추출물', 'ビーフエキス': '소고기 추출물', 'ビーフエキスパウダー': '소고기 추출물 분말',
  'ビタミンｅ': '비타민 E', 'ビタミンｅ，紅麹色素': '비타민 E, 홍국색소', 'ぶり': '방어', 'ほたてエキス': '가리비 추출물', 'ほたて貝柱': '가리비 관자', 'まぐろ': '참치', 'まぐろエキス': '참치 추출물', 'まぐろ節': '참치포',
  'ミネラル類': '미네랄류', 'ラム': '어린 양고기', '和牛': '와규 소고기', '増粘剤（加工でん粉、増粘多糖類）': '증점제(가공 전분·증점 다당류)', '増粘剤（加工でん粉）': '증점제(가공 전분)', '増粘多糖類': '증점 다당류',
  '増粘安定剤（加工でん粉、増粘多糖類）': '증점 안정제(가공 전분·증점 다당류)', '増粘安定剤（加工でん粉、増粘安定剤）': '증점 안정제(가공 전분·증점 안정제)', '宗田鰹': '소다 가쓰오(일본 어류 표기)', '植物性油脂': '식물성 유지류', '焼あご': '구운 날치', '甘えび': '단새우', '真鯛': '참돔',
  '糖類（オリゴ糖等）': '당류(올리고당 등)', '紅麹色素': '홍국색소', '緑茶エキス': '녹차 추출물', '調味料（アミノ酸）': '조미료(아미노산)', '調味料（アミノ酸等）': '조미료(아미노산 등)', '馬肉': '말고기', '魚介エキス': '어패류 추출물', '鮭エキス': '연어 추출물', '鯛エキス': '도미 추출물',
  '鰹本枯節パウダー': '가다랑어 가공 건조포 분말', '鶏肉（ささみ）': '닭고기(안심)', '鶏肉（とりささみ）': '닭고기(안심)',
};

// Some manufacturer labels contain multiple ingredients or footnotes in a
// single imported item. Display their meaning without splitting the evidence
// into new ingredients or attributing a label amount to an individual item.
const compoundLabelTranslations: Record<string, string> = {
  'minerals. *protein sources: 37 g per 100 ml.': '미네랄류 · 라벨 각주(단백질 공급원 100mL당 37g)',
  'vegetable protein extracts*. *highly digestible ingredient sources: 45.5 g per 100 ml.': '식물성 단백질 추출물 · 라벨 각주(소화율이 높은 원료 공급원 100mL당 45.5g)',
  '増粘安定剤(加工でん粉、増粘多糖類）、ミネラル類（na、p、cl）、調味料（アミノ酸）、ビタミンe、紅麹色素、緑茶エキス': '증점 안정제(가공 전분·증점 다당류), 미네랄류(나트륨·인·염소), 조미료(아미노산), 비타민 E, 홍국색소, 녹차 추출물',
  '増粘安定剤（加工でん粉、増粘多糖類）ミネラル類（na、p、cl）': '증점 안정제(가공 전분·증점 다당류), 미네랄류(나트륨·인·염소)',
  'hydrolysed cartilage (source of chondroitin). additives (per kg): nutritional additives: vitamin a: 27000 iu': '가수분해 연골(콘드로이틴 공급원) · 첨가제 표기 일부(kg당 비타민 A 27,000 IU)',
  'e8 (selenium): 0.21 mg - technological additives: clinoptilolite of sedimentary origin: 10 g - sensory additives: tea extract (source of polyphenols): 150 mg - preservatives - antiox-': '셀레늄(E8) 0.21mg · 기술적·관능적 첨가제 및 보존료 표기(클리노프틸로라이트 10g, 차 추출물 150mg, 항산화제 표기 일부)',
  'e8 (selenium): 0.21 mg - technological additives: clinoptilolite of sedimentary origin: 10 g - sensory additives: tea extract (source of polyphenols): 150 mg - preservatives - antiox- idants. analytical constituents: protein: 30.0% - fat content: 13.0% - crude ash: 6.5% - crude fibres: 3.5% - epa/dha: 4 g/kg. feeding instructions: see table. batch number': '첨가제·등록성분·급여방법 혼합 표기(셀레늄, 클리노프틸로라이트, 차 추출물, 보존료·항산화제 등) · 원문 확인 필요',
  'idants.': '항산화제 표기 일부(원문 분할)',
  'factory registration number and best before date: see information on packaging. to be stored in a cool': '원료 외 표기(공장 등록번호·유통기한·보관 방법)',
  'dry place. for rsa: guaranteed analysis g/kg: crude protein (min) 280 - moisture (max) 110 - crude fat (min) 110 - crude fibre (max) 45 - crude ash (max) 72. product registration number: v17824 - act 36/1947. for namibia: n-ff xxxx. *l.i.p.: protein selected for its very high digestibility.': '원료 외 표기(보관 방법, 남아프리카공화국 등록성분·등록번호, 나미비아 등록번호, 소화율 관련 각주)',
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
  const compoundLabel = compoundLabelTranslations[raw.trim().toLowerCase().replace(/\s+/g, ' ')];
  if (compoundLabel) return `${compoundLabel} (${raw})`;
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
