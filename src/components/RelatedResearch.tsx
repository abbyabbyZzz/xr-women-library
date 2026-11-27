import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, List, Network } from 'lucide-react';
import { relatedPapers, shortAuthors, type Paper } from '../data/catalogue';
import { graphConnections } from '../data/researchGraph';
import { useResearchGraph } from '../data/useResearchGraph';
import NetworkCanvas, { type CanvasEdge } from './NetworkCanvas';

type Props = { paper: Paper; papers: Paper[]; libraryVersion: string | null; returnTo: string };

export default function RelatedResearch({ paper, papers, libraryVersion, returnTo }: Props) {
  const [view, setView] = useState<'network' | 'list'>('network');
  const listToggle = useRef<HTMLButtonElement>(null);
  const { graph, loading, error, retry } = useResearchGraph(papers, libraryVersion);
  const focusId = graph?.nodesByPaper.get(paper.id) ?? paper.id;
  const inGraph = graph?.nodesByPaper.has(paper.id);
  const connections = useMemo(() => loading ? [] : graph && inGraph
    ? graphConnections(graph, paper)
    : relatedPapers(papers, paper).map(({ paper: other, sharedKeywords, sharedTopics, sharedCategories }) => ({
      paper: other,
      type: 'metadata_similarity' as const,
      labels: sharedKeywords.length ? sharedKeywords : sharedCategories.length ? sharedCategories : sharedTopics.map(topic => topic.label),
    })), [graph, inGraph, loading, paper, papers]);
  const { cards, edges } = useMemo(() => {
    const neighbors = connections.slice(0, 5).map(({ paper: other, type, labels }) => ({
      id: graph?.nodesByPaper.get(other.id) ?? other.id,
      title: other.title,
      abstract: other.abstract,
      byline: `${shortAuthors(other)}${other.year ? ` · ${other.year}` : ''}`,
      href: `/papers/${other.id}`,
      description: labels.join('. '),
      type,
    }));
    const neighborIds = new Set(neighbors.map(neighbor => neighbor.id));
    const edges: CanvasEdge[] = graph && inGraph
      ? graph.edges.filter(({ source, target }) => (source === focusId && neighborIds.has(target)) || (target === focusId && neighborIds.has(source)))
      : neighbors.map(({ id, type }) => ({ id, source: focusId, target: id, type }));
    return {
      cards: [{ id: focusId, title: paper.title, abstract: paper.abstract, byline: 'Selected paper' }, ...neighbors],
      edges,
    };
  }, [connections, focusId, graph, inGraph, paper.title, paper.abstract]);
  return <section className="related-section" aria-labelledby="related-heading">
    <div className="section-title-row"><div><h2 id="related-heading">Related research</h2></div>
      {connections.length ? <div className="view-switch" role="group" aria-label="Related research view">
        <button aria-pressed={view === 'network'} onClick={() => setView('network')}><Network size={16} aria-hidden="true" /><span>Network</span></button>
        <button ref={listToggle} aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={16} aria-hidden="true" /><span>List</span></button>
      </div> : null}
    </div>
    <p className="section-intro">
      {inGraph ? 'Explore citations and similarities to other papers in the library.'
        : loading ? 'Checking the library research network.'
        : error ? 'The research network is unavailable. Showing related papers based on shared catalogue metadata.'
        : 'This paper has no network record yet. Related papers are based on shared catalogue metadata.'}
    </p>
    {error ? <button className="text-button" onClick={retry}>Retry network</button> : null}
    {loading ? <p className="quiet-panel" role="status">Loading research connections…</p> :
      connections.length === 0 ? <p className="quiet-panel">No connections to other papers are available yet.</p> : <>
      {view === 'network' ? <div className="network-panel">
        <NetworkCanvas cards={cards} edges={edges} focusId={focusId} returnTo={returnTo} label={`Research network for ${paper.title}`} />
        <div className="network-caption"><span className="legend-dot" /> Current paper <button className="text-button" onClick={() => { listToggle.current?.focus(); setView('list'); }}>{connections.length > 5 ? `Read all ${connections.length} connections` : 'Read connections as a list'} <ArrowRight size={15} aria-hidden="true" /></button></div>
      </div> : <ol className="related-list">
        {connections.map(({ paper: other, labels }) =>
          <li key={other.id}><Link to={`/papers/${other.id}`} state={{ returnTo }}><div className="related-meta">{shortAuthors(other)} · {other.year || 'No date'}<ArrowUpRight size={17} aria-hidden="true" /></div><h3>{other.title}</h3><p>{!inGraph ? <span>Shared metadata: </span> : null}{labels.join(' · ')}</p></Link></li>,
        )}
      </ol>}
    </>}
  </section>;
}
