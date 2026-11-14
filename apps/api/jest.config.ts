/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { Config } from 'jest';

const config: Config = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },
  collectCoverageFrom: [
    '**/*.ts',
    // Wiring and HTTP shells: the logic they call is what is measured.
    '!**/*.module.ts',
    '!**/main.ts',
    '!**/*.controller.ts',
    '!**/*.dto.ts',
    '!**/*-worker.ts',
    '!generated/**',
  ],
  coverageReporters: ['text', 'text-summary', 'lcov'],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',
};

export default config;
