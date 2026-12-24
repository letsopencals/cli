#!/usr/bin/env node
import { runCli } from './cli';
import { COMMANDS } from './commands/index';

// `opencals --help | head -1` closes the pipe early; that is no reason for a stack trace.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
	if (error.code !== 'EPIPE') throw error;
});

process.exitCode = await runCli(
	{
		args: process.argv.slice(2),
		environment: process.env,
		stdin: process.stdin,
		stdout: process.stdout,
		stderr: process.stderr,
	},
	COMMANDS,
);
