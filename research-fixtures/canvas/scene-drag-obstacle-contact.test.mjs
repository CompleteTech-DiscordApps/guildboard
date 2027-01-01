import assert from 'node:assert/strict';
import test from 'node:test';
import { findSceneDragObstacleContact } from './scene-drag-obstacle-contact.mjs';

const id = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const rect = (tail, x, y, width, height) => ({id: id(tail), x, y, width, height});
const scene = [rect('1', 0, 0, 10, 10), rect('2', 0, 20, 10, 10)];
const p = (x, y) => ({x, y});
const obstacle = (tail, x, y, width, height) => rect(tail, x, y, width, height);

test('horizontal sweep finds a thin obstacle between endpoint samples', () => {
  const result = findSceneDragObstacleContact(scene.slice(0, 1), [id('1')], p(0, 0), p(100, 0), [
    obstacle('8', 50, 0, 0.1, 10),
  ]);

  assert.deepEqual(result, {
    complete: true,
    fraction: 0.4,
    contacts: [{obstacleId: id('8'), memberIds: [id('1')], kind: 'swept-contact'}],
  });
});

test('diagonal sweep reports the first contact from negative coordinates', () => {
  const result = findSceneDragObstacleContact([rect('1', -20, -20, 4, 4)], [id('1')], p(-20, -20), p(20, 20), [
    obstacle('8', -5, -5, 2, 2),
  ]);
  assert.equal(result.fraction, 11 / 40);
  assert.deepEqual(result.contacts[0].memberIds, [id('1')]);
});

test('preexisting overlap is marked separately and wins at fraction zero', () => {
  const result = findSceneDragObstacleContact([rect('1', 2, 2, 5, 5)], [id('1')], p(0, 0), p(20, 0), [
    obstacle('8', 0, 0, 10, 10), obstacle('9', 15, 0, 1, 10),
  ]);
  assert.deepEqual(result, {
    complete: true,
    fraction: 0,
    contacts: [{obstacleId: id('8'), memberIds: [id('1')], kind: 'preexisting-overlap'}],
  });
});

test('motion away from a touching edge is not a fresh contact', () => {
  const moving = [rect('1', 0, 0, 10, 10)];
  assert.deepEqual(findSceneDragObstacleContact(moving, [id('1')], p(0, 0), p(-20, 0), [
    obstacle('8', 10, 0, 10, 10),
  ]), {complete: true, fraction: null, contacts: []});
});

test('stationary touching paths and tied members are reported at zero', () => {
  const result = findSceneDragObstacleContact(scene, [id('2'), id('1')], p(0, 0), p(0, 0), [
    obstacle('9', 10, 0, 5, 10), obstacle('8', 10, 0, 5, 10),
  ]);
  assert.deepEqual(result, {
    complete: true,
    fraction: 0,
    contacts: [
      {obstacleId: id('8'), memberIds: [id('1')], kind: 'swept-contact'},
      {obstacleId: id('9'), memberIds: [id('1')], kind: 'swept-contact'},
    ],
  });
});

test('equal-time obstacle contacts include every tied obstacle in stable order', () => {
  const moving = [rect('1', 0, 0, 10, 10), rect('2', 0, 20, 10, 10)];
  const obstacles = [obstacle('9', 20, 20, 2, 10), obstacle('8', 20, 0, 2, 10)];
  const result = findSceneDragObstacleContact(moving, [id('2'), id('1')], p(0, 0), p(20, 0), obstacles);
  assert.deepEqual(result, {
    complete: true,
    fraction: 0.5,
    contacts: [
      {obstacleId: id('8'), memberIds: [id('1')], kind: 'swept-contact'},
      {obstacleId: id('9'), memberIds: [id('2')], kind: 'swept-contact'},
    ],
  });
});

test('one obstacle reports every selected member tied at the same contact fraction', () => {
  const moving = [rect('1', 0, 0, 10, 10), rect('2', 0, 20, 10, 10)];
  const result = findSceneDragObstacleContact(moving, [id('2'), id('1')], p(0, 0), p(20, 0), [
    obstacle('8', 20, 0, 2, 30),
  ]);
  assert.deepEqual(result, {
    complete: true,
    fraction: 0.5,
    contacts: [{obstacleId: id('8'), memberIds: [id('1'), id('2')], kind: 'swept-contact'}],
  });
});

test('obstacle order and subdivided movement produce the same first contact', () => {
  const moving = [rect('1', -10, 0, 5, 5)];
  const obstacles = [obstacle('9', 30, 0, 1, 5), obstacle('8', 10, 0, 1, 5)];
  const direct = findSceneDragObstacleContact(moving, [id('1')], p(-10, 0), p(40, 0), obstacles);
  const reordered = findSceneDragObstacleContact(moving, [id('1')], p(-10, 0), p(40, 0), [...obstacles].reverse());
  const segments = [
    findSceneDragObstacleContact(moving, [id('1')], p(-10, 0), p(5, 0), obstacles),
    findSceneDragObstacleContact([rect('1', 5, 0, 5, 5)], [id('1')], p(5, 0), p(20, 0), obstacles),
  ];
  assert.deepEqual(direct, reordered);
  assert.equal(direct.fraction, 0.3);
  assert.equal(segments[0].fraction, 1);
  assert.equal(segments[1].fraction, 0);
  assert.equal((15 / 50) * segments[0].fraction, direct.fraction);
});

test('an incomplete drag preview returns no partial contact information', () => {
  const result = findSceneDragObstacleContact(scene, [id('1'), id('99')], p(0, 0), p(5, 0), [
    obstacle('8', 10, 0, 1, 10),
  ]);
  assert.deepEqual(result, {complete: false, reason: 'vanished-target', fraction: null, contacts: []});
});

test('invalid obstacle bounds are rejected', () => {
  assert.throws(() => findSceneDragObstacleContact(scene, [id('1')], p(0, 0), p(5, 0), [
    obstacle('8', 0, 0, -1, 10),
  ]), TypeError);
});
