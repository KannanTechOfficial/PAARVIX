# Teams and folder permissions

Give access to groups of people, and let people other than dashboard editors look after their own folders. All of this is in the free Community edition.

## Teams

A team is a named group of people, for example *CSE department* or *Exam cell*. A person can be in many teams.

- Open **Administration → Teams** (or Ctrl+K → *Teams* / *New team*).
- People whose role has **Manage teams** create, rename and delete teams, set an optional team email, and manage any team's members.
- Tick **Team admin** next to a member to let them add and remove members of that team, and choose other team admins. A team admin needs no role permission for this; they see the Teams page with their own teams.
- People whose role has **See teams** see every team and its members. Everyone else sees only the teams they are in.
- Deleting a team removes every access given to it. Its members keep their accounts.

## Where a team can be given access

Wherever a role can:

- **Who may view a dashboard**: in the dashboard editor, tick teams as well as roles.
- **Folders**: add the team to the folder's access list with View, Edit or Admin (below).
- **Data sources**: Administration → Data access has a column per team. A team opens the source to its members; they still need a role that may run queries.

Row rules stay per role.

## Folder levels

Each folder has a list of roles, teams and people, each with a level:

| Level | What it allows |
|---|---|
| View | Open every dashboard in the folder and its sub-folders |
| Edit | Also create, save, file and delete dashboards there, and add sub-folders |
| Admin | Also rename, move and delete the folder, and change its access list |

- Levels pass down to sub-folders and the dashboards in them. A sub-folder can add access but never take away what a folder above gives.
- When several lines apply to someone (their role, a team, their name), the highest level wins.
- People whose role has **Create and edit dashboards** still manage every folder and dashboard. Deleting still needs **Delete dashboards**, or Edit (for a dashboard) or Admin (for a folder) on that folder.
- Only people who manage dashboards add things at the top level. Everyone else picks a folder they can edit.
- A folder created by someone with Edit takes its parent's access. Only folder admins set or change a list.
- Folders that existed before keep their role grants as View.

To change a folder's list, open the folder on **Dashboards** and choose **Edit folder**. Pick *Role*, *Team* or *Person*, choose who, choose the level, and **Add to list**. Change a level or remove a line, then **Save**.

## API

| Request | Needs | What it does |
|---|---|---|
| `GET /api/teams` | `dashboards:read` | Team names; email and your membership where you may see them |
| `GET /api/teams/:id` | `teams:read`, or a member | Team with members |
| `POST /api/teams` `{ name, email? }` | `teams:write` | New team |
| `PATCH /api/teams/:id` `{ name?, email? }` | `teams:write`, or team admin | Rename, change email |
| `DELETE /api/teams/:id` | `teams:write` | Delete a team |
| `POST /api/teams/:id/members` `{ userId, isAdmin? }` | `teams:write`, or team admin | Add a member |
| `PATCH /api/teams/:id/members/:userId` `{ isAdmin }` | `teams:write`, or team admin | Make or unmake a team admin |
| `DELETE /api/teams/:id/members/:userId` | `teams:write`, or team admin | Remove a member |
| `GET /api/teams/people?q=` | user, team or dashboard managers, team admins, folder admins | Find active people to add |
| `POST` / `PATCH /api/folders` `{ permissions: [{ kind: "role"\|"team"\|"user", id, level: "view"\|"edit"\|"admin" }] }` | see [Folders](folders-tags-stars.md#api) | Replace a folder's access list |
| `PUT /api/dashboards/:id` `{ roleIds?, teamIds? }` | Admin on the folder, or `dashboards:write` | Who may view the dashboard |
| `PUT /api/datasources/:id/access` `{ roleIds, teamIds? }` | `datasources:access` | Roles and teams that may use a source |

Inputs are checked with shared zod schemas (`packages/shared/src/teams.ts`).
