<!--
  Paarvix — See your data clearly.
  Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
  Licensed under the GNU Affero General Public License v3.0. See LICENSE.
  Commercial licenses: support@kannantech.com
-->

# Panels, downloads and shortcuts

Everything on this page is in the free Community edition.

## Panel types

Open a dashboard, press **Edit**, select a panel, and pick **Show as**.

| Type | Use it for | Options |
|---|---|---|
| Number | One headline value, with change and trend | Good when up or down, unit, number format, thresholds |
| Bar | Comparing categories | More value columns (grouped), stacked, horizontal, colours, thresholds |
| Line | A trend over time | More value columns, colours, threshold lines |
| Area | A trend where the total matters | More value columns, stacked, colours, threshold lines |
| Pie, Donut | Shares of a whole (up to 9 slices; the rest become "Other") | Colours |
| Gauge | One value against a scale, such as attendance % | Lowest, highest, thresholds as coloured bands |
| Heatmap | A value across two categories, such as attendance by class and weekday | Column and row columns, thresholds |
| Table | Detail rows | Thresholds colour the value column |
| Text | Notes | |
| Image | A logo, a photo or a map | https address or upload (PNG, JPEG, WebP, GIF; no SVG), **description required**, fit |
| Web page | A page from another site | Only sites an admin allows |

**Numbers.** *Short* writes 12.5 L and 2.87 Cr (Indian lakh and crore); *Full* writes 12,50,000. A unit of `₹` goes before the number, `%` after it.

**Thresholds.** Each threshold says "from this number upwards, use this colour": good (green), watch (amber) or bad (red). For example: from 0 bad, from 65 watch, from 75 good. The colours pass WCAG AA contrast in light and dark themes.

**Colours.** *Colour-blind safe* switches a chart to a palette (Okabe and Ito) that stays distinct for every common kind of colour blindness.

**Uploaded images** are stored inside the dashboard. Large images are shrunk in the browser first; the limit is about 300 KB after shrinking.

## Embedded web pages

An admin lists the allowed sites under **Administration → Settings → Embedded web pages**, one per line, such as `analytics.example.com`, or `*.example.com` for every subdomain. Paarvix then:

- refuses to save a dashboard with a page from any other site, or one not on https;
- checks the list again when the dashboard is shown, so removing a site hides its pages at once;
- shows the page in a sandbox with no access to Paarvix, and sends no referrer.

The other site must also allow being shown in a frame.

## Downloads

Each chart and table has a **Download** button:

- **Picture (PNG)** of the chart as drawn;
- **Data (CSV)**, UTF-8, which Excel opens with Tamil text and ₹ intact;
- **Excel (XLSX)**, with a header row and Indian digit grouping.

The dashboard header has a button to download the **whole dashboard as one picture**.

Downloads contain exactly the rows you were shown: row rules apply, because the file is made in your browser from the data the server already sent you. Nothing is fetched again. Cells that a spreadsheet would treat as a formula are written as plain text.

## Accessibility

- Every chart has a **table view** button: the same data as a real HTML table, for screen readers and for reading exact numbers.
- Charts carry a one-sentence description for screen readers (type, title, number of rows and range).
- Every button and menu works from the keyboard.

## Command palette

Press **Ctrl+K** (**⌘K** on a Mac), or **Search** at the bottom of the menu. Type a few letters of anything: a dashboard, a saved query, a page in Administration, or an action such as *New dashboard*, *Switch to dark theme* or *Language: Tamil*. Letters may be skipped: `cfd` finds "College fee dues". Use the arrow keys and Enter; Esc closes it.

It lists only what you may open; the server decides which dashboards and queries those are.

## Undo and redo

While editing a dashboard, **Ctrl+Z** undoes and **Ctrl+Shift+Z** (or **Ctrl+Y**) redoes: moving and resizing panels, adding and removing them, every panel option, sections, the title and who can view. Typing in one box counts as one step. Inside a text box, the keys undo the typing in that box. The undo and redo buttons in the header do the same.
