import type { Paper } from './catalogue';

export const graphRelationLabels = {
  citation: 'Citation',
  semantic_similarity: 'Semantic similarity',
  metadata_similarity: 'Metadata similarity',
};

export type GraphRelation = keyof typeof graphRelationLabels;
type GraphNode = { id: string; zoteroKeys: string[] };
export type GraphEdge = { id: string; source: string; target: string; type: GraphRelation; score: number };
type GraphResponse = { nodes: GraphNode[]; edges: GraphEdge[] };

export type ResearchGraph = {
  papersByNode: Map<string, Paper>;
  nodesByPaper: Map<string, string>;
  edges: GraphEdge[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object');
}

function isGraphEdge(value: unknown): value is GraphEdge {
  return isRecord(value) && typeof value.id === 'string'
    && typeof value.source === 'string' && typeof value.target === 'string'
    && typeof value.type === 'string' && Object.hasOwn(graphRelationLabels, value.type)
    && typeof value.score === 'number' && Number.isFinite(value.score);
}

export function graphEndpoint(papersUrl: string, baseUrl: string) {
  const endpoint = new URL(papersUrl, baseUrl);
  const path = /\/papers\/?$/.test(endpoint.pathname)
    ? endpoint.pathname.replace(/\/papers\/?$/, '/graph')
    : '/api/graph';
  const graphUrl = new URL(endpoint.origin);
  graphUrl.pathname = path;
  return graphUrl;
}

export function readResearchGraph(payload: unknown): GraphResponse {
  const data = isRecord(payload) ? payload.data : null;
  if (!isRecord(data) || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
    throw new Error('The research network returned an unexpected response.');
  }
  const nodes: GraphNode[] = [];
  for (const node of data.nodes) {
    if (!isRecord(node) || typeof node.id !== 'string' || !Array.isArray(node.zoteroKeys)) continue;
    nodes.push({ id: node.id, zoteroKeys: node.zoteroKeys.filter((key): key is string => typeof key === 'string') });
  }
  return { nodes, edges: data.edges.filter(isGraphEdge) };
}

export function matchResearchGraph(graph: GraphResponse, papers: Paper[]): ResearchGraph {
  const byKey = new Map(papers.map(paper => [paper.zoteroKey || paper.id, paper]));
  const papersByNode = new Map<string, Paper>();
  const nodesByPaper = new Map<string, string>();

  for (const node of graph.nodes) {
    for (const key of new Set([node.id, ...node.zoteroKeys])) {
      const paper = byKey.get(key);
      if (!paper) continue;
      if (!papersByNode.has(node.id)) papersByNode.set(node.id, paper);
      nodesByPaper.set(paper.id, node.id);
    }
  }

  const edges = graph.edges.filter(edge =>
    edge.source !== edge.target && papersByNode.has(edge.source) && papersByNode.has(edge.target),
  );
  return { papersByNode, nodesByPaper, edges };
}

export function graphConnections(graph: ResearchGraph, paper: Paper) {
  const current = graph.nodesByPaper.get(paper.id);
  const neighbors = new Map<string, { paper: Paper; relations: Set<string>; type: GraphRelation }>();
  const typeOrder: GraphRelation[] = ['citation', 'semantic_similarity', 'metadata_similarity'];
  const edges = graph.edges.filter(edge => edge.source === current || edge.target === current)
    .sort((a, b) => typeOrder.indexOf(a.type) - typeOrder.indexOf(b.type) || b.score - a.score);
  for (const edge of edges) {
    const outgoing = edge.source === current;
    const neighbor = outgoing ? edge.target : edge.source;
    const other = graph.papersByNode.get(neighbor);
    if (!other) continue;
    const connection = neighbors.get(neighbor) ?? { paper: other, relations: new Set<string>(), type: edge.type };
    const label = edge.type === 'citation'
      ? outgoing ? 'Cited by this paper' : 'Cites this paper'
      : graphRelationLabels[edge.type];
    connection.relations.add(label);
    neighbors.set(neighbor, connection);
  }
  return [...neighbors.values()].map(({ paper, relations, type }) => ({ paper, labels: [...relations], type }));
}
