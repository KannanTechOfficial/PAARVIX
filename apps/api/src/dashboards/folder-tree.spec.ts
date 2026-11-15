/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { MAX_FOLDER_DEPTH, cleanTags, depthOf, folderGrants, folderMap, heightOf, moveProblem, subtree } from './folder-tree';

// a > b > c, and x at the top.
const map = folderMap([
  { id: 'a', parentId: null, roleIds: ['r1'] },
  { id: 'b', parentId: 'a', roleIds: [] },
  { id: 'c', parentId: 'b', roleIds: ['r2'] },
  { id: 'x', parentId: null, roleIds: [] },
]);

describe('folder tree', () => {
  it('measures depth, height and sub-folders', () => {
    expect(depthOf('c', map)).toBe(3);
    expect(heightOf('a', map)).toBe(3);
    expect([...subtree('a', map)].sort()).toEqual(['a', 'b', 'c']);
  });
  it('grants come from the folder or any folder above it', () => {
    expect(folderGrants('c', 'r1', map)).toBe(true);
    expect(folderGrants('b', 'r2', map)).toBe(false);
    expect(folderGrants(null, 'r1', map)).toBe(false);
  });
  it('refuses moves into itself, a sub-folder, a missing folder, or too deep', () => {
    expect(moveProblem('a', 'c', map)).toBe('cycle');
    expect(moveProblem('a', 'a', map)).toBe('cycle');
    expect(moveProblem('a', 'gone', map)).toBe('no-parent');
    expect(moveProblem('a', 'x', map)).toBeNull();
    expect(moveProblem('c', null, map)).toBeNull();
    const deep = folderMap(Array.from({ length: MAX_FOLDER_DEPTH }, (_, i) => ({ id: `l${i}`, parentId: i ? `l${i - 1}` : null, roleIds: [] })));
    expect(moveProblem(null, `l${MAX_FOLDER_DEPTH - 1}`, deep)).toBe('too-deep');
    expect(moveProblem(null, `l${MAX_FOLDER_DEPTH - 2}`, deep)).toBeNull();
  });
  it('does not loop forever on a broken chain', () => {
    const loop = folderMap([{ id: 'p', parentId: 'q', roleIds: [] }, { id: 'q', parentId: 'p', roleIds: [] }]);
    expect(depthOf('p', loop)).toBe(2);
  });
  it('cleans tags', () => {
    expect(cleanTags([' #Exams ', 'exams', 'Fee  dues', ''])).toEqual(['exams', 'fee dues']);
    expect(cleanTags(undefined)).toEqual([]);
    expect(cleanTags('exams')).toBe('invalid');
    expect(cleanTags(['<b>'])).toBe('invalid');
    expect(cleanTags(Array.from({ length: 11 }, (_, i) => `t${i}`))).toBe('invalid');
  });
});
