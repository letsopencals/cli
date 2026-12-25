#!/usr/bin/env node
import { runCli } from './cli';
import { COMMANDS } from './commands/index';

// `opencals --help | head -1` closes the pipe early, and a closed terminal takes its streams along. Neither is a reason
// to stop halfway.
const STREAM_IS_GONE = new Set(['EPIPE', 'EIO']);
for (const stream of [process.stdout, process.stderr]) {
	stream.on('error', (error: NodeJS.ErrnoException) => {
		if (!STREAM_IS_GONE.has(error.code ?? '')) throw error;
	});
}

process.exitCode = await runCli(
	{
		args: process.argv.slice(2),
		environment: process.env,
		stdin: process.stdin,
		stdout: process.stdout,
		stderr: process.stderr,
		platform: process.platform,
	},
	COMMANDS,
);
