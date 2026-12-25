// A process that runs programs the way `opencals app dev` does, for tests that interrupt it.
//   node dev-host.js <mode> <folder> <fake-tree.mjs> <words for the tree>...
import { Output } from '../../src/core/output';
import { runUntilStopped } from '../../src/dev/run-until-stopped';

const [mode, folder = '', tree = '', ...words] = process.argv.slice(2);
const output = new Output(process.stdout, process.stderr, false);

try {
	await runUntilStopped(output, async (programs) => {
		for (const name of ['server', 'tunnel']) {
			programs.start({
				name: `The ${name}`,
				label: name,
				program: process.execPath,
				args: [tree, folder, name, ...words],
				folder,
				environment: process.env,
				onLine: () => undefined,
			});
		}
		process.stdin.once('data', () => {
			if (mode === 'crash') throw new Error('nobody catches this');
			process.exit(7);
		});
	});
	output.message('stopped by the person');
} catch (error) {
	output.message(...`failed: ${(error as Error).message}`.split('\n'));
	process.exitCode = 1;
}
process.stdin.destroy();
