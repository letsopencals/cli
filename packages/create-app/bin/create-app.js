#!/usr/bin/env node
// `npm create @opencals/app my-app` is `opencals app init my-app`, with the CLI of the same version.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const manifest = '@opencals/cli/package.json';
const entry = join(require.resolve(manifest), '..', require(manifest).bin.opencals);

process.argv.splice(2, 0, 'app', 'init');
await import(pathToFileURL(entry).href);
