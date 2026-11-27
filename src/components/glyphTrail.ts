/**
 * Sparse glyph trail for the pointer. As the pointer travels, small marks are
 * dropped on a fixed grid behind it. Each mark decays through a sequence of
 * shrinking glyphs (square → small square → diamond → cross → dot) and is then
 * removed. DOM-free so it can be tested without a browser.
 */
export type TrailGlyph = 'square' | 'small-square' | 'diamond' | 'cross' | 'dot';

export const TRAIL_CONFIG = {
  /** Mark positions snap to this CSS-pixel grid. */
  cell: 7,
  /** Pointer travel (CSS px) between dropped marks. */
  spacing: 26,
  /** Total life of one mark in milliseconds. */
  lifetime: 820,
  /** Largest perpendicular offset from the path, in grid cells. */
  jitterCells: 2,
  /** Chance that a drop also fills a neighbouring cell. */
  pairChance: 0.3,
  maxMarks: 140,
};

/** Each stage starts at the given fraction of the mark's life. */
export const TRAIL_STAGES: ReadonlyArray<{ from: number; glyph: TrailGlyph; size: number; alpha: number }> = [
  { from: 0, glyph: 'square', size: 5, alpha: 1 },
  { from: 0.24, glyph: 'small-square', size: 3.5, alpha: 0.78 },
  { from: 0.46, glyph: 'diamond', size: 4, alpha: 0.66 },
  { from: 0.66, glyph: 'cross', size: 5, alpha: 0.5 },
  { from: 0.84, glyph: 'dot', size: 1.6, alpha: 0.42 },
];

export interface TrailMark {
  x: number;
  y: number;
  born: number;
}

export class GlyphTrail {
  marks: TrailMark[] = [];
  private last: { x: number; y: number } | null = null;
  private travelled = 0;

  constructor(private random: () => number = Math.random) {}

  /** Records pointer movement and drops marks along the way. */
  move(x: number, y: number, now: number) {
    const last = this.last;
    this.last = { x, y };
    if (!last) return;
    const dx = x - last.x;
    const dy = y - last.y;
    const distance = Math.hypot(dx, dy);
    if (distance === 0) return;
    // A jump (re-entry or scroll anchor) should not draw a line across the page.
    if (distance > 240) {
      this.travelled = 0;
      return;
    }
    let along = TRAIL_CONFIG.spacing - this.travelled;
    while (along <= distance) {
      const t = along / distance;
      this.drop(last.x + dx * t, last.y + dy * t, -dy / distance, dx / distance, now);
      along += TRAIL_CONFIG.spacing;
    }
    this.travelled = (this.travelled + distance) % TRAIL_CONFIG.spacing;
  }

  /** Forgets the previous position so the next move starts a fresh path. */
  release() {
    this.last = null;
    this.travelled = 0;
  }

  /** Removes expired marks; returns whether any remain. */
  prune(now: number) {
    this.marks = this.marks.filter(mark => now - mark.born < TRAIL_CONFIG.lifetime);
    return this.marks.length > 0;
  }

  private drop(x: number, y: number, normalX: number, normalY: number, now: number) {
    const { cell, jitterCells } = TRAIL_CONFIG;
    const offset = Math.round((this.random() * 2 - 1) * jitterCells) * cell;
    const gx = Math.round((x + normalX * offset) / cell) * cell;
    const gy = Math.round((y + normalY * offset) / cell) * cell;
    this.add(gx, gy, now);
    if (this.random() < TRAIL_CONFIG.pairChance) {
      const horizontal = this.random() < 0.5;
      this.add(gx + (horizontal ? cell : 0), gy + (horizontal ? 0 : cell), now);
    }
  }

  private add(x: number, y: number, now: number) {
    if (this.marks.some(mark => mark.x === x && mark.y === y && now - mark.born < TRAIL_CONFIG.lifetime * 0.24)) return;
    this.marks.push({ x, y, born: now });
    if (this.marks.length > TRAIL_CONFIG.maxMarks) this.marks.splice(0, this.marks.length - TRAIL_CONFIG.maxMarks);
  }
}

/** The glyph a mark shows at `now`, or null once it has expired. */
export function markStage(mark: TrailMark, now: number) {
  const life = (now - mark.born) / TRAIL_CONFIG.lifetime;
  if (life < 0 || life >= 1) return null;
  for (let i = TRAIL_STAGES.length - 1; i >= 0; i--) if (life >= TRAIL_STAGES[i].from) return TRAIL_STAGES[i];
  return null;
}
