import { describe, expect, it } from 'vitest';
import { parseInvocation } from '../../src/core/arguments';
import type { Command } from '../../src/core/command';
import { runCli } from '../../src/cli';

const command = (words: string[], options: Command['options'] = {}): Command => ({
	words,
	options,
	summary: `Runs ${words.join(' ')}`,
	run: async (_context, values) => ({
		json: { ran: words.join(' ') },
		lines: [`${words.join(' ')} ${values.message}`],
	}),
});

const COMMANDS = [
	command(['login']),
	command(['app', 'deploy'], { message: { type: 'string', summary: 'Why' } }),
	command(['app', 'diff']),
];

async function run(...args: string[]) {
	const printed = { stdout: '', stderr: '' };
	const stream = (name: keyof typeof printed) =>
		({ write: (text: string) => (printed[name] += text) }) as unknown as NodeJS.WriteStream;
	const exitCode = await runCli(
		{ args, environment: {}, stdin: {} as NodeJS.ReadStream, stdout: stream('stdout'), stderr: stream('stderr') },
		COMMANDS,
	);

	return { exitCode, ...printed };
}

describe('commands', () => {
	it('finds a command of several words, with options anywhere', () => {
		const { command, options } = parseInvocation(['--json', 'app', '--message', 'login', 'deploy'], COMMANDS);

		expect(command?.words).toEqual(['app', 'deploy']);
		expect(options).toMatchObject({ json: true, message: 'login' });
	});

	it('runs it with its options', async () => {
		expect(await run('app', 'deploy', '--message', 'New address')).toEqual({
			exitCode: 0,
			stdout: 'app deploy New address\n',
			stderr: '',
		});
	});

	it('shows the help of the CLI, a group and a command', async () => {
		expect((await run()).stdout).toContain('opencals login ');
		expect((await run('--help')).stdout).toContain('opencals app deploy ');
		const group = await run('app', '--help');
		expect(group.stdout).toContain('opencals app diff ');
		expect(group.stdout).not.toContain('opencals login ');
		expect((await run('app', 'deploy', '-h')).stdout).toContain('--message');
	});

	it.each([
		[['nothing'], 'There is no command "nothing"'],
		[['app'], '"opencals app" needs a command'],
		[['app', 'nothing'], 'There is no command "app nothing"'],
		[['login', 'extra'], 'opencals login doesn\'t take "extra"'],
		[['login', '--message', 'x'], 'There is no option --message here'],
		[['login', '--server'], 'The value of --server is missing'],
		[['login', '--json=yes'], 'The value of --json is missing or not allowed'],
	])('refuses %j with exit code 2', async (args, message) => {
		const { exitCode, stdout, stderr } = await run(...args);

		expect(exitCode).toBe(2);
		expect(stderr).toContain(message);
		expect(stdout).toBe('');
	});

	it('answers wrong usage as JSON too', async () => {
		const { exitCode, stdout } = await run('login', '--wrong', '--json');

		expect(exitCode).toBe(2);
		expect(JSON.parse(stdout)).toMatchObject({ error: { code: 'wrong_usage' } });
	});
});
