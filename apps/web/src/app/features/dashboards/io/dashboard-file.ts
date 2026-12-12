/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { DashboardDocument } from '@paarvix/shared';
import { download, fileName } from '../../../core/export/export';

/** Saves an exported dashboard file. Export notes (warnings) are for the screen, not the file. */
export function downloadDashboardFile(doc: DashboardDocument & { warnings?: string[] }, title: string) {
  const { warnings: _w, ...file } = doc;
  const blob = new Blob([JSON.stringify(file, null, 2) + '\n'], { type: 'application/json' });
  download(blob, fileName(title, 'paarvix.json'));
}

/** Saves a dashboard file exported as YAML. */
export function downloadDashboardYaml(text: string, title: string) {
  download(new Blob([text], { type: 'application/yaml' }), fileName(title, 'paarvix.yaml'));
}
