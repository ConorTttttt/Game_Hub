#!/usr/bin/env node
// Builds services/realtime-helper and puts the binary into resources/bins, where
// the installers take it from. Needs cargo. A development hub does not need this:
// it finds the binary in services/realtime-helper/target.

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { realtimeHelperName, realtimeHelperTarget } from './realtime-helper-build.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CRATE = join(ROOT, 'services', 'realtime-helper');
const BINS = join(ROOT, 'resources', 'bins');

const run = (command, args) => execFileSync(command, args, { cwd: CRATE, stdio: 'inherit' });

const target = realtimeHelperTarget(process.platform, process.arch);
if (target) run('rustup', ['target', 'add', target]);
run('cargo', ['build', '--release', '--locked', ...(target ? ['--target', target] : [])]);

const name = realtimeHelperName(process.platform);
mkdirSync(BINS, { recursive: true });
copyFileSync(join(CRATE, 'target', target ?? '', 'release', name), join(BINS, name));
console.log(`✓ built ${join(BINS, name)}`);
