import {
  buildFeatureVector,
  FEATURE_DIMENSION,
  hashFeature,
  MAX_NEGATIVES,
  sampleNegatives,
  seededRandom,
  seedFromText,
  type TitleSignals,
} from '../../../src/features/home/recommendation-features';

const signals = (extra: Partial<TitleSignals> = {}): TitleSignals => ({
  genres: ['terror'],
  words: ['batman'],
  category: 'a',
  rating: 7.9,
  ageInDays: 10,
  ...extra,
});

describe('características do modelo de recomendação', () => {
  it('o hash cai sempre dentro do vetor e é estável', () => {
    expect(hashFeature('g:terror')).toBe(hashFeature('g:terror'));
    for (const text of ['', 'a', 'g:terror', 'ação']) {
      expect(hashFeature(text)).toBeGreaterThanOrEqual(0);
      expect(hashFeature(text)).toBeLessThan(FEATURE_DIMENSION);
    }
  });

  it('o vetor soma 1 e marca "novo" só para títulos recentes', () => {
    const recent = buildFeatureVector(signals());
    expect(recent).toHaveLength(FEATURE_DIMENSION);
    expect(recent.reduce((total, value) => total + value, 0)).toBeCloseTo(1);
    const old = buildFeatureVector(signals({ ageInDays: Infinity }));
    expect(recent).not.toEqual(old);
    expect(buildFeatureVector(signals({ ageInDays: -5 }))).toEqual(old);
  });

  it('limita a avaliação entre 0 e 10', () => {
    expect(buildFeatureVector(signals({ rating: 99 }))).toEqual(buildFeatureVector(signals({ rating: 10 })));
    expect(buildFeatureVector(signals({ rating: -3 }))).toEqual(buildFeatureVector(signals({ rating: 0 })));
  });

  it('o gerador pseudoaleatório repete a sequência e fica em [0, 1)', () => {
    const first = seededRandom(seedFromText('abc')),
      second = seededRandom(seedFromText('abc'));
    const sequence = [first(), first(), first()];
    expect(sequence).toEqual([second(), second(), second()]);
    sequence.forEach(value => {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    });
    expect(seedFromText('abc')).not.toBe(seedFromText('abd'));
  });

  it('sorteia sem repetir e respeita os limites', () => {
    const pool = Array.from({ length: 2000 }, (_, index) => index);
    const sampled = sampleNegatives(pool, 5, seededRandom(1));
    expect(new Set(sampled).size).toBe(5);
    expect(sampleNegatives(pool, 5000, seededRandom(1))).toHaveLength(MAX_NEGATIVES);
    expect(sampleNegatives([1, 2], 10, seededRandom(1))).toHaveLength(2);
    expect(pool).toHaveLength(2000);
  });
});
