import { state } from '../../core/state';
import type { Item, OnDemandSection, SectionData } from '../../core/types';
import { ADULT_PATTERN } from '../../core/utils';
import { whenLibraryReady } from '../player/vendor-loader';
import {
  buildFeatureVector,
  NEGATIVES_PER_POSITIVE,
  sampleNegatives,
  seededRandom,
  seedFromText,
  type TitleSignals,
  type TrainingExample,
} from './recommendation-features';
import { scoreCandidates } from './recommendation-model';

/**
 * Recomendações do perfil ativo, calculadas por um modelo do TensorFlow.js treinado no aparelho
 * com o histórico de filmes e séries da lista ativa (nada sai do aparelho). Cada título assistido é
 * um exemplo positivo, com peso pelo quanto foi visto e há quanto tempo; títulos sorteados do
 * catálogo são os negativos. O modelo dá uma nota a cada título da seção e os melhores aparecem.
 * Nada é salvo à parte: o treino recomeça quando o histórico muda, e limpar o histórico zera tudo.
 * O treino é assíncrono: `recommendedItems` devolve o último resultado pronto e, quando o modelo
 * termina, avisa quem se registrou em `onRecommendationsRefined`.
 */

/** Máximo de títulos recomendados por seção. */
const RECOMMENDATION_SIZE = 20;
/** Máximo de recomendações da mesma categoria, para variar. */
const RECOMMENDATION_MAX_PER_CATEGORY = 6;
/** Em quantos dias o peso de um título assistido cai pela metade. */
const RECOMMENDATION_HALF_LIFE_DAYS = 30;
/** Palavras de nomes de categoria que não indicam gênero. */
const GENERIC_CATEGORY_WORDS: Set<string> = new Set([
  'filme',
  'filmes',
  'serie',
  'series',
  'lancamento',
  'lancamentos',
  'dublado',
  'dublados',
  'legendado',
  'legendados',
  'dual',
  'audio',
  'fhd',
  'uhd',
  'netflix',
  'amazon',
  'prime',
  'video',
  'disney',
  'hbo',
  'max',
  'globoplay',
  'apple',
  'paramount',
  'star',
  'crunchyroll',
  'top',
  'todos',
  'todas',
  'outros',
  'outras',
  'geral',
  'colecao',
  'colecoes',
  'vod',
  'cinema',
  'alta',
  'mais',
  'vistos',
  'semana',
  'novos',
  'novas',
  'destaque',
  'destaques',
  'populares',
]);
/** Palavras comuns de títulos que não indicam franquia. */
const COMMON_TITLE_WORDS: Set<string> = new Set([
  'the',
  'and',
  'para',
  'como',
  'com',
  'dos',
  'das',
  'uma',
  'umas',
  'uns',
  'temporada',
  'parte',
  'filme',
  'serie',
  'series',
  'season',
  'movie',
  'from',
  'that',
  'this',
  'with',
  'your',
  'sobre',
  'depois',
  'antes',
  'entre',
  'todos',
  'tudo',
  'nosso',
  'nossa',
  'dublado',
  'legendado',
  'versao',
  'estendida',
  'edition',
  'part',
  'chapter',
  'capitulo',
]);

/**
 * Palavras de um texto, em minúsculas e sem acentos, ignorando marcações entre colchetes e parênteses.
 * @param text Texto.
 * @returns Palavras.
 */
const plainWords = (text: string): string[] =>
  String(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
/**
 * Palavras de gênero do nome de uma categoria (ex.: "Filmes | Terror 4K" → ["terror"]).
 * @param categoryName Nome da categoria.
 * @returns Palavras de gênero.
 */
const genreWords = (categoryName: string): string[] =>
  plainWords(categoryName).filter(word => word.length >= 3 && !/^\d+$/.test(word) && !GENERIC_CATEGORY_WORDS.has(word));
/**
 * Palavras marcantes de um título, que ligam sequências e franquias (ex.: "velozes", "furiosos").
 * @param name Nome do título.
 * @returns Palavras sem repetição.
 */
const titleWords = (name: string): string[] => [
  ...new Set(plainWords(name).filter(word => word.length >= 4 && !/^\d+$/.test(word) && !COMMON_TITLE_WORDS.has(word))),
];

/** Índices de uma seção. */
interface SectionIndex {
  /** Item por chave. */
  byKey: Map<string, Item>;
  /** Nome de cada categoria. */
  categoryNames: Map<string, string>;
}

/** Títulos recomendados e o motivo. */
export interface Recommendations {
  items: Item[];
  reason: string;
}

/** Títulos assistidos do perfil, com o peso de cada um. */
interface WatchedTitle {
  sectionName: OnDemandSection;
  item: Item;
  weight: number;
}

/** Índices já montados por seção. */
const recommendationIndexes = new WeakMap<SectionData, SectionIndex>();

/**
 * Índices de uma seção, montados uma vez por seção.
 * @param sectionData Seção.
 * @returns Índices.
 */
export function recommendationIndex(sectionData: SectionData): SectionIndex {
  let index = recommendationIndexes.get(sectionData);
  if (!index) {
    index = {
      byKey: new Map(sectionData.items.map(item => [String(item.k), item])),
      categoryNames: new Map(sectionData.cats.map(category => [category.id, category.name])),
    };
    recommendationIndexes.set(sectionData, index);
  }
  return index;
}

/**
 * Títulos assistidos do histórico (filmes e séries da lista ativa), com o peso de cada um:
 * quanto foi visto (90% ou mais conta inteiro, mínimo 25%) vezes a recência (meia-vida de 30 dias).
 * @returns Títulos assistidos.
 */
function watchedTitles(): WatchedTitle[] {
  const now = Date.now();
  const catalog = state.catalog;
  if (!catalog) return [];
  return state.userData.hist
    .filter(entry => !entry.hidden && entry.ref)
    .map(entry => {
      const sectionName: OnDemandSection | null = entry.series ? 'series' : entry.ref.indexOf('vod:') === 0 ? 'vod' : null;
      const sectionData = sectionName && catalog[sectionName];
      if (!sectionName || !sectionData) return null;
      const item = recommendationIndex(sectionData).byKey.get(
        entry.series ? entry.series.slice('series:'.length) : entry.ref.slice('vod:'.length),
      );
      if (!item) return null;
      const progress = entry.dur ? entry.pos / entry.dur : 0;
      const ageInDays = Math.max(0, now - (entry.t || now)) / 86400000;
      return {
        sectionName,
        item,
        weight: (progress >= 0.9 ? 1 : Math.max(0.25, progress)) * Math.pow(0.5, ageInDays / RECOMMENDATION_HALF_LIFE_DAYS),
      };
    })
    .filter(watchedTitle => watchedTitle !== null);
}

/** Recomendações já calculadas por seção, com a assinatura do histórico em que foram feitas. */
const recommendationCache = new WeakMap<SectionData, { signature: string; result: Recommendations }>();
/** Quem é avisado quando o modelo termina de treinar. */
let refinedListener: (() => void) | null = null;

/**
 * Registra quem redesenha as prateleiras quando o modelo termina de treinar.
 * @param listener Função chamada ao terminar.
 */
export function onRecommendationsRefined(listener: () => void): void {
  refinedListener = listener;
}

/**
 * Sinais de um título que o modelo usa.
 * @param item Título.
 * @param categoryName Nome da categoria do título.
 * @returns Sinais.
 */
function titleSignals(item: Item, categoryName: string): TitleSignals {
  return {
    genres: genreWords(categoryName),
    words: titleWords(item.name),
    category: item.cat,
    rating: item.rate || 0,
    ageInDays: item.added ? (Date.now() / 1000 - item.added) / 86400 : Infinity,
  };
}

/**
 * Escolhe os títulos finais: sem repetir versões do mesmo título e com um máximo por categoria.
 * @param scored Candidatos com nota, do melhor para o pior.
 * @param watchedNames Nomes simplificados do que já foi assistido.
 * @returns Até `RECOMMENDATION_SIZE` títulos.
 */
function pickDiverseItems(scored: { item: Item; score: number }[], watchedNames: Set<string>): Item[] {
  const items: Item[] = [],
    usedNames = new Set(watchedNames),
    countByCategory = new Map<string, number>();
  for (const { item } of scored) {
    const nameKey = topNameKey(item.name);
    if (usedNames.has(nameKey) || (countByCategory.get(item.cat) || 0) >= RECOMMENDATION_MAX_PER_CATEGORY) continue;
    usedNames.add(nameKey);
    countByCategory.set(item.cat, (countByCategory.get(item.cat) || 0) + 1);
    items.push(item);
    if (items.length === RECOMMENDATION_SIZE) break;
  }
  return items;
}

/**
 * Treina o modelo com o histórico e dá uma nota a cada título elegível da seção.
 * @param sectionName Seção.
 * @param sectionData Dados da seção.
 * @param signature Assinatura do histórico no momento do pedido.
 * @param watched Títulos assistidos e seus pesos.
 */
function trainRecommendations(sectionName: OnDemandSection, sectionData: SectionData, signature: string, watched: WatchedTitle[]): void {
  const catalog = state.catalog;
  whenLibraryReady('tensorflow', () => {
    void (async () => {
      if (!catalog) return;
      const categoryNameOf = (section: OnDemandSection, item: Item): string => {
        const data = catalog[section];
        return data ? recommendationIndex(data).categoryNames.get(item.cat) || '' : '';
      };
      const watchedKeys = new Set(
        watched.filter(watchedTitle => watchedTitle.sectionName === sectionName).map(watchedTitle => String(watchedTitle.item.k)),
      );
      const allowedCategories = visibleCategoryIds(sectionName);
      const candidates = sectionData.items.filter(item => !watchedKeys.has(String(item.k)) && allowedCategories.has(item.cat));
      const positives: TrainingExample[] = watched.map(watchedTitle => ({
        features: buildFeatureVector(titleSignals(watchedTitle.item, categoryNameOf(watchedTitle.sectionName, watchedTitle.item))),
        label: 1,
        weight: watchedTitle.weight,
      }));
      const negatives: TrainingExample[] = sampleNegatives(
        candidates,
        positives.length * NEGATIVES_PER_POSITIVE,
        seededRandom(seedFromText(signature)),
      ).map(item => ({ features: buildFeatureVector(titleSignals(item, categoryNameOf(sectionName, item))), label: 0, weight: 1 }));
      let probabilities: number[] = [];
      try {
        probabilities = await scoreCandidates([...positives, ...negatives], candidates.length, index => {
          const candidate = candidates[index];
          return buildFeatureVector(
            titleSignals(candidate ?? { k: '', name: '', cat: '' }, candidate ? categoryNameOf(sectionName, candidate) : ''),
          );
        });
      } catch {
        return;
      }
      const current = recommendationCache.get(sectionData);
      if (!probabilities.length || !current || current.signature !== signature) return;
      const scored = candidates
        .map((item, index) => ({ item, score: probabilities[index] ?? 0 }))
        .sort((first, second) => second.score - first.score);
      const watchedNames = new Set(watched.map(watchedTitle => topNameKey(watchedTitle.item.name)));
      const watchedHere = watched
        .filter(watchedTitle => watchedTitle.sectionName === sectionName)
        .sort((first, second) => second.weight - first.weight);
      const reason = watchedHere[0]
        ? 'Porque você assistiu “' + watchedHere[0].item.name + '”' + (watchedHere.length > 1 ? ' e outros' : '')
        : 'Com base no que você assistiu';
      recommendationCache.set(sectionData, { signature, result: { items: pickDiverseItems(scored, watchedNames), reason } });
      refinedListener?.();
    })();
  });
}

/**
 * Recomendações de filmes ou séries para o perfil ativo. Deixa de fora o que já foi assistido
 * (e outras versões do mesmo título), categorias ocultas, bloqueadas ou adultas. Devolve o último
 * resultado pronto (vazio enquanto o primeiro treino não termina) e começa a treinar de novo
 * quando o histórico, as categorias ocultas ou as bloqueadas mudam.
 * @param sectionName Seção.
 * @returns Até 20 títulos e o texto do motivo (vazio se não houver).
 */
export function recommendedItems(sectionName: OnDemandSection): Recommendations {
  const empty: Recommendations = { items: [], reason: '' };
  const catalog = state.catalog,
    sectionData = catalog && catalog[sectionName],
    latestEntry = state.userData.hist[0];
  if (!catalog || !sectionData || !latestEntry) return empty;
  const signature = [
    state.userData.hist.length,
    latestEntry.t,
    latestEntry.ref,
    !!catalog.vod,
    !!catalog.series,
    state.userData.hidden.join('|'),
    state.userData.locked.join('|'),
  ].join('#');
  const cached = recommendationCache.get(sectionData);
  if (cached && cached.signature === signature) return cached.result;
  const watched = watchedTitles();
  if (!watched.length) return empty;
  recommendationCache.set(sectionData, { signature, result: cached?.result ?? empty });
  trainRecommendations(sectionName, sectionData, signature, watched);
  return cached?.result ?? empty;
}

/**
 * Nome simplificado para não repetir versões do mesmo título (ex.: "Filme [4K]" e "Filme").
 * @param name Nome do título.
 * @returns Nome sem marcações de qualidade, idioma e ano.
 */
export const topNameKey = (name: string): string =>
  String(name)
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(4k|uhd|fhd|hd|sd|h265|hevc|dublado|legendado|dub|leg|dual)\b/g, ' ')
    .replace(/[^a-z0-9à-ú]+/g, ' ')
    .trim();
/**
 * Categorias da seção que podem aparecer em destaques da tela inicial (Top 10, recomendações):
 * sem as ocultas, as bloqueadas pelo PIN e as adultas.
 * @param sectionName Seção.
 * @returns Ids das categorias.
 */
export const visibleCategoryIds = (sectionName: OnDemandSection): Set<string> =>
  new Set(
    (state.catalog?.[sectionName]?.cats ?? [])
      .filter(
        category =>
          !state.userData.hidden.includes(sectionName + ':' + category.id) &&
          !state.userData.locked.includes(sectionName + ':' + category.id) &&
          !ADULT_PATTERN.test(category.name),
      )
      .map(category => category.id),
  );
