import { advance, bootApp, openCatalog } from '../support/boot';
import { catalog, historyEntry, movie, sectionData, series, userData } from '../support/fixtures';
import { installTensorflow } from '../support/media';

/**
 * Espera o modelo terminar de treinar e pontuar.
 * @returns Promessa resolvida ao fim da espera.
 */
const trainingFinished = async (): Promise<void> => {
  for (let step = 0; step < 40; step++) await advance(50);
};

beforeEach(() => installTensorflow());

describe('recomendações com TensorFlow.js', () => {
  it('sem histórico não recomenda nada', async () => {
    const app = await bootApp();
    openCatalog(app, catalog(), userData());
    expect(app.recommendations.recommendedItems('vod')).toEqual({ items: [], reason: '' });
  });

  it('sem a seção ou sem títulos reconhecidos no histórico não recomenda nada', async () => {
    const app = await bootApp();
    openCatalog(app, catalog({ vod: null }), userData({ hist: [historyEntry()] }));
    expect(app.recommendations.recommendedItems('vod').items).toEqual([]);
    app.state.state.catalog = null;
    expect(app.recommendations.recommendedItems('vod').items).toEqual([]);
    openCatalog(app, catalog(), userData({ hist: [historyEntry({ ref: 'vod:sumiu' }), historyEntry({ ref: 'outro:1' })] }));
    expect(app.recommendations.recommendedItems('vod').items).toEqual([]);
  });

  it('treina no aparelho e recomenda parecidos com o que foi visto, sem repetir o visto nem outras versões', async () => {
    const app = await bootApp();
    const onRefined = jest.fn();
    app.recommendations.onRecommendationsRefined(onRefined);
    const vod = sectionData(
      [
        movie(1, { name: 'Batman', cat: 'acao' }),
        movie(2, { name: 'Batman [4K]', cat: 'acao' }),
        movie(3, { name: 'Superman', cat: 'acao' }),
        ...Array.from({ length: 12 }, (_, index) => movie(10 + index, { name: 'Comédia ' + index, cat: 'comedia' })),
      ],
      { acao: 'Filmes | Ação', comedia: 'Filmes | Comédia' },
    );
    openCatalog(app, catalog({ vod, series: sectionData([]) }), userData({ hist: [historyEntry({ ref: 'vod:m1', pos: 950 })] }));
    expect(app.recommendations.recommendedItems('vod')).toEqual({ items: [], reason: '' });
    await trainingFinished();
    expect(onRefined).toHaveBeenCalled();
    const { items, reason } = app.recommendations.recommendedItems('vod');
    expect(items[0]?.name).toBe('Superman');
    expect(items.map(item => item.name)).not.toContain('Batman');
    expect(items.map(item => item.name)).not.toContain('Batman [4K]');
    expect(reason).toBe('Porque você assistiu “Batman”');
  });

  it('o motivo cita "e outros"; gêneros valem entre filmes e séries', async () => {
    const app = await bootApp();
    const vod = sectionData([movie(1, { cat: 'terror-vod' }), movie(2, { cat: 'terror-vod' })], { 'terror-vod': 'Filmes | Terror 4K' });
    const seriesData = sectionData([series(1, { cat: 'terror-series', eps: [] }), series(2, { cat: 'drama' })], {
      'terror-series': 'Séries Terror',
      drama: 'Drama',
    });
    openCatalog(
      app,
      catalog({ vod, series: seriesData }),
      userData({ hist: [historyEntry({ ref: 'vod:m1', pos: 900 }), historyEntry({ ref: 'vod:m2', pos: 100 })] }),
    );
    app.recommendations.recommendedItems('series');
    await trainingFinished();
    const { items, reason } = app.recommendations.recommendedItems('series');
    expect(items[0]?.k).toBe('s1');
    expect(reason).toBe('Com base no que você assistiu');
    app.recommendations.recommendedItems('vod');
    await trainingFinished();
    expect(app.recommendations.recommendedItems('vod').reason).toBe('');
  });

  it('episódio visto pesa pela série; progresso mínimo e recência entram no peso do exemplo', async () => {
    const app = await bootApp();
    const now = Date.now() / 1000;
    const seriesData = sectionData(
      [
        series(1, { name: 'Vista', cat: 'a' }),
        series(2, { name: 'Nova', cat: 'a', added: now - 1000 }),
        series(3, { name: 'Antiga', cat: 'b', rate: undefined }),
      ],
      { a: 'Drama', b: 'Comédia' },
    );
    const oldDate = Date.now() - 300 * 86400 * 1000;
    openCatalog(
      app,
      catalog({ vod: sectionData([]), series: seriesData }),
      userData({
        hist: [
          historyEntry({ ref: 'ep:1', series: 'series:s1', dur: 0, pos: 0, t: oldDate }),
          historyEntry({ ref: 'ep:2', series: 'series:s1', dur: 100, pos: 95, t: undefined }),
        ],
      }),
    );
    app.recommendations.recommendedItems('series');
    await trainingFinished();
    expect(app.recommendations.recommendedItems('series').items.map(item => item.k)).toContain('s2');
  });

  it('deixa de fora categorias ocultas, bloqueadas e adultas', async () => {
    const app = await bootApp();
    const vod = sectionData(
      [
        movie(1, { cat: 'a' }),
        movie(2, { cat: 'a' }),
        movie(3, { cat: 'oculta' }),
        movie(4, { cat: 'bloqueada' }),
        movie(5, { cat: 'xxx' }),
      ],
      { a: 'Ação', oculta: 'Ação Oculta', bloqueada: 'Ação Bloqueada', xxx: 'Ação Adultos' },
    );
    openCatalog(
      app,
      catalog({ vod, series: sectionData([]) }),
      userData({ hist: [historyEntry({ ref: 'vod:m1', pos: 950 })], hidden: ['vod:oculta'], locked: ['vod:bloqueada'] }),
    );
    app.recommendations.recommendedItems('vod');
    await trainingFinished();
    expect(app.recommendations.recommendedItems('vod').items.map(item => item.k)).toEqual(['m2']);
  });

  it('limita a 6 por categoria e 20 no total', async () => {
    const app = await bootApp();
    const moviesByCategory = ['a', 'b', 'c', 'd', 'e'].flatMap(category =>
      'abcdefgh'.split('').map(letter => movie(0, { k: category + letter, name: `Título ${category}${letter}`, cat: category })),
    );
    const vod = sectionData([movie(1, { name: 'Visto', cat: 'a' }), ...moviesByCategory], {
      a: 'Ação',
      b: 'Ação 2',
      c: 'Ação 3',
      d: 'Ação 4',
      e: 'Ação 5',
    });
    openCatalog(app, catalog({ vod, series: sectionData([]) }), userData({ hist: [historyEntry({ ref: 'vod:m1', pos: 950 })] }));
    app.recommendations.recommendedItems('vod');
    await trainingFinished();
    const { items } = app.recommendations.recommendedItems('vod');
    expect(items).toHaveLength(20);
    expect(items.filter(item => item.cat === 'a')).toHaveLength(6);
  });

  it('reaproveita o resultado até o histórico mudar, e mostra o anterior enquanto treina de novo', async () => {
    const app = await bootApp();
    const vod = sectionData([movie(1), movie(2), movie(3)], { acao: 'Ação' });
    openCatalog(app, catalog({ vod, series: sectionData([]) }), userData({ hist: [historyEntry({ ref: 'vod:m1', pos: 950 })] }));
    app.recommendations.recommendedItems('vod');
    await trainingFinished();
    const first = app.recommendations.recommendedItems('vod');
    expect(first.items.length).toBeGreaterThan(0);
    expect(app.recommendations.recommendedItems('vod')).toBe(first);
    app.state.state.userData.hist.unshift(historyEntry({ ref: 'vod:m2', t: Date.now() + 1000 }));
    expect(app.recommendations.recommendedItems('vod')).toBe(first);
    await trainingFinished();
    expect(app.recommendations.recommendedItems('vod')).not.toBe(first);
  });

  it('descarta o treino de um histórico que já mudou', async () => {
    const app = await bootApp();
    const vod = sectionData([movie(1), movie(2), movie(3)], { acao: 'Ação' });
    openCatalog(app, catalog({ vod, series: sectionData([]) }), userData({ hist: [historyEntry({ ref: 'vod:m1', pos: 950 })] }));
    app.recommendations.recommendedItems('vod');
    app.state.state.userData.hist.unshift(historyEntry({ ref: 'vod:m2', t: Date.now() + 1000 }));
    app.recommendations.recommendedItems('vod');
    await trainingFinished();
    expect(app.recommendations.recommendedItems('vod').items.map(item => item.k)).toEqual(['m3']);
  });

  it('sem o TensorFlow.js ou com o treino falhando, não recomenda e não quebra', async () => {
    const app = await bootApp();
    const vod = sectionData([movie(1), movie(2)], { acao: 'Ação' });
    Object.assign(window, { tf: { ...window.tf, setBackend: () => Promise.reject(new Error('sem backend')) } });
    openCatalog(app, catalog({ vod, series: sectionData([]) }), userData({ hist: [historyEntry({ ref: 'vod:m1', pos: 950 })] }));
    await trainingFinished();
    expect(app.recommendations.recommendedItems('vod').items).toEqual([]);
    Object.assign(window, { tf: undefined });
    app.state.state.userData.hist.unshift(historyEntry({ ref: 'vod:m2', t: Date.now() + 1000 }));
    jest.spyOn(document.head, 'appendChild').mockImplementation(<NodeType extends Node>(node: NodeType): NodeType => node);
    app.recommendations.recommendedItems('vod');
    await trainingFinished();
    expect(app.recommendations.recommendedItems('vod').items).toEqual([]);
  });

  it('normaliza nomes de títulos', async () => {
    const { recommendations } = await bootApp();
    expect(recommendations.topNameKey('Filme (2020) [4K] Dublado')).toBe('filme');
  });

  it('categorias visíveis sem catálogo', async () => {
    const app = await bootApp();
    app.state.state.catalog = null;
    expect(app.recommendations.visibleCategoryIds('vod').size).toBe(0);
  });
});
