/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { AuthUser } from '../access/auth-user';
import { FoldersService } from './folders.service';

const editor = { id: 'u1', roleId: 'r-ed', isSuperAdmin: false, locked: false, permissions: ['dashboards:read', 'dashboards:write', 'dashboards:delete'] } as unknown as AuthUser;
const viewer = { ...editor, id: 'u2', roleId: 'r-view', permissions: ['dashboards:read'] } as AuthUser;

function setup(dashboardsInFolder = 0) {
  // a > b; c is granted to the viewer role; the viewer's one dashboard sits in b.
  const folders: any[] = [
    { id: 'a', name: 'A', parentId: null, viewers: [], grants: [] },
    { id: 'b', name: 'B', parentId: 'a', viewers: [], grants: [] },
    { id: 'c', name: 'C', parentId: null, viewers: [{ roleId: 'r-view' }], grants: [] },
    { id: 'd', name: 'D', parentId: null, viewers: [], grants: [] },
    { id: 'e', name: 'E', parentId: null, viewers: [], grants: [] },
  ];
  const tx = { dashboard: { updateMany: jest.fn() }, folder: { updateMany: jest.fn(), delete: jest.fn() } };
  const prisma: any = {
    folder: { findMany: jest.fn(async () => folders), delete: jest.fn(), create: jest.fn(async ({ data }: any) => ({ id: 'n', ...data, viewers: [] })) },
    dashboard: { count: jest.fn(async () => dashboardsInFolder) },
    role: { count: jest.fn(async ({ where }: any) => where.id.in.length), findMany: jest.fn(async () => []) },
    team: { count: jest.fn(async ({ where }: any) => where.id.in.length), findMany: jest.fn(async () => []) },
    user: { count: jest.fn(async ({ where }: any) => where.id.in.length), findMany: jest.fn(async () => []) },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  const dashboards = { findAll: jest.fn(async () => [{ id: 'd9', folderId: 'b' }]) };
  return { service: new FoldersService(prisma, dashboards as any), prisma, tx };
}

describe('FoldersService', () => {
  it('editors see every folder; viewers only granted ones and the way to their dashboards', async () => {
    const s = setup();
    expect((await s.service.list(editor)).map((f) => f.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    const seen = await s.service.list(viewer);
    expect(seen.map((f) => f.id)).toEqual(['a', 'b', 'c']);
    expect(seen.find((f) => f.id === 'b')?.dashboardCount).toBe(1);
    expect(seen[0].roleIds).toBeUndefined();
    expect(await s.service.list({ ...viewer, locked: true } as AuthUser)).toEqual([]);
  });
  it('refuses a move into its own sub-folder, unknown folders and blank names', async () => {
    const s = setup();
    await expect(s.service.update('a', { parentId: 'b' }, editor)).rejects.toThrow(/inside itself/);
    await expect(s.service.update('zz', { name: 'x' }, editor)).rejects.toThrow(/not found/);
    await expect(s.service.create({ name: ' ' }, editor)).rejects.toThrow(/name/);
    await expect(s.service.create({ name: 'X', parentId: 'zz' }, editor)).rejects.toThrow(/does not exist/);
  });
  it('deletes only empty folders unless told where the contents go', async () => {
    const s = setup(2);
    await expect(s.service.remove('a', undefined, editor)).rejects.toThrow(/not empty/);
    await expect(s.service.remove('a', 'b', editor)).rejects.toThrow(/folder being deleted/);
    expect(await s.service.remove('a', 'root', editor)).toEqual({ removed: 'a', moved: 3 });
    expect(s.tx.dashboard.updateMany).toHaveBeenCalledWith({ where: { folderId: 'a' }, data: { folderId: null } });
    expect(s.tx.folder.updateMany).toHaveBeenCalledWith({ where: { parentId: 'a' }, data: { parentId: null } });
    const empty = setup(0);
    expect(await empty.service.remove('e', undefined, editor)).toEqual({ removed: 'e', moved: 0 });
  });
});
