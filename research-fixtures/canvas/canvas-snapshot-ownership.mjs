import {preserveElementIds} from './preserve-ids.mjs';
import {recordSceneChange} from './record-change.mjs';
import {createHydrationObserver} from './hydration-observer.js';

// Synthetic only: keep the existing bounded projection and report observations,
// without treating a candidate as an accepted edit.
export function runCanvasSnapshotOwnershipScenario(convert = elements => elements) {
  const elements = [
    {id: 'shape-a', type: 'rectangle', x: 4, y: 8, width: 20, height: 12,
      version: 1, isDeleted: false},
    {id: 'shape-b', type: 'ellipse', x: 40, y: 16, width: 10, height: 10,
      version: 1, isDeleted: false},
  ];
  const files = {fileA: {name: 'synthetic-a'}};
  const state = {viewModeEnabled: false};
  const events = [];
  const converted = preserveElementIds(convert, elements);
  const first = createHydrationObserver(converted);
  const second = createHydrationObserver(converted);
  const observations = {first: [], second: []};

  const record = () => recordSceneChange(events, elements, state, files);
  record();

  elements[0].x = 19;
  elements[1].isDeleted = true;
  elements[0].version++;
  observations.first.push(first.observe(elements));
  observations.second.push(second.observe(elements));
  record();

  // A repeated callback is a duplicate for both independent observers.
  observations.first.push(first.observe(elements));
  observations.second.push(second.observe(elements));

  // Accept a refreshed projection for one observer; the other stays independent.
  first.accept(elements);
  observations.first.push(first.observe(elements));
  observations.second.push(second.observe(elements));
  record();

  // Mutate the source collection and file map after earlier samples were stored.
  elements.reverse();
  delete files.fileA;
  elements[0].x = 55;
  observations.first.push(first.observe(elements));
  observations.second.push(second.observe(elements));
  record();

  return {events, observations};
}
