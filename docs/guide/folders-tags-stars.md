# Folders, tags and stars

Keep a growing list of dashboards easy to find. All of this is in the free Community edition.

## Folders

- On **Dashboards**, choose **New folder**. A folder can sit inside another folder, up to five levels deep.
- Open a folder in the tree on the left (it stacks above the list on a phone). **Edit folder** renames it, moves it inside another folder, or changes who can view it.
- **Who has access to this folder**: a list of roles, teams and people, each with View, Edit or Admin. See [Teams and folder permissions](teams-and-folder-permissions.md). People who can edit dashboards always see everything.
- **Delete folder**: an empty folder is deleted at once. If it holds dashboards or folders, choose where they go first (the top level or another folder). Nothing inside is ever deleted with it.
- To file a dashboard, use **Folder and tags** on its card, or pick a folder when you create it.

People who cannot edit dashboards see only the folders granted to them (by role, team or name) and the folders that lead to a dashboard they may open.

## Tags

- Add tags under **Folder and tags**, separated by commas: `exams, fees`. Tags are stored in lower case, up to 10 per dashboard and 30 characters each.
- Click a tag chip above the list (or on a card) to show only dashboards with that tag. The search box matches names, descriptions and tags.
- The open folder, tag and search are kept in the address, so a filtered list can be bookmarked or sent to a colleague.

## Stars

- Click the star on any card. Stars are kept on the server for each person, so they follow you to every device.
- Starred dashboards appear at the top of **All dashboards** and under **Starred** in the tree.
- Stars saved in a browser by older versions of Paarvix are moved to the server the first time you open the list.

## Command palette and the dashboard list panel

- **Ctrl+K** (Cmd+K on a Mac) finds folders, tags (type the tag) and **Starred dashboards**, as well as dashboards themselves.
- The **Dashboard list** panel can show starred, recent or searched dashboards, and only those in one folder or with one tag.

## API

| Request | Needs | What it does |
|---|---|---|
| `GET /api/folders` | `dashboards:read` | Folders this person may see |
| `POST /api/folders` `{ name, parentId?, permissions? }` | `dashboards:write`, or Edit on the parent | New folder |
| `PATCH /api/folders/:id` `{ name?, parentId?, permissions? }` | `dashboards:write`, or Admin on the folder | Rename, move, change who has access |
| `DELETE /api/folders/:id?moveTo=<id>\|root` | `dashboards:delete`, or Admin on the folder | Delete; `moveTo` needed unless empty |
| `GET /api/dashboards?folder=&tag=&q=&starred=1` | `dashboards:read` | Filtered list (`folder=root` for the top level) |
| `PATCH /api/dashboards/:id/organize` `{ folderId?, tags? }` | `dashboards:write`, or Edit on the folder | File and tag a dashboard |
| `PUT` / `DELETE /api/dashboards/:id/star` | `dashboards:read` | Star or un-star for yourself |
