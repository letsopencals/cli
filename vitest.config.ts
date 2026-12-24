import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		projects: [
			{
				test: {
					name: 'cli',
					root: 'packages/cli',
					environment: 'node',
					include: ['test/**/*.test.ts'],
					testTimeout: 20_000,
				},
			},
		],
	},
});
