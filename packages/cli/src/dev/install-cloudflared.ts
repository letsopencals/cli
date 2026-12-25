import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, open, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { CliError } from '../core/cli-error';
import type { Output } from '../core/output';
import { CLOUDFLARED_VERSION, type CloudflaredBuild } from './cloudflared-release';
import { downloadFromGitHub } from './download';
import { openPrivateFolder } from './private-folder';

const OWNER_ONLY_PROGRAM = 0o700;
const MAX_UNPACKED_BYTES = 200_000_000;

export interface CloudflaredInstall {
	build: CloudflaredBuild;
	/** The CLI's own folder for it. */
	folder: string;
	output: Output;
	stop: AbortSignal;
}

/**
 * The path of a cloudflared that was checked just now, downloaded first when there is none. Only bytes with the hash
 * that is built into the CLI are ever written down, so a failed or changed download leaves nothing behind.
 */
export async function installCloudflared({ build, folder, output, stop }: CloudflaredInstall): Promise<string> {
	await openPrivateFolder(folder);
	const path = join(folder, `${CLOUDFLARED_VERSION}-${basename(build.address, '.tgz')}`);
	if (await isGenuine(path, build)) return path;

	const program = await downloadProgram(build, output, stop);
	stop.throwIfAborted();
	await putInPlace(path, program, build);

	return path;
}

async function downloadProgram(build: CloudflaredBuild, output: Output, stop: AbortSignal): Promise<Buffer> {
	const quarters = quarterProgress(output);
	const download = await output.step(
		{
			doing: 'Downloading the tunnel program, once',
			plain: `Downloading cloudflared ${CLOUDFLARED_VERSION} from GitHub, once, for the tunnel.`,
			done: 'Downloaded the tunnel program',
		},
		(step) =>
			downloadFromGitHub(build.address, {
				stop,
				onProgress(received, total) {
					if (output.isRich) step.progress(total ? received / total : 0);
					else quarters(received, total);
				},
			}),
	);
	assertHash(download, build.downloadHash);
	if (!build.isArchive) return download;

	const program = onlyFileIn(await promisify(gunzip)(download, { maxOutputLength: MAX_UNPACKED_BYTES }));
	assertHash(program, build.programHash);

	return program;
}

/** One line for each quarter, which also reads well in a log. */
function quarterProgress(output: Output): (received: number, total: number | undefined) => void {
	let shown = 0;

	return (received, total) => {
		const quarters = total ? Math.floor((received / total) * 4) : 0;
		if (quarters <= shown) return;

		shown = quarters;
		output.message(`Downloaded ${Math.min(quarters * 25, 100)}%`);
	};
}

/** The archive has a known hash and holds one file, so its first header is all there is to read. */
function onlyFileIn(tar: Buffer): Buffer {
	const HEADER_BYTES = 512;
	const size = Number.parseInt(tar.toString('latin1', 124, 135), 8);

	return tar.subarray(HEADER_BYTES, HEADER_BYTES + size);
}

function assertHash(content: Buffer, expected: string): void {
	if (createHash('sha256').update(content).digest('hex') === expected) return;

	throw new CliError(
		'download_changed',
		"The downloaded tunnel program is not the one the CLI knows, so it wasn't kept or run. Try again. If this happens again, something between this computer and GitHub changes downloads; run a tunnel of your own and give its address with --tunnel-url.",
	);
}

/** Moved into place as a whole: another CLI may be starting it, or putting it there, at the same moment. */
async function putInPlace(path: string, program: Buffer, build: CloudflaredBuild): Promise<void> {
	const temporaryPath = `${path}.${randomBytes(6).toString('hex')}.tmp`;

	try {
		const file = await open(temporaryPath, 'wx', OWNER_ONLY_PROGRAM);
		try {
			await file.writeFile(program);
			await file.sync();
		} finally {
			await file.close();
		}
		await rename(temporaryPath, path);
	} catch (error) {
		await rm(temporaryPath, { force: true });
		// Windows doesn't replace a program that runs. Then another CLI was faster, with the same one.
		if (!(await isGenuine(path, build))) throw error;
	}
}

async function isGenuine(path: string, build: CloudflaredBuild): Promise<boolean> {
	const stats = await lstat(path).catch(() => undefined);
	if (!stats?.isFile()) return false;

	const hash = createHash('sha256');
	for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);

	return hash.digest('hex') === build.programHash;
}
