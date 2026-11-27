import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from '../src/data/papers.json';
import { categoryOptions, findPapers, relatedPapers, tagOptions, type Paper } from '../src/data/catalogue';
import { graphConnections, graphEndpoint, matchResearchGraph, readResearchGraph } from '../src/data/researchGraph';
import { accumulatePanLag, cardHeight, cardWidth, createNetworkLayout, easeNetworkOffset, fitNetwork, limitNetworkOffset, panCardOffset, panDamping, zoomNetwork } from '../src/components/networkPhysics';
import { locationForPaper, verifiedFrameUrl } from '../src/data/locations';
import { GlyphTrail, markStage, TRAIL_CONFIG } from '../src/components/glyphTrail';

const papers = fixture as Paper[];

test('the legacy catalogue fixture retains the six supplied publication records', () => {
  assert.deepEqual(papers.map(p => p.id), ['1', '2', '3', '4', '5', '6']);
  assert.deepEqual(papers.map(p => p.sourceUrl), [
    'https://doi.org/10.1007/s10055-026-01388-1',
    'https://doi.org/10.1016/j.cexr.2026.100149',
    'https://doi.org/10.1145/3610027',
    'https://doi.org/10.1371/journal.pone.0269430',
    'https://doi.org/10.3389/frvir.2024.1305758',
    'https://doi.org/10.1109/VRW62533.2024.00065',
  ]);
});

test('search finds papers regardless of case or accents', () => {
  assert.deepEqual(findPapers(papers, 'HARASSMENT').map(p => p.id), ['1', '3']);
  assert.deepEqual(findPapers(papers, 'Zhang').map(p => p.id), ['5']);
  assert.deepEqual(findPapers(papers, 'Caki').map(p => p.id), ['2']);
  assert.equal(findPapers(papers, 'nonexistent research topic').length, 0);
  assert.deepEqual(findPapers(papers, '', [], 'oldest').map(p => p.year), [2022, 2023, 2024, 2024, 2026, 2026]);
});

test('categories come from Zotero collections with an item-type fallback', () => {
  const livePapers = [
    { ...papers[0], categories: ['Museum experience'], mainCategory: 'Museum experience' },
    { ...papers[1], categories: ['Museum experience', 'Education'], mainCategory: 'Museum experience' },
  ];
  assert.deepEqual(categoryOptions(livePapers), [
    { name: 'Museum experience', count: 2 },
    { name: 'Education', count: 1 },
  ]);
  assert.deepEqual(findPapers(livePapers, '', ['Education']).map(paper => paper.id), ['2']);
});

test('Zotero tag filters match whole tags and combine with search and collections', () => {
  const livePapers = [
    { ...papers[0], categories: ['Museum experience'], keywords: ['Café & XR', 'Café & XR ', 'Accessibility'] },
    { ...papers[1], categories: ['Museum experience'], keywords: ['Café & XR', 'Accessibility training'] },
    { ...papers[2], categories: ['Education'], keywords: ['Accessibility'] },
    { ...papers[3], keywords: [], standardizedKeywords: ['Café & XR', 'Accessibility'] },
  ];

  assert.deepEqual(tagOptions(livePapers), [
    { name: 'Accessibility', count: 2 },
    { name: 'Café & XR', count: 2 },
    { name: 'Accessibility training', count: 1 },
  ]);
  assert.deepEqual(findPapers(livePapers, '', [], 'oldest', ['ACCESSIBILITY']).map(paper => paper.id), ['3', '1']);
  assert.deepEqual(findPapers(livePapers, '', [], 'newest', ['cafe & xr', 'accessibility']).map(paper => paper.id), ['1']);
  assert.deepEqual(findPapers(livePapers, 'harassment', ['Museum experience'], 'newest', ['Accessibility']).map(paper => paper.id), ['1']);
  assert.equal(findPapers(livePapers, 'nonexistent', ['Museum experience'], 'newest', ['Accessibility']).length, 0);
});

test('related research is explainable, symmetric, catalogue-only, and excludes the current paper', () => {
  for (const paper of papers) {
    const connections = relatedPapers(papers, paper);
    for (const connection of connections) {
      assert.notEqual(connection.paper.id, paper.id);
      assert.ok(papers.some(p => p.id === connection.paper.id));
      assert.ok(connection.sharedKeywords.length || connection.sharedTopics.length || connection.sharedCategories.length);
      assert.ok(relatedPapers(papers, connection.paper).some(c => c.paper.id === paper.id));
    }
  }
});

test('the graph uses the configured catalogue host and its companion route', () => {
  const base = 'https://example.com/xr-women-library/papers/ABC';
  assert.equal(graphEndpoint('https://catalogue.example.com/api/papers', base).href, 'https://catalogue.example.com/api/graph');
  assert.equal(graphEndpoint('/proxy/api/papers/?limit=10', base).href, 'https://example.com/proxy/api/graph');
  assert.throws(() => readResearchGraph({ data: [] }), /unexpected response/);
  assert.deepEqual(readResearchGraph({ data: { nodes: [], edges: [] } }), { nodes: [], edges: [] });
});

test('live graph links remain internal, resolve duplicate Zotero keys, and preserve citation direction', () => {
  const catalogue = [
    { ...papers[0], zoteroKey: 'A' },
    { ...papers[1], zoteroKey: 'A2' },
    { ...papers[2], zoteroKey: 'B' },
    { ...papers[3], zoteroKey: 'C' },
    { ...papers[4], zoteroKey: 'D' },
  ];
  const nodes = [
    { id: 'A', zoteroKeys: ['A', 'A2'] },
    { id: 'B', zoteroKeys: ['B'] },
    { id: 'C', zoteroKeys: ['C'] },
    { id: 'D', zoteroKeys: ['D'] },
    { id: 'EXTERNAL', zoteroKeys: ['EXTERNAL'] },
  ];
  const edges = [
    { id: 'ab-citation', source: 'A', target: 'B', type: 'citation', score: 1 },
    { id: 'ab-semantic', source: 'A', target: 'B', type: 'semantic_similarity', score: .77 },
    { id: 'ca-metadata', source: 'C', target: 'A', type: 'metadata_similarity', score: .4 },
    { id: 'ae', source: 'A', target: 'EXTERNAL', type: 'citation', score: 1 },
    { id: 'aa', source: 'A', target: 'A', type: 'citation', score: 1 },
    { id: 'bd', source: 'B', target: 'D', type: 'unexpected', score: .4 },
  ];
  const graph = matchResearchGraph(readResearchGraph({ data: { nodes, edges } }), catalogue);

  assert.equal(graph.papersByNode.size, 4);
  assert.equal(graph.papersByNode.get('A')?.id, '1');
  assert.deepEqual(graph.edges.map(edge => edge.id), ['ab-citation', 'ab-semantic', 'ca-metadata']);
  assert.deepEqual(graphConnections(graph, catalogue[1]).map(({ paper, labels }) => [paper.id, labels]), [
    ['3', ['Cited by this paper', 'Semantic similarity']],
    ['4', ['Metadata similarity']],
  ]);
  assert.deepEqual(graphConnections(graph, catalogue[2])[0].labels, ['Cites this paper', 'Semantic similarity']);
  assert.deepEqual(graphConnections(graph, catalogue[4]), []);
});

test('virtual destinations require a verified HTTPS FrameVR URL', () => {
  assert.equal(verifiedFrameUrl('https://framevr.io/example', true), 'https://framevr.io/example');
  for (const url of ['https://doi.org/10.1145/3610027', 'javascript:alert(1)', 'http://framevr.io/test', 'https://framevr.io.evil.example/test']) {
    assert.equal(verifiedFrameUrl(url, true), undefined);
  }
  for (const paper of papers) {
    const location = locationForPaper(paper.id);
    assert.equal(location.worldUrl, undefined);
    assert.equal(location.directSpotUrl, undefined);
  }
});

test('card and canvas motion stay bounded and settle without overshooting', () => {
  const relationships = [
    { source: 'a', target: 'b' }, { source: 'b', target: 'a' },
    { source: 'c', target: 'a' }, { source: 'c', target: 'd' },
    { source: 'e', target: 'f' }, { source: 'f', target: 'c' },
  ];
  const layout = createNetworkLayout(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], relationships);
  assert.equal(layout.springs.length, 5);
  assert.deepEqual([...layout.neighbors.get('a')!], ['b', 'c']);
  assert.equal(layout.neighbors.get('g')?.size, 0);

  const rest = { x: 0, y: 0 };
  for (const limit of [3, 8]) {
    const offset = limitNetworkOffset({ x: 300, y: -400 }, limit);
    assert.ok(Math.abs(Math.hypot(offset.x, offset.y) - limit) < 1e-8);
    const halfway = easeNetworkOffset(offset, rest, 65);
    assert.ok(halfway.x > 0 && halfway.x < offset.x);
    assert.ok(halfway.y < 0 && halfway.y > offset.y);
    assert.equal(easeNetworkOffset(offset, rest, 340), rest);
  }
});

test('network fit keeps full cards in narrow and wide viewports and zoom preserves its anchor', () => {
  const { bodies } = createNetworkLayout(['a', 'b', 'c', 'd', 'e', 'f'], []);
  for (const [width, height] of [[1200, 620], [350, 400], [280, 300]]) {
    const camera = fitNetwork(bodies, width, height);
    for (const { x, y } of bodies.values()) {
      assert.ok(camera.x + (x - cardWidth / 2) * camera.scale >= 17);
      assert.ok(camera.x + (x + cardWidth / 2) * camera.scale <= width - 17);
      assert.ok(camera.y + (y - cardHeight / 2) * camera.scale >= 17);
      assert.ok(camera.y + (y + cardHeight / 2) * camera.scale <= height - 17);
    }
    const anchor = { x: 80, y: 85 };
    const destination = { x: 100, y: 75 };
    const zoomed = zoomNetwork(camera, anchor, destination, 1.25);
    assert.ok(Math.abs((anchor.x - camera.x) / camera.scale - (destination.x - zoomed.x) / zoomed.scale) < 1e-8);
    assert.ok(Math.abs((anchor.y - camera.y) / camera.scale - (destination.y - zoomed.y) / zoomed.scale) < 1e-8);
  }
});

test('panning gives each card a slight independent offset that returns to rest', () => {
  const rest = { x: 0, y: 0 };
  let lag = rest;
  for (let step = 0; step < 18; step++) {
    lag = accumulatePanLag(easeNetworkOffset(lag, rest, 16, panDamping), 2, 0);
  }
  const offsets = [0, 1, 2, 3, 4, 5].map(index => panCardOffset(lag, index));
  assert.ok(offsets.every(({ x, y }) => x < -6 && Math.hypot(x, y) < 12));
  assert.equal(new Set(offsets.map(({ x, y }) => `${x},${y}`)).size, offsets.length);
  assert.ok(offsets.some(({ y }) => y < 0) && offsets.some(({ y }) => y > 0));
  const fastPan = accumulatePanLag(lag, 100, 0);
  assert.equal(fastPan.x, 18);
  assert.equal(easeNetworkOffset(fastPan, rest, 660, panDamping), rest);
});

test('the cursor trail drops sparse grid marks that decay through glyphs and expire', () => {
  let seed = 0.37;
  const trail = new GlyphTrail(() => (seed = (seed * 9301 + 49297) % 233280 / 233280));
  trail.move(100, 100, 0);
  assert.equal(trail.marks.length, 0);
  trail.move(100 + TRAIL_CONFIG.spacing * 4, 100, 10);
  assert.ok(trail.marks.length >= 4 && trail.marks.length <= 8, `got ${trail.marks.length} marks`);
  for (const mark of trail.marks) {
    assert.equal(mark.x % TRAIL_CONFIG.cell, 0);
    assert.equal(mark.y % TRAIL_CONFIG.cell, 0);
    assert.ok(Math.abs(mark.y - 100) <= TRAIL_CONFIG.cell * (TRAIL_CONFIG.jitterCells + 2));
  }
  const mark = trail.marks[0];
  const glyphs = [0, 0.3, 0.5, 0.7, 0.9].map(life => markStage(mark, mark.born + life * TRAIL_CONFIG.lifetime)?.glyph);
  assert.deepEqual(glyphs, ['square', 'small-square', 'diamond', 'cross', 'dot']);
  assert.equal(markStage(mark, mark.born + TRAIL_CONFIG.lifetime), null);
  assert.equal(trail.prune(10 + TRAIL_CONFIG.lifetime), false);
  trail.release();
  trail.move(900, 900, 2000);
  trail.move(100, 100, 2010);
  assert.equal(trail.marks.length, 0, 'a large jump should not draw marks across the page');
});
