import { useEffect, useRef, useState } from 'react';
import { GlyphTrail, markStage, type TrailGlyph } from './glyphTrail';

const ENABLE_QUERY = '(hover: hover) and (pointer: fine)';
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

function useCursorTrailEnabled() {
  const read = () => window.matchMedia(ENABLE_QUERY).matches && !window.matchMedia(REDUCED_QUERY).matches;
  const [enabled, setEnabled] = useState(read);
  useEffect(() => {
    const queries = [window.matchMedia(ENABLE_QUERY), window.matchMedia(REDUCED_QUERY)];
    const update = () => setEnabled(read());
    queries.forEach(query => query.addEventListener('change', update));
    return () => queries.forEach(query => query.removeEventListener('change', update));
  }, []);
  return enabled;
}

function drawGlyph(ctx: CanvasRenderingContext2D, glyph: TrailGlyph, x: number, y: number, size: number) {
  const half = size / 2;
  if (glyph === 'square' || glyph === 'small-square') {
    ctx.fillRect(x - half, y - half, size, size);
  } else if (glyph === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(x, y - half);
    ctx.lineTo(x + half, y);
    ctx.lineTo(x, y + half);
    ctx.lineTo(x - half, y);
    ctx.closePath();
    ctx.fill();
  } else if (glyph === 'cross') {
    ctx.beginPath();
    ctx.moveTo(x - half, y - half);
    ctx.lineTo(x + half, y + half);
    ctx.moveTo(x + half, y - half);
    ctx.lineTo(x - half, y + half);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(x, y, half, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Decorative glyph trail that follows a mouse or pen. It never takes pointer
 * events, skips touch-only devices and reduced motion, and only animates while
 * marks are visible.
 */
export default function CursorTrail() {
  const enabled = useCursorTrailEnabled();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!enabled || !canvas || !ctx) return;

    const color = getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim() || '#604c78';
    const trail = new GlyphTrail();
    let frame = 0;
    let dpr = 1;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
      canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
    };

    const render = (now: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      for (const mark of trail.marks) {
        const stage = markStage(mark, now);
        if (!stage) continue;
        ctx.globalAlpha = stage.alpha;
        drawGlyph(ctx, stage.glyph, mark.x, mark.y, stage.size);
      }
      ctx.globalAlpha = 1;
    };

    const tick = (now: number) => {
      if (!trail.prune(now)) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        frame = 0;
        return;
      }
      render(now);
      frame = requestAnimationFrame(tick);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      trail.move(event.clientX, event.clientY, performance.now());
      if (!frame && !document.hidden && trail.marks.length) frame = requestAnimationFrame(tick);
    };
    const onPointerOut = (event: PointerEvent) => {
      if (!event.relatedTarget) trail.release();
    };
    const onVisibility = () => {
      if (!document.hidden) return;
      cancelAnimationFrame(frame);
      frame = 0;
      trail.release();
      trail.marks = [];
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };

    resize();
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerout', onPointerOut);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerout', onPointerOut);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled]);

  return enabled ? <canvas ref={canvasRef} className="cursor-trail-canvas" aria-hidden="true" /> : null;
}
