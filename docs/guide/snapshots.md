# Snapshots

A snapshot is a frozen copy of a dashboard: the rows each panel showed at one moment. It never updates and opening it runs no query, so you can keep "results before revaluation" or send this week's numbers to someone without giving them the live data.

## Take a snapshot

1. Open a dashboard and set the filters and time range you want.
2. Choose the lock button in the header (*Take a snapshot*), or press Ctrl+K and choose *Take a snapshot of this dashboard*.
3. Give it a name if you like and choose how long to keep it: 1 hour, 1 day, 7 days or until deleted.
4. Choose *Take snapshot*. The snapshot opens when it is ready.

The server runs every panel **as you**, so your row rules apply: a snapshot never holds rows you could not see. It keeps only the rows and column names. Saved queries, SQL, data sources, connection details and data links are not kept. Anyone who needs *View dashboards* can take a snapshot of a dashboard they can open.

### Limits

- 5,000 rows per panel and 5 MB for the whole snapshot. A panel that is cut short or failed is marked, and the snapshot says how many panels are incomplete.
- 50 snapshots per dashboard. Delete old ones to make room.
- A repeated panel is kept once for each value that was chosen (up to 12).

## Find and delete snapshots

*Snapshots* in the menu lists every snapshot of the dashboards you may open, newest first, with who took it, when it ends and its size. From a dashboard, the snapshot form has a link to that dashboard's snapshots only.

The person who took a snapshot, or anyone who may delete dashboards, can delete it. Snapshots past their end time are removed automatically every 15 minutes. Deleting a dashboard deletes its snapshots.

## Share a snapshot outside Paarvix

People who may create and edit dashboards can choose *Share link* on a snapshot. This uses the same share links as live dashboards: an optional password, an optional end date, sites allowed to embed it, and *Revoke* to stop it at once. The difference:

- The link shows only the frozen rows. It never runs a query, and the filters are fixed to the values the snapshot was taken with.
- A link cannot outlive its snapshot. When the snapshot ends or is deleted, the link stops working.
- Links to snapshots are listed on the snapshot, not with the dashboard's own share links.

The address looks like `/s/<token>`, the same as any share link.
