/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * How a data source writes bound parameters:
 *   postgres   $1, $2
 *   mysql, sqlite   ?
 *   mssql      @p1, @p2
 *   clickhouse  {p1:String}, {p1:Float64} ... (the HTTP interface sends each value as param_p1)
 *   influx      $p1, $p2 (InfluxQL and InfluxDB 3 SQL send them as a JSON object of named values)
 */
export type ParamStyle = 'postgres' | 'mysql' | 'sqlite' | 'mssql' | 'clickhouse' | 'influx';

/** The parameter style for a data source type. Anything unknown gets PostgreSQL's. */
export function paramStyle(type: string | undefined): ParamStyle {
  if (type === 'mysql' || type === 'sqlite' || type === 'mssql' || type === 'clickhouse') return type;
  if (type === 'influxdb') return 'influx';
  return 'postgres';
}

/** The ClickHouse type a bound value is declared with. Only plain scalars, dates and null reach here. */
export function clickhouseType(v: unknown): string {
  if (v === null || v === undefined) return 'Nullable(String)';
  if (v instanceof Date) return "DateTime64(3, 'UTC')";
  if (typeof v === 'number') return Number.isInteger(v) ? 'Int64' : 'Float64';
  if (typeof v === 'boolean') return 'Bool';
  return 'String';
}

/** The placeholder for the n-th value (1-based) in this style. */
export function placeholder(style: ParamStyle, n: number, v: unknown): string {
  if (style === 'postgres') return `$${n}`;
  if (style === 'clickhouse') return `{p${n}:${clickhouseType(v)}}`;
  if (style === 'influx') return `$p${n}`;
  if (style === 'mssql') return `@p${n}`;
  return '?';
}
