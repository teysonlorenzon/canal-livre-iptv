/**
 * Parte pura do modelo de recomendação: transforma títulos em vetores de tamanho fixo (hashing
 * trick), sorteia exemplos negativos. Nada aqui depende do TensorFlow.js.
 */

/** Tamanho do vetor de características de um título. */
export const FEATURE_DIMENSION = 256;
/** Quantos títulos não assistidos entram no treino para cada título assistido. */
export const NEGATIVES_PER_POSITIVE = 3;
/** Máximo de exemplos negativos no treino, para a TV não travar com catálogos enormes. */
export const MAX_NEGATIVES = 600;
/** Idade (em dias) até a qual um título conta como novo. */
const NEW_TITLE_DAYS = 60;

/** Dados de um título que o modelo enxerga. */
export interface TitleSignals {
  /** Palavras de gênero da categoria. */
  genres: string[];
  /** Palavras marcantes do título. */
  words: string[];
  /** Id da categoria. */
  category: string;
  /** Avaliação de 0 a 10. */
  rating: number;
  /** Idade em dias desde que entrou na lista (`Infinity` se desconhecida). */
  ageInDays: number;
}

/** Exemplo de treino: características, se foi assistido e o peso do exemplo. */
export interface TrainingExample {
  features: number[];
  label: 0 | 1;
  weight: number;
}

/**
 * Posição do vetor em que um texto cai (hash FNV-1a).
 * @param text Característica (ex.: `g:terror`).
 * @returns Índice de 0 a `FEATURE_DIMENSION - 1`.
 */
export function hashFeature(text: string): number {
  let hashValue = 2166136261;
  for (let index = 0; index < text.length; index++) hashValue = Math.imul(hashValue ^ text.charCodeAt(index), 16777619) >>> 0;
  return hashValue % FEATURE_DIMENSION;
}

/**
 * Vetor de características de um título: cada gênero, palavra, a categoria, a faixa de avaliação e
 * o "é novo" acendem uma posição; o vetor é dividido pela quantidade de características.
 * @param signals Dados do título.
 * @returns Vetor com `FEATURE_DIMENSION` posições.
 */
export function buildFeatureVector(signals: TitleSignals): number[] {
  const tokens = [
    ...signals.genres.map(word => 'g:' + word),
    ...signals.words.map(word => 't:' + word),
    'c:' + signals.category,
    'r:' + Math.min(10, Math.max(0, Math.floor(signals.rating))),
  ];
  if (signals.ageInDays >= 0 && signals.ageInDays < NEW_TITLE_DAYS) tokens.push('n:novo');
  const vector = new Array<number>(FEATURE_DIMENSION).fill(0);
  tokens.forEach(token => {
    const position = hashFeature(token);
    vector[position] = (vector[position] ?? 0) + 1 / tokens.length;
  });
  return vector;
}

/**
 * Gerador de números pseudoaleatórios (mulberry32): a mesma semente dá sempre a mesma sequência,
 * então o treino de um mesmo histórico dá sempre o mesmo resultado.
 * @param seed Semente.
 * @returns Função que devolve números em [0, 1).
 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Semente a partir de um texto (a assinatura do histórico).
 * @param text Texto.
 * @returns Número inteiro sem sinal.
 */
export function seedFromText(text: string): number {
  let seed = 5381;
  for (let index = 0; index < text.length; index++) seed = Math.imul(seed, 33) ^ text.charCodeAt(index);
  return seed >>> 0;
}

/**
 * Sorteia títulos para servirem de exemplo "não assistido", sem repetir.
 * @param pool Títulos que podem ser sorteados.
 * @param count Quantos sortear (no máximo `MAX_NEGATIVES` e o tamanho do conjunto).
 * @param random Gerador de números em [0, 1).
 * @returns Títulos sorteados.
 */
export function sampleNegatives<Type>(pool: Type[], count: number, random: () => number): Type[] {
  const remaining = pool.slice(),
    sampled: Type[] = [];
  const target = Math.min(count, MAX_NEGATIVES, remaining.length);
  while (sampled.length < target) {
    const position = Math.floor(random() * remaining.length);
    sampled.push(...remaining.splice(position, 1));
  }
  return sampled;
}
