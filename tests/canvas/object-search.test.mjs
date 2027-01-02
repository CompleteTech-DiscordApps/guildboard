import assert from 'node:assert/strict';
import test from 'node:test';
import { createObjectSearch } from './object-search.mjs';

const element = (id, type, text = '', fields = {}) => ({
  id,
  type,
  text,
  isDeleted: false,
  ...fields,
});

const scene = [
  element('shape-1', 'rectangle', 'Budget (Q4)?'),
  element('shape-2', 'text', 'Budget (Q4)?'),
  element('shape-3', 'ellipse', 'Crème brûlée'),
  element('shape-4', 'arrow', 'Budget (Q4)?', { isDeleted: true }),
  element('shape-5', 'diamond', 'A literal [bracket]'),
];

test('matches literal plain text and shape type, including punctuation and Unicode', () => {
  const search = createObjectSearch({ boardId: 'board-a', canRead: true, scene });

  assert.deepEqual(search.search('budget (q4)?').items.map((item) => item.id), ['shape-1', 'shape-2']);
  assert.deepEqual(search.search('ELLIPSE').items.map((item) => item.id), ['shape-3']);
  assert.deepEqual(search.search('[bracket]').items.map((item) => item.id), ['shape-5']);
  assert.deepEqual(search.search('CRÈME BRÛLÉE').items.map((item) => item.id), ['shape-3']);
  assert.deepEqual(search.search('[').items.map((item) => item.id), ['shape-5']);
  assert.deepEqual(search.search('arrow').items, []);
});

test('returns useful bounded page positions and total match count', () => {
  const many = Array.from({ length: 7 }, (_, i) => element(`id-${i}`, 'rectangle', 'same'));
  const search = createObjectSearch({ boardId: 'board-a', canRead: true, scene: many, pageSize: 3 });
  const first = search.search('same');

  assert.deepEqual(first, {
    items: many.slice(0, 3), total: 7, pageSize: 3, offset: 0,
    start: 1, end: 3, hasPrevious: false, hasNext: true, activeId: 'id-0',
  });
  assert.equal(search.page(1).start, 4);
  assert.equal(search.page(1).end, 6);
  assert.equal(search.page(2).start, 7);
  assert.equal(search.page(2).end, 7);
  assert.equal(search.page(2).hasNext, false);
  assert.equal(search.page(99).offset, 6);
});

test('no matches report zero positions and navigation does not invent a result', () => {
  const search = createObjectSearch({ boardId: 'board-a', canRead: true, scene });
  const result = search.search('absent');

  assert.equal(result.total, 0);
  assert.equal(result.start, 0);
  assert.equal(result.end, 0);
  assert.equal(result.activeId, null);
  assert.equal(search.next(), null);
  assert.equal(search.previous(), null);
});

test('next and previous follow stable element identities and wrap at the ends', () => {
  const search = createObjectSearch({ boardId: 'board-a', canRead: true, scene, pageSize: 1 });
  search.search('budget');

  assert.equal(search.current().id, 'shape-1');
  assert.equal(search.next().id, 'shape-2');
  assert.equal(search.next().id, 'shape-1');
  assert.equal(search.previous().id, 'shape-2');
  assert.equal(search.page(1).activeId, 'shape-2');
});

test('scene updates preserve the active identity where possible and removal chooses a nearby match', () => {
  const search = createObjectSearch({ boardId: 'board-a', canRead: true, scene, pageSize: 1 });
  search.search('budget');
  search.next();
  search.updateScene([
    element('shape-2', 'text', 'Budget (Q4)?'),
    element('shape-1', 'rectangle', 'Budget (Q4)?'),
    element('shape-6', 'rectangle', 'Budget (Q4)?'),
  ]);

  assert.equal(search.current().id, 'shape-2');
  assert.equal(search.next().id, 'shape-1');
  search.updateScene([element('shape-6', 'rectangle', 'Budget (Q4)?')]);
  assert.equal(search.current().id, 'shape-6');
  assert.equal(search.snapshot().total, 1);
});

test('read loss and board changes clear results, active identity, and old labels', () => {
  const search = createObjectSearch({ boardId: 'board-a', canRead: true, scene });
  search.search('budget');
  search.setAccess(false);

  assert.deepEqual(search.snapshot(), {
    items: [], total: 0, pageSize: 25, offset: 0,
    start: 0, end: 0, hasPrevious: false, hasNext: false, activeId: null,
  });
  assert.equal(search.current(), null);
  assert.equal(search.next(), null);

  search.setAccess(true, scene);
  search.search('budget');
  search.setBoard('board-b', scene);
  assert.equal(search.snapshot().total, 0);
  assert.deepEqual(search.search('budget').items.map((item) => item.id), ['shape-1', 'shape-2']);
});

test('search state is detached from caller data and labels remain plain inert strings', () => {
  const source = [element('x', 'text', '<img src=x onerror=alert(1)>')];
  const search = createObjectSearch({ boardId: 'board-a', canRead: true, scene: source });
  source[0].text = 'changed';
  const result = search.search('img');
  assert.equal(result.items[0].text, '<img src=x onerror=alert(1)>');
  assert.equal(typeof result.items[0].text, 'string');
  assert.notStrictEqual(result.items[0], source[0]);
});

test('maximum-size synthetic scene stays bounded and page sizes are clamped', () => {
  const maximum = Array.from({ length: 10_000 }, (_, i) => element(`item-${i}`, 'rectangle', `item ${i}`));
  const search = createObjectSearch({ boardId: 'board-a', canRead: true, scene: maximum, pageSize: 100_000 });
  const result = search.search('item');

  assert.equal(result.total, 10_000);
  assert.equal(result.items.length, 100);
  assert.equal(result.pageSize, 100);
  assert.equal(search.page(99).items.length, 100);
  assert.equal(search.page(100).offset, 9_900);
});

test('invalid inputs fail before changing the visible search state', () => {
  const search = createObjectSearch({ boardId: 'board-a', canRead: true, scene });
  search.search('budget');
  const before = search.snapshot();

  assert.throws(() => search.search(null), TypeError);
  assert.throws(() => search.updateScene(null), TypeError);
  assert.throws(() => createObjectSearch({ boardId: '', canRead: true, scene }), TypeError);
  assert.deepEqual(search.snapshot(), before);
});
