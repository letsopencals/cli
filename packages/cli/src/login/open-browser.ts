import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { findSystemProgram } from '../core/system-program';
import { childEnvironment } from '../credentials/child-environment';

interface Opener {
	program: string;
	args: string[];
}

/** Opens the address in the person's browser. `onFailure` runs when that is known not to have worked. */
export function openBrowser(address: string, onFailure: () => void): void {
	const opener = openerFor(process.platform, address);
	if (!opener) return onFailure();

	const child = spawn(opener.program, opener.args, { env: childEnvironment(), stdio: 'ignore', detached: true });
	child.on('error', onFailure);
	child.on('exit', (exitCode) => {
		if (exitCode) onFailure();
	});
	child.unref();
}

function openerFor(platform: NodeJS.Platform, address: string): Opener | undefined {
	if (platform === 'darwin') return { program: '/usr/bin/open', args: [address] };
	if (platform === 'win32') {
		const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');

		// `start` belongs to cmd.exe, which would read the & in the address as the end of the command.
		return { program: join(system, 'rundll32.exe'), args: ['url.dll,FileProtocolHandler', address] };
	}

	const hasScreen = process.env.DISPLAY || process.env.WAYLAND_DISPLAY;
	const program = hasScreen && findSystemProgram('xdg-open');

	return program ? { program, args: [address] } : undefined;
}
