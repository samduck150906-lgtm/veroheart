import { describe, expect, it } from 'vitest';
import { ingredientDisplayName } from './ingredientDisplay';

describe('manufacturer label display', () => {
  it.each([
    ['minerals. *Protein sources: 37 g per 100 mL.', '미네랄류'],
    ['vegetable protein extracts*. *Highly digestible ingredient sources: 45.5 g per 100 mL.', '식물성 단백질 추출물'],
    ['増粘安定剤（加工でん粉、増粘多糖類）ミネラル類（Na、P、Cl）', '증점 안정제'],
    ['まぐろ', '참치'],
    ['真鯛', '참돔'],
    ['ビタミンＥ，紅麹色素', '비타민 E, 홍국색소'],
    ['hydrolysed cartilage (source of chondroitin). ADDITIVES (per kg): Nutritional additives: Vitamin A: 27000 IU', '첨가제 표기 일부'],
  ])('keeps the original text and translates %s', (raw, translation) => {
    const result = ingredientDisplayName(raw);
    expect(result).toContain(translation);
    expect(result).toContain(raw);
  });
  it('distinguishes non-ingredient label text from ingredients', () => {
    expect(ingredientDisplayName('factory registration number and best before date: see information on packaging. To be stored in a cool')).toContain('원료 외 표기');
  });
});
