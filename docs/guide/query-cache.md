# Query cache

When many people open the same dashboard, Paarvix can ask the data source once and reuse the answer for a short time. This is in the free Community edition.

## Turn it on for a source

- Open **Data sources**. Under each source, choose **Keep results for**: Off, 30 seconds, 1 minute, 5 minutes, 15 minutes or 1 hour.
- The default is **Off**: every panel asks the source each time.
- You need permission to manage data sources. Changing the time empties what was kept for that source.

Only dashboards, share links and filter dropdowns use the cache. The query editor and alerts always ask the source, so you always see and alert on fresh data.

## One panel always fresh

In the dashboard editor, tick **Always fresh** on a panel. That panel asks its source every time, even if the source keeps results.

## How you can tell

A panel answered from the cache says **Saved answer from 10:42** instead of "Updated 10:42". The time is when the source was really asked.

## Safe with row rules

The cache never decides who sees what. Every request is checked first: access to the dashboard and source, then the person's row rules. Only then is the cache asked, and the answer is filed under everything that shaped it: the source, the query and its values, the time range, the filters, the person's role and their row rules with their own values filled in. So a HOD of CSE and a HOD of ECE never share an answer. Two people only share an answer when Paarvix would have sent the source the exact same question for both.

## When the cache is emptied

- A file is uploaded again, or a Google Sheet syncs: that source's answers are dropped.
- A source is deleted, its keep time changes, or a row rule on it is added or removed: that source's answers are dropped.
- **Settings → Query cache → Clear cache** empties everything. The same card shows how many answers are kept and how much memory they use. Needs permission to change settings.

A query that was still running when its source changed is not kept.

## Time ranges

"Last hour" ends at a different moment each second, so it could never be shared. When a source keeps results, a range that ends now is moved back to the last whole step of the keep time (for example, to the last full minute). The width stays the same; the newest data is at most one keep time old.

## Server settings

- `PAARVIX_QUERY_CACHE_MB`: memory for the cache, default 64. `0` turns the cache off. One answer can use at most a quarter of it; larger answers are never kept. When full, the answers used least recently go first.
- The cache lives in the API process. With more than one API replica, each keeps its own; a shared store (such as Redis) can be added later behind the same interface.
