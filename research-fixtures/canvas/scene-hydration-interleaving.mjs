import {createHydrationObserver} from './hydration-observer.js';

// Synthetic rectangle experiment. The driver retains each load's callbacks and
// chooses their delivery order. Only the driver can label a gesture as local.
// Attempts are in-memory observations and imply no authorization or acceptance.
export function createHydrationProbe() {
  const trace = [];
  const attempts = [];
  let nextLoad = 0;
  let current = null;
  let phase = 'idle';
  let displayed = null;

  function record(event, source, candidate = null) {
    trace.push(structuredClone({
      event, source, current, phase, displayed, candidate, attempts: attempts.length,
    }));
  }

  function start(board) {
    if (phase === 'disposed') throw new Error('Hydration probe disposed');

    // Identity belongs to this invocation, even on a second visit to the same board.
    const source = {board, load: ++nextLoad};
    const observer = createHydrationObserver([]);
    current = source;
    phase = 'loading';
    displayed = null;
    record('start', source);

    return {
      ready(elements) {
        let candidate = null;
        if (current === source && phase === 'loading') {
          observer.accept(elements);
          // Seed the last observation with the displayed snapshot too.
          candidate = observer.observe(elements);
          displayed = structuredClone(elements);
          phase = 'ready';
        }
        record('ready', source, candidate);
      },

      change(elements, cause = 'callback') {
        let candidate = null;
        if (current === source && phase === 'ready') {
          candidate = observer.observe(elements);
          if (candidate && cause === 'local') {
            displayed = structuredClone(elements);
            attempts.push(structuredClone({source, elements}));
          }
        }
        record('change', source, candidate);
      },

      fail() {
        if (current === source && phase === 'loading') phase = 'failed';
        record('fail', source);
      },
    };
  }

  function dispose() {
    const source = current;
    current = null;
    displayed = null;
    phase = 'disposed';
    record('dispose', source);
  }

  return {start, dispose, trace, attempts};
}
