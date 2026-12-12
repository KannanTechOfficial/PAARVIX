/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { metricsAccess } from './metrics-access';
import { MetricsService } from './metrics.service';

const TOKEN = 'a-long-enough-token-123';

describe('metrics access', () => {
  it('is off by default', () => {
    expect(metricsAccess({}, '127.0.0.1', undefined)).toBe('off');
  });

  it('with a token, needs that exact bearer token from anywhere', () => {
    const env = { PAARVIX_METRICS_TOKEN: TOKEN };
    expect(metricsAccess(env, '10.0.0.5', `Bearer ${TOKEN}`)).toBe('ok');
    expect(metricsAccess(env, '127.0.0.1', undefined)).toBe('unauthorised');
    expect(metricsAccess(env, '10.0.0.5', `Bearer ${TOKEN}x`)).toBe('unauthorised');
    expect(metricsAccess(env, '10.0.0.5', TOKEN)).toBe('unauthorised');
  });

  it('a token that is too short keeps the endpoint off', () => {
    expect(metricsAccess({ PAARVIX_METRICS_TOKEN: 'short' }, '127.0.0.1', 'Bearer short')).toBe('off');
  });

  it('local mode allows this machine only', () => {
    const env = { PAARVIX_METRICS: 'local' };
    expect(metricsAccess(env, '127.0.0.1', undefined)).toBe('ok');
    expect(metricsAccess(env, '::1', undefined)).toBe('ok');
    expect(metricsAccess(env, '192.168.1.9', undefined)).toBe('forbidden');
    expect(metricsAccess(env, undefined, undefined)).toBe('forbidden');
  });
});

describe('metrics service', () => {
  it('renders the Paarvix metrics in the Prometheus format', async () => {
    const m = new MetricsService();
    m.recordHttp('GET', '/api/dashboards/:id', 200, 0.02);
    await m.timeQuery('postgres', 'sql', async () => 1);
    await expect(m.timeQuery('mysql', 'builder', async () => { throw new Error('x'); })).rejects.toThrow('x');
    m.alertEvaluations.inc({ outcome: 'firing' });
    const text = await m.registry.metrics();
    expect(text).toContain('paarvix_http_requests_total{method="GET",route="/api/dashboards/:id",status="2xx"} 1');
    expect(text).toContain('paarvix_queries_total{connector="postgres",kind="sql",outcome="ok"} 1');
    expect(text).toContain('paarvix_queries_total{connector="mysql",kind="builder",outcome="error"} 1');
    expect(text).toContain('paarvix_alert_evaluations_total{outcome="firing"} 1');
    expect(text).toContain('process_cpu_user_seconds_total');
  });
});
