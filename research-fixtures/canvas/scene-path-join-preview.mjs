const STYLE_FIELDS = [
  'type', 'strokeColor', 'backgroundColor', 'fillStyle', 'strokeWidth',
  'strokeStyle', 'roughness', 'opacity', 'roundness', 'startArrowhead',
  'endArrowhead',
];

/** Preview joining two detached, unbound line drafts in scene coordinates. */
export function previewScenePathJoin(first, second, options = {}) {
  const refuse = (reason, details = {}) => ({ supported: false, reason, ...details });
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return refuse('invalid-options');
  }
  const firstEndpoint = options.firstEndpoint ?? 'end';
  const secondEndpoint = options.secondEndpoint ?? 'start';
  const tolerance = options.tolerance;
  if (!['start', 'end'].includes(firstEndpoint) || !['start', 'end'].includes(secondEndpoint)) {
    return refuse('invalid-endpoint');
  }
  if (!Number.isFinite(tolerance) || tolerance < 0) return refuse('invalid-tolerance');
  const maxPoints = options.maxPoints ?? 100;
  if (!Number.isInteger(maxPoints) || maxPoints < 2) return refuse('invalid-point-limit');

  const validate = (element) => {
    if (!element || typeof element !== 'object' || Array.isArray(element)) return 'invalid-geometry';
    if (element.type !== 'line' && element.type !== 'arrow') return 'path-type-unsupported';
    if (element.startBinding != null || element.endBinding != null) return 'bindings-unsupported';
    if (!Array.isArray(element.points) || element.points.some((point) =>
      !point || typeof point !== 'object' || Array.isArray(point) ||
      !Number.isFinite(point.x) || !Number.isFinite(point.y))) return 'invalid-geometry';
    if (element.points.length < 2) return 'too-few-points';
    if (element.points.length > maxPoints) return 'point-limit-exceeded';
    if (![element.x, element.y, element.width, element.height, element.angle].every(Number.isFinite) ||
        element.width < 0 || element.height < 0) return 'invalid-geometry';
    const minX = Math.min(...element.points.map(({ x }) => x));
    const minY = Math.min(...element.points.map(({ y }) => y));
    const maxX = Math.max(...element.points.map(({ x }) => x));
    const maxY = Math.max(...element.points.map(({ y }) => y));
    const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
    if (!close(minX, 0) || !close(minY, 0) ||
        !close(maxX, element.width) || !close(maxY, element.height)) return 'inconsistent-geometry';
    const pivotX = element.x + element.width / 2;
    const pivotY = element.y + element.height / 2;
    const cosine = Math.cos(element.angle);
    const sine = Math.sin(element.angle);
    if (![pivotX, pivotY, cosine, sine].every(Number.isFinite)) return 'invalid-geometry';
    const points = element.points.map(({ x, y }) => {
      const dx = element.x + x - pivotX;
      const dy = element.y + y - pivotY;
      return { x: pivotX + cosine * dx - sine * dy, y: pivotY + sine * dx + cosine * dy };
    });
    if (points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) return 'invalid-geometry';
    if (points.every(({ x, y }) => x === points[0].x && y === points[0].y)) return 'degenerate-path';
    return points;
  };

  if (first === second) return refuse('self-join');
  const firstPoints = validate(first);
  if (typeof firstPoints === 'string') return refuse(firstPoints);
  const secondPoints = validate(second);
  if (typeof secondPoints === 'string') return refuse(secondPoints);
  if (STYLE_FIELDS.some((field) => first[field] !== second[field])) return refuse('incompatible-style');

  const firstRun = firstEndpoint === 'start' ? [...firstPoints].reverse() : firstPoints;
  const secondRun = secondEndpoint === 'end' ? [...secondPoints].reverse() : secondPoints;
  const joinA = firstRun.at(-1);
  const joinB = secondRun[0];
  const gap = Math.hypot(joinB.x - joinA.x, joinB.y - joinA.y);
  if (!Number.isFinite(gap)) return refuse('invalid-geometry');
  if (gap > tolerance) return refuse('gap-exceeds-tolerance', { gap, tolerance });

  const shared = gap === 0;
  const points = [...firstRun, ...(shared ? secondRun.slice(1) : secondRun)];
  if (points.length > maxPoints) return refuse('point-limit-exceeded', { gap, tolerance });
  const minX = Math.min(...points.map(({ x }) => x));
  const minY = Math.min(...points.map(({ y }) => y));
  const maxX = Math.max(...points.map(({ x }) => x));
  const maxY = Math.max(...points.map(({ y }) => y));
  const width = maxX - minX;
  const height = maxY - minY;
  if (![minX, minY, width, height, ...points.flatMap(({ x, y }) => [x - minX, y - minY])]
    .every(Number.isFinite) || (width === 0 && height === 0)) return refuse('degenerate-result', { gap, tolerance });

  let element;
  try {
    element = structuredClone(first);
  } catch {
    return refuse('invalid-geometry');
  }
  element.x = minX;
  element.y = minY;
  element.width = width;
  element.height = height;
  element.angle = 0;
  element.points = points.map(({ x, y }) => ({ x: x - minX, y: y - minY }));
  element.startBinding = null;
  element.endBinding = null;
  return { supported: true, gap, tolerance, element };
}
