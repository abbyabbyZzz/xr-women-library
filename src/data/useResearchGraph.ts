import { useEffect, useMemo, useState } from 'react';
import type { Paper } from './catalogue';
import { API_URL } from './library';
import { graphEndpoint, matchResearchGraph, readResearchGraph } from './researchGraph';

async function requestGraph(refresh: boolean) {
  const response = await fetch(graphEndpoint(API_URL, window.location.href), {
    headers: { Accept: 'application/json' },
    cache: refresh ? 'reload' : 'default',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`The research network returned ${response.status}.`);
  return readResearchGraph(await response.json());
}

type GraphData = Awaited<ReturnType<typeof requestGraph>>;
let cachedRequest: { version: string | null; promise: Promise<GraphData> } | null = null;

function loadGraph(version: string | null, refresh: boolean) {
  if (!refresh && cachedRequest?.version === version) return cachedRequest.promise;

  const promise = requestGraph(refresh).catch(error => {
    if (cachedRequest?.promise === promise) cachedRequest = null;
    throw error;
  });
  cachedRequest = { version, promise };
  return promise;
}

export function useResearchGraph(papers: Paper[], version: string | null) {
  const [data, setData] = useState<GraphData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    loadGraph(version, attempt > 0).then(graph => {
      if (!active) return;
      setData(graph);
      setLoading(false);
    }).catch(() => {
      if (!active) return;
      setData(null);
      setError(true);
      setLoading(false);
    });
    return () => { active = false; };
  }, [version, attempt]);

  const graph = useMemo(() => data ? matchResearchGraph(data, papers) : null, [data, papers]);
  return { graph, loading, error, retry: () => setAttempt(value => value + 1) };
}
