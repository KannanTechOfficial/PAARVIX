-- Paarvix — See your data clearly.
-- Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
-- Licensed under the GNU Affero General Public License v3.0. See LICENSE.
--
-- Made-up sample data for trying the ClickHouse source: website visits per department page over the last week.

CREATE DATABASE IF NOT EXISTS demo;

CREATE TABLE IF NOT EXISTS demo.page_visits
(
    ts DateTime,
    department LowCardinality(String),
    visits UInt32,
    avg_ms Float64
)
ENGINE = MergeTree
ORDER BY (department, ts);

INSERT INTO demo.page_visits
SELECT
    now() - toIntervalMinute(number * 5) AS ts,
    ['CSE', 'ECE', 'MECH', 'CIVIL'][(number % 4) + 1] AS department,
    toUInt32(20 + (number * 7919) % 80) AS visits,
    120 + ((number * 104729) % 400) / 3 AS avg_ms
FROM numbers(2016);
