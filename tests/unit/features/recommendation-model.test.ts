import { buildFeatureVector, type TitleSignals } from '../../../src/features/home/recommendation-features';
import { scoreCandidates } from '../../../src/features/home/recommendation-model';
import { installTensorflow } from '../support/media';

const vectorOf = (genre: string): number[] => {
  const signals: TitleSignals = { genres: [genre], words: [], category: genre, rating: 5, ageInDays: Infinity };
  return buildFeatureVector(signals);
};

describe('modelo do TensorFlow.js', () => {
  beforeEach(() => installTensorflow());

  it('dá nota maior ao que se parece com o assistido', async () => {
    const examples = [
      { features: vectorOf('terror'), label: 1 as const, weight: 1 },
      { features: vectorOf('comedia'), label: 0 as const, weight: 1 },
      { features: vectorOf('drama'), label: 0 as const, weight: 1 },
    ];
    const candidateList = [vectorOf('comedia'), vectorOf('terror')];
    const [comedy, horror] = await scoreCandidates(examples, candidateList.length, index => candidateList[index] ?? []);
    expect(horror ?? 0).toBeGreaterThan(comedy ?? 1);
  });

  it('pontua em lotes quando há muitos candidatos', async () => {
    const examples = [{ features: vectorOf('terror'), label: 1 as const, weight: 1 }];
    const scores = await scoreCandidates(examples, 2500, () => vectorOf('terror'));
    expect(scores).toHaveLength(2500);
  });

  it('devolve vazio sem TensorFlow.js, sem exemplos ou sem candidatos', async () => {
    const example = { features: vectorOf('terror'), label: 1 as const, weight: 1 };
    expect(await scoreCandidates([], 1, () => vectorOf('a'))).toEqual([]);
    expect(await scoreCandidates([example], 0, () => vectorOf('a'))).toEqual([]);
    Object.assign(window, { tf: undefined });
    expect(await scoreCandidates([example], 1, () => vectorOf('a'))).toEqual([]);
  });
});
