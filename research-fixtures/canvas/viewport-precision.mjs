import {scenePointAtClientAnchor} from './viewport-roundtrip.mjs';

const MAX_ANCHORS = 32;

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
  return value;
}

function nonzeroFinite(value, name) {
  finite(value, name);
  if (value === 0) throw new RangeError(`${name} must be nonzero`);
  return value;
}

function projectScenePoint(observation, scenePoint, name) {
  const {editorOffset, viewport} = observation;
  const xWithScroll = finite(scenePoint.x + viewport.scrollX, `${name}.sceneXWithScroll`);
  const yWithScroll = finite(scenePoint.y + viewport.scrollY, `${name}.sceneYWithScroll`);
  return {
    x: finite(editorOffset.x + xWithScroll * viewport.zoom, `${name}.clientX`),
    y: finite(editorOffset.y + yWithScroll * viewport.zoom, `${name}.clientY`),
  };
}

function measureAxis(anchors, displacement, tolerance, axis, name) {
  const samples = anchors.map((observation, anchorIndex) => {
    const scenePoint = scenePointAtClientAnchor(observation);
    const projectedScenePoint = projectScenePoint(
      observation,
      scenePoint,
      `${name}.anchors[${anchorIndex}].undisplaced`,
    );
    const displacedScenePoint = {...scenePoint};
    displacedScenePoint[axis] = finite(
      scenePoint[axis] + displacement,
      `${name}.anchors[${anchorIndex}].displacedScene${axis.toUpperCase()}`,
    );
    const projected = projectScenePoint(
      observation,
      displacedScenePoint,
      `${name}.anchors[${anchorIndex}]`,
    );
    const observedSeparation = finite(
      projected[axis] - projectedScenePoint[axis],
      `${name}.anchors[${anchorIndex}].observedSeparation`,
    );
    const expectedSeparation = finite(
      displacement * observation.viewport.zoom,
      `${name}.anchors[${anchorIndex}].expectedSeparation`,
    );
    const signedDrift = finite(
      observedSeparation - expectedSeparation,
      `${name}.anchors[${anchorIndex}].signedDrift`,
    );
    const error = Math.abs(signedDrift);
    finite(error, `${name}.anchors[${anchorIndex}].error`);
    return {
      anchorIndex,
      expectedSeparation,
      observedSeparation,
      signedDrift,
      collapsed: observedSeparation === 0,
    };
  });

  const worstError = samples.reduce(
    (worst, sample) => Math.max(worst, Math.abs(sample.signedDrift)),
    0,
  );
  return {
    displacement,
    tolerance,
    samples,
    collapsedSampleIndices: samples.filter(sample => sample.collapsed).map(sample => sample.anchorIndex),
    collapsedCount: samples.filter(sample => sample.collapsed).length,
    worstError,
    withinTolerance: worstError <= tolerance,
  };
}

/**
 * Measure whether small scene-axis displacements remain distinguishable after
 * projection through each supplied viewport observation. This is a diagnostic
 * of JavaScript number arithmetic, not a production coordinate or render limit.
 */
export function measureViewportPrecision({
  anchors,
  horizontalDisplacement,
  verticalDisplacement,
  tolerance,
} = {}) {
  if (!Array.isArray(anchors) || anchors.length === 0 || anchors.length > MAX_ANCHORS) {
    throw new RangeError(`anchors must contain between 1 and ${MAX_ANCHORS} observations`);
  }
  nonzeroFinite(horizontalDisplacement, 'horizontalDisplacement');
  nonzeroFinite(verticalDisplacement, 'verticalDisplacement');
  if (tolerance === null || typeof tolerance !== 'object') {
    throw new RangeError('tolerance must contain finite nonnegative horizontal and vertical values');
  }
  const horizontalTolerance = finite(tolerance.horizontal, 'tolerance.horizontal');
  const verticalTolerance = finite(tolerance.vertical, 'tolerance.vertical');
  if (horizontalTolerance < 0 || verticalTolerance < 0) {
    throw new RangeError('tolerance values must be nonnegative');
  }

  // Validate and normalize observations before using any anchor in arithmetic.
  const normalizedAnchors = anchors.map((anchor, index) => {
    const clientAnchor = anchor?.clientAnchor;
    const editorOffset = anchor?.editorOffset;
    const viewport = anchor?.viewport;
    // scenePointAtClientAnchor owns the shared observation contract and checks
    // all supplied fields, including zoom and the resulting scene coordinate.
    scenePointAtClientAnchor(anchor);
    return {clientAnchor, editorOffset, viewport, index};
  });

  const horizontal = measureAxis(
    normalizedAnchors,
    horizontalDisplacement,
    horizontalTolerance,
    'x',
    'horizontal',
  );
  const vertical = measureAxis(
    normalizedAnchors,
    verticalDisplacement,
    verticalTolerance,
    'y',
    'vertical',
  );
  return {anchorCount: normalizedAnchors.length, horizontal, vertical};
}
