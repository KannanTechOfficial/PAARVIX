/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { folderGrantsSchema, levelFromGrants, maxLevel } from '@paarvix/shared';
import type { AuthUser } from '../access/auth-user';
import { canAdminIn, canDeleteDashboardIn, canDeleteFolder, canEditIn, editsAnywhere, levelIn } from './folder-access';
import { folderLevel, folderMap } from './folder-tree';

const person = (over: Partial<AuthUser> = {}) =>
  ({ id: 'u1', roleId: 'r-view', isSuperAdmin: false, locked: false, permissions: ['dashboards:read'], teamIds: [], ...over }) as AuthUser;

// top > mid > leaf; other is separate.
const map = folderMap([
  { id: 'top', parentId: null, roleIds: ['r-view'], grants: [{ kind: 'team', id: 't-ops', level: 'edit' }] },
  { id: 'mid', parentId: 'top', roleIds: [], grants: [{ kind: 'user', id: 'u1', level: 'admin' }, { kind: 'role', id: 'r-view', level: 'view' }] },
  { id: 'leaf', parentId: 'mid', roleIds: [], grants: [] },
  { id: 'other', parentId: null, roleIds: [], grants: [] },
]);

describe('folder levels', () => {
  it('the highest grant wins and sub-folders inherit', () => {
    expect(maxLevel('view', 'edit')).toBe('edit');
    expect(levelFromGrants([{ kind: 'team', id: 't', level: 'view' }, { kind: 'role', id: 'r', level: 'admin' }], { userId: 'x', roleId: 'r', teamIds: ['t'] })).toBe('admin');
    const who = { userId: 'u2', roleId: 'r-view', teamIds: ['t-ops'] };
    expect(folderLevel('top', who, map)).toBe('edit');
    expect(folderLevel('leaf', who, map)).toBe('edit'); // inherited from top
    expect(folderLevel('leaf', { userId: 'u1', roleId: 'r-x', teamIds: [] }, map)).toBe('admin');
    expect(folderLevel('other', who, map)).toBeNull();
  });

  it('role view only: can see, cannot edit or delete', () => {
    const u = person({ id: 'u9' });
    expect(levelIn(u, 'leaf', map)).toBe('view');
    expect(canEditIn(u, 'leaf', map)).toBe(false);
    expect(canDeleteDashboardIn(u, 'leaf', map)).toBe(false);
    expect(editsAnywhere(u, map)).toBe(false);
  });

  it('team edit grant: edits and deletes dashboards inside, but cannot administer the folder', () => {
    const u = person({ id: 'u9', teamIds: ['t-ops'] });
    expect(canEditIn(u, 'mid', map)).toBe(true);
    expect(canDeleteDashboardIn(u, 'mid', map)).toBe(true);
    expect(canAdminIn(u, 'mid', map)).toBe(false);
    expect(canDeleteFolder(u, 'mid', map)).toBe(false);
    expect(canEditIn(u, null, map)).toBe(false); // the top level is only for dashboards:write
  });

  it('user admin grant: administers the folder and below, not above', () => {
    const u = person();
    expect(canAdminIn(u, 'leaf', map)).toBe(true);
    expect(canDeleteFolder(u, 'mid', map)).toBe(true);
    expect(canAdminIn(u, 'top', map)).toBe(false);
  });

  it('dashboards:write is admin everywhere, but deleting still needs dashboards:delete or a grant; locked changes nothing', () => {
    const editor = person({ id: 'e', roleId: 'r-ed', permissions: ['dashboards:read', 'dashboards:write'] });
    expect(canAdminIn(editor, 'other', map)).toBe(true);
    expect(canEditIn(editor, null, map)).toBe(true);
    expect(canDeleteDashboardIn(editor, 'other', map)).toBe(false);
    expect(canDeleteDashboardIn({ ...editor, permissions: [...editor.permissions, 'dashboards:delete'] }, 'other', map)).toBe(true);
    expect(levelIn({ ...editor, locked: true }, 'other', map)).toBeNull();
    expect(canEditIn(person({ locked: true }), 'mid', map)).toBe(false);
  });

  it('access lists are validated', () => {
    expect(folderGrantsSchema.safeParse([{ kind: 'team', id: 't', level: 'edit' }]).success).toBe(true);
    expect(folderGrantsSchema.safeParse([{ kind: 'team', id: 't', level: 'owner' }]).success).toBe(false);
    expect(folderGrantsSchema.safeParse([{ kind: 'user', id: 'u', level: 'view' }, { kind: 'user', id: 'u', level: 'edit' }]).success).toBe(false);
  });
});
