# Playlists and kiosk mode

Show dashboards one after another on a TV in the staff room, a screen at reception or a phone. All of this is in the free Community edition.

## Make a playlist

- Open **Playlists** in the menu (or press Ctrl+K and type "playlist"), then choose **New playlist**. You need permission to create and edit dashboards.
- Give it a name and pick the **time on each dashboard**: 10 seconds up to 1 hour.
- Add what to show, in order:
  - **Dashboard**: one dashboard.
  - **Every dashboard with a tag**: all dashboards tagged, for example, `tv`, sorted by name. Tag a new dashboard later and it joins the playlist on its own.
  - **Every dashboard in a folder**: all dashboards in the folder and its sub-folders, sorted by name.
- Each item can have its own time; otherwise it uses the playlist's time.
- Reorder with the up and down buttons, remove with the cross, then **Save**.

## Play it

- Choose **Play** on a playlist, or press Ctrl+K and pick "Play: *name*".
- Each dashboard fills the screen with no menu. A thin bar shows the time until the next one, and "2 of 5" shows where you are. Panels reload every minute.
- Keys: **→** or **N** next, **←** or **P** back, **Space** pause and resume, **Esc** leave. The same controls are buttons at the top; they fade away when nobody touches the screen and come back on any key, mouse move or touch.
- The full-screen button hides the browser too. Where the browser allows it, the screen is kept from going to sleep.
- The list is fetched again every five minutes, so changes reach a wall screen without anyone touching it.

## Share the play link

**Copy link** gives an address like `https://your-server/play/<id>`. Open it on the TV's browser and sign in once.

- The link is only for signed-in people. There are no public, sign-in-free playlists.
- Each person sees only the dashboards they may open. Anything else in the playlist (a dashboard not shared with their role, one in a folder they cannot see, a deleted one) is skipped. The server checks this on every request.
- People who cannot edit dashboards can play playlists, but do not see what is inside them (dashboard ids, tags, folders).
- A role limited to its home dashboard sees no playlists.

A good set-up for a wall screen: make a "TV" role that can view only the dashboards meant for the wall, a user in that role for the screen, and play the playlist signed in as that user.

## Kiosk mode for one dashboard

Add `?kiosk=1` to a dashboard's address (or use the kiosk button in its header) to hide the menu, the header and the filter and time bars. Filters, the time range and auto-refresh in the address still apply, for example `/d/<id>?kiosk=1&refresh=1m`. Press **Esc** to leave.

For a rotating, extra-large wall layout of one dashboard's sections, use the **Show on a TV** button instead.

## Not included yet

Playlists are not part of dashboard JSON export and import. They hold only references (dashboard ids, tags and folder ids), which would not mean anything on another server; re-create them after an import.
