import { defineConfig } from 'tsdown';

// One output file per source file, so what is published reads like the source.
export default defineConfig({
	entry: ['src/opencals.ts'],
	unbundle: true,
	format: 'esm',
	fixedExtension: false,
	platform: 'node',
	target: 'node20',
	dts: false,
});
