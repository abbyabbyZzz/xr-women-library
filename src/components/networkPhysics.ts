export type Point = { x: number; y: number };
export type Camera = Point & { scale: number };
type Body = Point & { vx: number; vy: number };
type Spring = { source: string; target: string };

export const cardWidth = 168;
export const cardHeight = 76;
export const panDamping = 120;
const cellSize = 310;
const linkLength = 285;

export function createNetworkLayout(ids: string[], edges: Spring[], focusId?: string) {
  const bodies = new Map<string, Body>();
  const count = ids.length;
  const spread = Math.max(210, Math.sqrt(count) * 110);
  ids.forEach((id, index) => {
    const angle = index * Math.PI * (3 - Math.sqrt(5)) - Math.PI / 2;
    const radius = count === 1 || id === focusId ? 0 : spread * Math.sqrt((index + .55) / count);
    bodies.set(id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius * .82, vx: 0, vy: 0 });
  });

  const springs = new Map<string, { a: Body; b: Body }>();
  const neighbors = new Map(ids.map(id => [id, new Set<string>()]));
  for (const { source, target } of edges) {
    const a = bodies.get(source);
    const b = bodies.get(target);
    if (!a || !b || a === b) continue;
    springs.set(JSON.stringify([source, target].sort()), { a, b });
    neighbors.get(source)?.add(target);
    neighbors.get(target)?.add(source);
  }

  return { bodies, springs: [...springs.values()], spread, neighbors };
}

type Layout = ReturnType<typeof createNetworkLayout>;

export function stepNetwork(layout: Layout) {
  const cells = new Map<string, Body[]>();
  for (const body of layout.bodies.values()) {
    const cellX = Math.floor(body.x / cellSize);
    const cellY = Math.floor(body.y / cellSize);
    for (let y = cellY - 1; y <= cellY + 1; y++) {
      for (let x = cellX - 1; x <= cellX + 1; x++) {
        for (const other of cells.get(`${x},${y}`) ?? []) repel(body, other);
      }
    }
    const key = `${cellX},${cellY}`;
    const cell = cells.get(key);
    if (cell) cell.push(body);
    else cells.set(key, [body]);
  }

  for (const { a, b } of layout.springs) {
    const x = b.x - a.x;
    const y = b.y - a.y;
    const distance = Math.hypot(x, y) || 1;
    const pull = Math.max(-5, Math.min(9, (distance - linkLength) * .026)) / distance;
    a.vx += x * pull;
    a.vy += y * pull;
    b.vx -= x * pull;
    b.vy -= y * pull;
  }

  for (const body of layout.bodies.values()) {
    const gravity = .003 + Math.max(0, Math.hypot(body.x, body.y) - layout.spread * 1.5) * .00003;
    body.vx = Math.max(-24, Math.min(24, (body.vx - body.x * gravity) * .82));
    body.vy = Math.max(-24, Math.min(24, (body.vy - body.y * gravity) * .82));
    body.x += body.vx;
    body.y += body.vy;
  }
}

export function limitNetworkOffset({ x, y }: Point, limit: number): Point {
  const distance = Math.hypot(x, y);
  const ratio = distance > limit ? limit / distance : 1;
  return { x: x * ratio, y: y * ratio };
}

export function easeNetworkOffset(current: Point, target: Point, elapsed: number, timeConstant = 65): Point {
  const weight = Math.exp(-elapsed / timeConstant);
  const x = target.x + (current.x - target.x) * weight;
  const y = target.y + (current.y - target.y) * weight;
  return Math.hypot(x - target.x, y - target.y) < .08 ? target : { x, y };
}

export function accumulatePanLag(lag: Point, dx: number, dy: number): Point {
  return limitNetworkOffset({ x: lag.x + dx * .68, y: lag.y + dy * .68 }, 18);
}

export function panCardOffset(lag: Point, index: number): Point {
  const follow = .64 + (index % 4) * .12;
  const sway = (index % 3 - 1) * .25;
  return { x: -lag.x * follow - lag.y * sway, y: -lag.y * follow + lag.x * sway };
}

function repel(a: Body, b: Body) {
  const x = b.x - a.x;
  const y = b.y - a.y;
  const distance = Math.hypot(x, y);
  if (distance >= cellSize) return;
  const repulsion = (1 - distance / cellSize) ** 2 * 4;
  const overlapX = cardWidth + 12 - Math.abs(x);
  const overlapY = cardHeight + 12 - Math.abs(y);
  let pushX = x / (distance || 1) * repulsion;
  let pushY = y / (distance || 1) * repulsion;
  if (overlapX > 0 && overlapY > 0) {
    if (overlapX < overlapY) pushX += (Math.sign(x) || 1) * overlapX * .18;
    else pushY += (Math.sign(y) || 1) * overlapY * .18;
  }
  a.vx -= pushX;
  a.vy -= pushY;
  b.vx += pushX;
  b.vy += pushY;
}

export function fitNetwork(bodies: ReadonlyMap<string, Point>, width: number, height: number): Camera {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const { x, y } of bodies.values()) {
    left = Math.min(left, x - cardWidth / 2);
    right = Math.max(right, x + cardWidth / 2);
    top = Math.min(top, y - cardHeight / 2);
    bottom = Math.max(bottom, y + cardHeight / 2);
  }
  if (!bodies.size) return { x: width / 2, y: height / 2, scale: 1 };
  const scale = Math.max(.05, Math.min(1.15, (width - 36) / (right - left), (height - 36) / (bottom - top)));
  return { x: (width - (left + right) * scale) / 2, y: (height - (top + bottom) * scale) / 2, scale };
}

export function zoomNetwork(camera: Camera, from: Point, to: Point, factor: number): Camera {
  const scale = Math.max(.05, Math.min(2.8, camera.scale * factor));
  const ratio = scale / camera.scale;
  return { x: to.x - (from.x - camera.x) * ratio, y: to.y - (from.y - camera.y) * ratio, scale };
}
