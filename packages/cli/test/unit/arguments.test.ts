import { describe, expect, it } from 'vitest';
import { parseInvocation } from '../../src/core/arguments';
import type { Command } from '../../src/core/command';
import { runCli } from '../../src/cli';

const command = (
	words: string[],
	options: Command['options'] = {},
	positionals?: Command['positionals'],
): Command => ({
	words,
	options,
	positionals,
	summary: `Runs ${words.join(' ')}`,
	run: async (_context, values, given) => ({
		json: { ran: words.join(' ') },
		lines: [`${words.join(' ')} ${values.message ?? given.join()}`],
	}),
});

const COMMANDS = [
	command(['login']),
	command(['app', 'deploy'], { message: { type: 'string', summary: 'Why' } }),
	command(['app', 'diff']),
	command(['app', 'init'], {}, [{ name: 'dir', summary: 'Where', isOptional: true }]),
	command(['app', 'rollback'], {}, [{ name: 'number', summary: 'Which version' }]),
];

async function run(...args: string[]) {
	const printed = { stdout: '', stderr: '' };
	const stream = (name: keyof typeof printed) =>
		({ write: (text: string) => (printed[name] += text) }) as unknown as NodeJS.WriteStream;
	const exitCode = await runCli(
		{
			args,
			environment: {},
			platform: process.platform,
			stdin: {} as NodeJS.ReadStream,
			stdout: stream('stdout'),
			stderr: stream('stderr'),
		},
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

	it('gives a command the words it declares', async () => {
		expect((await run('app', 'init', 'my app')).stdout).toBe('app init my app\n');
		expect((await run('app', 'rollback', '--', '-1')).stdout).toBe('app rollback -1\n');
		expect((await run('app', 'init')).exitCode).toBe(0);
	});

	it('shows them in the help', async () => {
		expect((await run('app', 'init', '--help')).stdout).toMatch(/^Usage: opencals app init \[dir\]/);
		expect((await run('app', 'rollback', '--help')).stdout).toMatch(/^Usage: opencals app rollback <number>/);
	});

	it.each([
		[['nothing'], 'There is no command "nothing"'],
		[['app'], '"opencals app" needs a command'],
		[['app', 'nothing'], 'There is no command "app nothing"'],
		[['login', 'extra'], 'opencals login doesn\'t take "extra"'],
		[['app', 'init', 'one', 'two'], 'opencals app init doesn\'t take "two"'],
		[['app', 'rollback'], 'opencals app rollback needs <number>'],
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
