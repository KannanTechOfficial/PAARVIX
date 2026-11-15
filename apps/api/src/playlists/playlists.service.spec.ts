/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { cleanPlaylistInput, resolvePlaylist } from '@paarvix/shared';
import type { AuthUser } from '../access/auth-user';
import { folderMap } from '../dashboards/folder-tree';
import { PlaylistsService } from './playlists.service';

const editor = { id: 'u1', roleId: 'r-ed', isSuperAdmin: false, locked: false, permissions: ['dashboards:read', 'dashboards:write'] } as unknown as AuthUser;
const viewer = { ...editor, id: 'u2', roleId: 'r-view', permissions: ['dashboards:read'] } as AuthUser;
const locked = { ...viewer, locked: true } as AuthUser;

const row = {
  id: 'p1',
  name: 'Lobby',
  intervalSeconds: 30,
  items: [
    { kind: 'dashboard', value: 'd-secret' },
    { kind: 'tag', value: 'tv' },
    { kind: 'folder', value: 'f-a', seconds: 90 },
    { kind: 'dashboard', value: 'd-1', seconds: 15 },
  ],
  createdBy: 'u1',
  updatedAt: new Date(),
};

function setup() {
  const prisma: any = {
    playlist: {
      findMany: jest.fn(async () => [row]),
      findUnique: jest.fn(async ({ where }: any) => (where.id === 'p1' ? row : null)),
      create: jest.fn(async ({ data }: any) => ({ id: 'new', updatedAt: new Date(), ...data })),
      update: jest.fn(async ({ data }: any) => ({ ...row, ...data })),
      delete: jest.fn(),
    },
  };
  // What the viewer may open: d-secret is missing, as the dashboards service would leave it out.
  const visible = [
    { id: 'd-1', title: 'Results', folderId: null, tags: ['tv'], template: null },
    { id: 'd-2', title: 'Attendance', folderId: 'f-b', tags: ['tv'], template: null },
    { id: 'd-3', title: 'Fees', folderId: 'f-a', tags: [], template: null },
    { id: 'd-t', title: 'College', folderId: 'f-a', tags: ['tv'], template: 'college' },
  ];
  const folders = folderMap([
    { id: 'f-a', parentId: null, roleIds: [] },
    { id: 'f-b', parentId: 'f-a', roleIds: [] },
  ]);
  const dashboards = { findAll: jest.fn(async () => visible), folderMap: jest.fn(async () => folders) };
  return { service: new PlaylistsService(prisma, dashboards as any), prisma, dashboards };
}

describe('cleanPlaylistInput', () => {
  it('needs a name, defaults the interval and lower-cases tags', () => {
    expect(cleanPlaylistInput({ name: '  ' }).ok).toBe(false);
    const c = cleanPlaylistInput({ name: ' TV  wall ', items: [{ kind: 'tag', value: '#Lobby' }] });
    expect(c).toEqual({ ok: true, value: { name: 'TV wall', intervalSeconds: 60, items: [{ kind: 'tag', value: 'lobby' }] } });
  });

  it('refuses times out of range and unknown kinds', () => {
    expect(cleanPlaylistInput({ name: 'x', intervalSeconds: 5 }).ok).toBe(false);
    expect(cleanPlaylistInput({ name: 'x', intervalSeconds: 7200 }).ok).toBe(false);
    expect(cleanPlaylistInput({ name: 'x', items: [{ kind: 'dashboard', value: 'a', seconds: 1.5 }] }).ok).toBe(false);
    expect(cleanPlaylistInput({ name: 'x', items: [{ kind: 'query', value: 'a' }] }).ok).toBe(false);
  });

  it('a partial update keeps missing fields out', () => {
    expect(cleanPlaylistInput({ intervalSeconds: 120 }, true)).toEqual({ ok: true, value: { intervalSeconds: 120 } });
  });
});

describe('resolvePlaylist', () => {
  it('keeps item order, sorts within a tag by title and applies per-item times', () => {
    const slides = resolvePlaylist(
      [{ kind: 'tag', value: 'tv' }, { kind: 'dashboard', value: 'b', seconds: 20 }],
      60,
      [{ id: 'a', title: 'Zeta', folderId: null, tags: ['tv'] }, { id: 'b', title: 'Alpha', folderId: null, tags: ['tv'] }],
      () => new Set(),
    );
    expect(slides.map((s) => [s.dashboardId, s.seconds])).toEqual([['b', 60], ['a', 60], ['b', 20]]);
  });
});

describe('PlaylistsService', () => {
  it('plays only dashboards the person may open, folders include sub-folders, templates left out', async () => {
    const s = setup();
    const play = await s.service.play('p1', viewer);
    expect(s.dashboards.findAll).toHaveBeenCalledWith(viewer);
    expect(play.slides.map((x) => [x.dashboardId, x.seconds])).toEqual([
      ['d-2', 30], ['d-1', 30], // tag "tv": Attendance, Results (the template is skipped)
      ['d-2', 90], ['d-3', 90], // folder f-a and its sub-folder f-b
      ['d-1', 15],
    ]);
    expect(play.slides.some((x) => x.dashboardId === 'd-secret')).toBe(false);
  });

  it('viewers get no raw items and cannot edit; editors do', async () => {
    const s = setup();
    const [v] = await s.service.list(viewer);
    expect(v.items).toBeUndefined();
    expect(v.canEdit).toBe(false);
    expect(v.itemCount).toBe(4);
    const e = await s.service.get('p1', editor);
    expect(e.items).toHaveLength(4);
    expect(e.canEdit).toBe(true);
  });

  it('a locked role sees no playlists', async () => {
    const s = setup();
    expect(await s.service.list(locked)).toEqual([]);
    await expect(s.service.play('p1', locked)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('validates on create and reports a missing playlist', async () => {
    const s = setup();
    await expect(s.service.create({ name: '' }, editor)).rejects.toBeInstanceOf(BadRequestException);
    const made = await s.service.create({ name: 'Wall', intervalSeconds: 300 }, editor);
    expect(made).toMatchObject({ name: 'Wall', intervalSeconds: 300, itemCount: 0 });
    expect(s.prisma.playlist.create.mock.calls[0][0].data.createdBy).toBe('u1');
    await expect(s.service.update('nope', { name: 'x' }, editor)).rejects.toBeInstanceOf(NotFoundException);
  });
});
