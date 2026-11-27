import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Maximize2, Minus, Plus } from 'lucide-react';
import type { GraphEdge } from '../data/researchGraph';
import { accumulatePanLag, cardHeight, cardWidth, createNetworkLayout, easeNetworkOffset, fitNetwork, limitNetworkOffset, panCardOffset, panDamping, stepNetwork, zoomNetwork, type Camera, type Point } from './networkPhysics';

export type NetworkCard = {
  id: string;
  title: string;
  abstract: string;
  byline: string;
  href?: string;
  description?: string;
};
export type CanvasEdge = Pick<GraphEdge, 'id' | 'source' | 'target' | 'type'>;
type Props = {
  cards: NetworkCard[];
  edges: CanvasEdge[];
  label: string;
  returnTo: string;
  focusId: string;
};

type Drag = { pointer: number; start: Point; node?: string; offset: Point; moved: boolean; pull?: Point };
type Preview = { id: string; trigger: 'hover' | 'focus' };
const still = { x: 0, y: 0 };
const snapshot = (bodies: ReadonlyMap<string, Point>) => new Map([...bodies].map(([id, { x, y }]) => [id, { x, y }]));

export default function NetworkCanvas({ cards, edges, label, returnTo, focusId }: Props) {
  const canvas = useRef<SVGSVGElement>(null);
  const instructionsId = useId();
  const arrowId = useId();
  const previewId = useId();
  const previewPanel = useRef<HTMLDivElement>(null);
  const previewCloseTimer = useRef(0);
  const layout = useMemo(() => {
    const scene = createNetworkLayout(cards.map(card => card.id), edges, focusId);
    for (let step = 0; step < 100; step++) stepNetwork(scene);
    return scene;
  }, [cards, edges, focusId]);
  const [positions, setPositions] = useState(() => snapshot(layout.bodies));
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
  const [grabbing, setGrabbing] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const previewCard = preview && cards.find(card => card.id === preview.id);
  const previewPosition = previewCard && positions.get(previewCard.id);
  const cameraRef = useRef(camera);
  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<Drag | undefined>(undefined);
  const ignoreClick = useRef(false);
  const userMoved = useRef(false);
  const frame = useRef(0);
  const panLag = useRef<Point>(still);
  const cardMotion = useRef(new Map<string, Point>());
  const reducedMotion = useRef(false);

  function showPreview(id: string, trigger: Preview['trigger']) {
    window.clearTimeout(previewCloseTimer.current);
    if (!pointers.current.size) setPreview({ id, trigger });
  }

  function closeHoverPreview(id: string) {
    window.clearTimeout(previewCloseTimer.current);
    // Give the pointer time to cross the small space between the card and preview.
    previewCloseTimer.current = window.setTimeout(() => {
      setPreview(current => current?.id === id && current.trigger === 'hover' ? null : current);
    }, 180);
  }

  useEffect(() => () => window.clearTimeout(previewCloseTimer.current), []);

  useLayoutEffect(() => {
    const panel = previewPanel.current;
    const svg = canvas.current;
    if (!panel || !svg || !previewPosition) return;
    const reposition = () => placePreview(panel, svg, previewPosition, camera);
    reposition();
    window.addEventListener('scroll', reposition, { passive: true });
    window.addEventListener('resize', reposition);
    return () => {
      window.removeEventListener('scroll', reposition);
      window.removeEventListener('resize', reposition);
    };
  }, [previewCard, previewPosition, camera]);

  useEffect(() => {
    if (!preview) return;
    const dismissOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setPreview(null);
    };
    window.addEventListener('keydown', dismissOnEscape);
    return () => window.removeEventListener('keydown', dismissOnEscape);
  }, [preview]);

  function changeCamera(next: Camera, interacted = true) {
    cameraRef.current = next;
    if (interacted) userMoved.current = true;
    setCamera(next);
  }

  function fit() {
    const svg = canvas.current;
    if (!svg) return;
    userMoved.current = false;
    changeCamera(fitNetwork(layout.bodies, svg.clientWidth, svg.clientHeight), false);
  }

  useLayoutEffect(() => {
    const svg = canvas.current;
    if (!svg) return;
    setPositions(snapshot(layout.bodies));
    let width = svg.clientWidth;
    let height = svg.clientHeight;
    fit();
    const observer = new ResizeObserver(() => {
      const nextWidth = svg.clientWidth;
      const nextHeight = svg.clientHeight;
      if (width === nextWidth && height === nextHeight) return;
      if (userMoved.current) {
        const view = cameraRef.current;
        changeCamera({ ...view, x: view.x + (nextWidth - width) / 2, y: view.y + (nextHeight - height) / 2 }, false);
      } else fit();
      width = nextWidth;
      height = nextHeight;
    });
    observer.observe(svg);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      panLag.current = still;
      cardMotion.current.clear();
    };
  }, [layout]);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      reducedMotion.current = preference.matches;
      if (preference.matches) {
        cancelAnimationFrame(frame.current);
        frame.current = 0;
        panLag.current = still;
        cardMotion.current.clear();
        setPositions(snapshot(layout.bodies));
      }
    };
    update();
    preference.addEventListener('change', update);
    const svg = canvas.current;
    const wheel = (event: WheelEvent) => {
      if (!svg || (!event.ctrlKey && !event.metaKey && document.activeElement !== svg)) return;
      event.preventDefault();
      const point = localPoint(svg, event);
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? svg.clientHeight : 1);
      changeCamera(zoomNetwork(cameraRef.current, point, point, Math.exp(-delta * .0025)));
    };
    svg?.addEventListener('wheel', wheel, { passive: false });
    return () => {
      preference.removeEventListener('change', update);
      svg?.removeEventListener('wheel', wheel);
    };
  }, [layout]);

  function drawCards() {
    const scale = cameraRef.current.scale;
    const held = drag.current?.moved ? drag.current.node : undefined;
    const offsets = cardMotion.current;
    const lag = panLag.current;
    setPositions(new Map([...layout.bodies].map(([id, body], index) => {
      const offset = offsets.get(id) ?? still;
      const pan = id === held ? still : panCardOffset(lag, index);
      return [id, {
        x: body.x + (offset.x + pan.x) / scale,
        y: body.y + (offset.y + pan.y) / scale,
      }];
    })));
  }

  function animate() {
    if (reducedMotion.current || frame.current) return;
    let previous = performance.now();
    function tick(now: number) {
      const elapsed = Math.max(0, now - previous);
      previous = now;
      const active = drag.current;
      const neighbors = active?.node && active.pull ? layout.neighbors.get(active.node) : undefined;
      const offsets = cardMotion.current;
      panLag.current = easeNetworkOffset(panLag.current, still, elapsed, panDamping);
      let moving = panLag.current !== still;
      for (const id of new Set([...offsets.keys(), ...(neighbors ?? [])])) {
        const target = neighbors?.has(id) ? active?.pull ?? still : still;
        const offset = easeNetworkOffset(offsets.get(id) ?? still, target, elapsed);
        if (offset === still) offsets.delete(id);
        else offsets.set(id, offset);
        moving ||= offset !== target;
      }
      drawCards();
      frame.current = moving ? requestAnimationFrame(tick) : 0;
    }
    frame.current = requestAnimationFrame(tick);
  }

  function start(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || pointers.current.size >= 2) return;
    const svg = event.currentTarget;
    const point = localPoint(svg, event);
    pointers.current.set(event.pointerId, point);
    if (pointers.current.size === 2) {
      for (const pointer of pointers.current.keys()) svg.setPointerCapture(pointer);
      drag.current = undefined;
      ignoreClick.current = true;
      setGrabbing(true);
      setPreview(null);
      animate();
      return;
    }
    ignoreClick.current = false;
    const id = (event.target as Element).closest('[data-network-card]')?.getAttribute('data-network-card') ?? undefined;
    const body = id ? positions.get(id) : undefined;
    const { x, y, scale } = cameraRef.current;
    drag.current = { pointer: event.pointerId, start: point, node: id, moved: false,
      offset: body ? { x: body.x - (point.x - x) / scale, y: body.y - (point.y - y) / scale } : { x: 0, y: 0 } };
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const svg = event.currentTarget;
    const old = pointers.current.get(event.pointerId);
    if (!old) return;
    const next = localPoint(svg, event);
    pointers.current.set(event.pointerId, next);
    const view = cameraRef.current;
    if (pointers.current.size === 2) {
      const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
      if (!other) return;
      const from = midpoint(other, old);
      const to = midpoint(other, next);
      const distance = Math.hypot(other.x - old.x, other.y - old.y);
      const ratio = distance > 2 ? Math.hypot(other.x - next.x, other.y - next.y) / distance : 1;
      changeCamera(zoomNetwork(view, from, to, ratio));
      return;
    }
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    const previous = active.moved ? old : active.start;
    if (!active.moved) {
      if (Math.hypot(next.x - active.start.x, next.y - active.start.y) < 5) return;
      active.moved = true;
      ignoreClick.current = true;
      setGrabbing(true);
      setPreview(null);
      svg.setPointerCapture(event.pointerId);
    }
    const body = active.node ? layout.bodies.get(active.node) : undefined;
    if (body) {
      body.x = (next.x - view.x) / view.scale + active.offset.x;
      body.y = (next.y - view.y) / view.scale + active.offset.y;
      active.pull = limitNetworkOffset({ x: (next.x - active.start.x) * .08, y: (next.y - active.start.y) * .08 }, 8);
      if (active.node) {
        const offsets = cardMotion.current;
        offsets.delete(active.node);
        if (!reducedMotion.current) {
          for (const neighbor of layout.neighbors.get(active.node) ?? []) {
            offsets.set(neighbor, easeNetworkOffset(offsets.get(neighbor) ?? still, active.pull, 12));
          }
        }
      }
      userMoved.current = true;
      drawCards();
      animate();
    } else {
      const dx = next.x - previous.x;
      const dy = next.y - previous.y;
      changeCamera({ ...view, x: view.x + dx, y: view.y + dy });
      if (!reducedMotion.current) {
        panLag.current = accumulatePanLag(panLag.current, dx, dy);
        drawCards();
        animate();
      }
    }
  }

  function end(event: PointerEvent<SVGSVGElement>) {
    if (!pointers.current.delete(event.pointerId)) return;
    const active = drag.current;
    drag.current = undefined;
    if (active?.node && active.pull && !reducedMotion.current) {
      const body = layout.bodies.get(active.node);
      const scale = cameraRef.current.scale;
      const recoil = limitNetworkOffset({ x: active.pull.x, y: active.pull.y }, 3);
      if (body) {
        body.x -= recoil.x / scale;
        body.y -= recoil.y / scale;
        const pan = panCardOffset(panLag.current, cards.findIndex(card => card.id === active.node));
        cardMotion.current.set(active.node, {
          x: recoil.x - pan.x,
          y: recoil.y - pan.y,
        });
      }
      animate();
    }
    const remaining = pointers.current.entries().next().value;
    if (remaining) {
      const [pointer, start] = remaining;
      drag.current = { pointer, start, moved: true, offset: { x: 0, y: 0 } };
    } else setGrabbing(false);
  }

  function zoom(factor: number) {
    const svg = canvas.current;
    if (!svg) return;
    const center = { x: svg.clientWidth / 2, y: svg.clientHeight / 2 };
    changeCamera(zoomNetwork(cameraRef.current, center, center, factor));
  }

  function keyDown(event: KeyboardEvent<SVGSVGElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target !== event.currentTarget) {
      const panel = previewPanel.current;
      if (!panel || preview?.trigger !== 'focus') return;
      const scroll = { ArrowDown: 36, ArrowUp: -36, PageDown: panel.clientHeight, PageUp: -panel.clientHeight };
      if (Object.hasOwn(scroll, event.key)) {
        panel.scrollTop += scroll[event.key as keyof typeof scroll];
        event.preventDefault();
      }
      return;
    }
    const shifts: Record<string, Point> = {
      ArrowLeft: { x: 48, y: 0 }, ArrowRight: { x: -48, y: 0 },
      ArrowUp: { x: 0, y: 48 }, ArrowDown: { x: 0, y: -48 },
    };
    const shift = shifts[event.key];
    if (shift) {
      const view = cameraRef.current;
      changeCamera({ ...view, x: view.x + shift.x, y: view.y + shift.y });
    } else if (event.key === '+' || event.key === '=') zoom(1.25);
    else if (event.key === '-') zoom(.8);
    else if (event.key === '0') fit();
    else return;
    event.preventDefault();
  }

  function showFocusedCard(id: string) {
    const svg = canvas.current;
    const position = layout.bodies.get(id);
    if (!svg || !position || pointers.current.size) return;
    const view = cameraRef.current;
    const x = view.x + position.x * view.scale;
    const y = view.y + position.y * view.scale;
    const halfWidth = cardWidth * view.scale / 2 + 6;
    const halfHeight = cardHeight * view.scale / 2 + 6;
    if (x < halfWidth || x > svg.clientWidth - halfWidth || y < halfHeight || y > svg.clientHeight - halfHeight) {
      changeCamera({ ...view, x: svg.clientWidth / 2 - position.x * view.scale, y: svg.clientHeight / 2 - position.y * view.scale });
    }
  }

  return <div className="network-canvas">
    <div className="network-canvas-toolbar">
      <p id={instructionsId}>Hover over a card to read its abstract. Drag the background to pan or a card to move it. Pinch or use the zoom controls.<span className="sr-only"> With the canvas focused, use arrow keys to pan, plus or minus to zoom, and zero to fit. Focus a card to read its preview, use Up or Down to scroll it, and Escape to dismiss it.</span></p>
      <div className="network-zoom" role="group" aria-label="Network zoom">
        <button type="button" onClick={() => zoom(.8)} aria-label="Zoom out" title="Zoom out"><Minus size={17} aria-hidden="true" /></button>
        <span aria-hidden="true">{Math.round(camera.scale * 100)}%</span>
        <button type="button" onClick={() => zoom(1.25)} aria-label="Zoom in" title="Zoom in"><Plus size={17} aria-hidden="true" /></button>
        <button type="button" onClick={fit} aria-label="Fit all cards" title="Fit all cards"><Maximize2 size={17} aria-hidden="true" /></button>
      </div>
    </div>
    <div className="network-canvas-stage">
    <svg ref={canvas} className={`network-canvas-viewport${grabbing ? ' is-grabbing' : ''}`} role="group" aria-label={label} aria-describedby={instructionsId} tabIndex={0}
      style={{ backgroundPosition: `${camera.x}px ${camera.y}px` }}
      onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      onLostPointerCapture={event => { if (event.target === event.currentTarget) end(event); }}
      onPointerLeave={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId) && event.pointerType === 'mouse') end(event);
      }}
      onKeyDown={keyDown} onDragStart={event => event.preventDefault()}
      onClickCapture={event => {
        if (event.detail && ignoreClick.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}>
      <defs><marker id={arrowId} className="network-citation-arrow" viewBox="0 0 8 8" markerWidth="7" markerHeight="7" refX="8" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" /></marker></defs>
      <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}>
        <g className="network-lines" aria-hidden="true">{edges.map(edge => {
          const source = positions.get(edge.source);
          const target = positions.get(edge.target);
          const line = source && target ? edgeCoordinates(source, target, edge.type === 'citation') : null;
          return line ? <line key={edge.id} className={`graph-edge ${edge.type}`} {...line}
            markerEnd={edge.type === 'citation' ? `url(#${arrowId})` : undefined} /> : null;
        })}</g>
        {cards.map(card => {
          const position = positions.get(card.id);
          if (!position) return null;
          const transform = `translate(${position.x} ${position.y})`;
          const content = <>
            <rect className="network-card-surface" x={-cardWidth / 2} y={-cardHeight / 2} width={cardWidth} height={cardHeight} rx="6" />
            <foreignObject x={-cardWidth / 2} y={-cardHeight / 2} width={cardWidth} height={cardHeight} aria-hidden="true">
              <div className="network-card-text">
                <span className="network-card-byline"><span>{card.byline}</span>{card.href ? <ArrowUpRight size={12} aria-hidden="true" /> : null}</span>
                <strong>{card.title}</strong>
              </div>
            </foreignObject>
          </>;
          const name = card.description ? `${card.title}. ${card.description}` : card.title;
          const previewEvents = {
            'data-network-card': card.id,
            'aria-label': name,
            'aria-describedby': previewCard?.id === card.id ? previewId : undefined,
            onPointerEnter: (event: PointerEvent<Element>) => { if (event.pointerType === 'mouse') showPreview(card.id, 'hover'); },
            onPointerLeave: () => closeHoverPreview(card.id),
            onFocus: (event: FocusEvent<Element>) => {
              if (!event.currentTarget.matches(':focus-visible')) return;
              showFocusedCard(card.id);
              showPreview(card.id, 'focus');
            },
            onBlur: () => setPreview(current => current?.trigger === 'focus' ? null : current),
          };
          return card.href
            ? <Link key={card.id} className="network-card" to={card.href} state={{ returnTo }} {...previewEvents}>
              <g transform={transform}>{content}</g>
            </Link>
            : <g key={card.id} className="network-card is-current" transform={transform} role="img" tabIndex={0} {...previewEvents}>{content}</g>;
        })}
      </g>
    </svg>
    {previewCard ? <div key={previewCard.id} ref={previewPanel} id={previewId} role="tooltip" className="network-card-preview"
      onPointerEnter={() => window.clearTimeout(previewCloseTimer.current)}
      onPointerLeave={() => closeHoverPreview(previewCard.id)}>
      <strong>{previewCard.title}</strong>
      <p>{previewCard.abstract?.trim() || 'No abstract is available in Zotero yet.'}</p>
    </div> : null}
    </div>
  </div>;
}

function placePreview(panel: HTMLDivElement, svg: SVGSVGElement, position: Point, camera: Camera) {
  const margin = 10;
  const gap = 8;
  const viewport = svg.getBoundingClientRect();
  const left = camera.x + (position.x - cardWidth / 2) * camera.scale;
  const right = left + cardWidth * camera.scale;
  const top = camera.y + (position.y - cardHeight / 2) * camera.scale;
  const bottom = top + cardHeight * camera.scale;
  const topLimit = Math.max(margin, margin - viewport.top);
  const bottomLimit = Math.min(svg.clientHeight, window.innerHeight - viewport.top) - margin;
  const rightLimit = svg.clientWidth - margin;
  const width = panel.offsetWidth;
  const side = right + gap + width <= rightLimit ? right + gap : left - gap - width;
  if (side >= margin) {
    panel.style.maxHeight = `${Math.max(0, Math.min(268, bottomLimit - topLimit))}px`;
    panel.style.left = `${side}px`;
    panel.style.top = `${Math.max(topLimit, Math.min(top, bottomLimit - panel.offsetHeight))}px`;
  } else {
    const above = top - gap - topLimit;
    const below = bottomLimit - bottom - gap;
    const placeAbove = above > below;
    panel.style.maxHeight = `${Math.max(0, Math.min(268, Math.max(above, below)))}px`;
    panel.style.left = `${Math.max(margin, Math.min((left + right - width) / 2, rightLimit - width))}px`;
    panel.style.top = `${placeAbove ? top - gap - panel.offsetHeight : bottom + gap}px`;
  }
}

function localPoint(svg: SVGSVGElement, point: { clientX: number; clientY: number }): Point {
  const rect = svg.getBoundingClientRect();
  return { x: point.clientX - rect.left, y: point.clientY - rect.top };
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function edgeCoordinates(source: Point, target: Point, citation: boolean) {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const inset = Math.min((cardWidth / 2 + 3) / Math.abs(dx), (cardHeight / 2 + 3) / Math.abs(dy));
  if (inset >= .5) return null;
  const offset = citation ? 4 : 0;
  const distance = Math.hypot(dx, dy);
  const x = -dy / distance * offset;
  const y = dx / distance * offset;
  return { x1: source.x + dx * inset + x, y1: source.y + dy * inset + y,
    x2: target.x - dx * inset + x, y2: target.y - dy * inset + y };
}
