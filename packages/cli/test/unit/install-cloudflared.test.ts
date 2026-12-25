import { createHash } from 'node:crypto';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Output } from '../../src/core/output';
import { cloudflaredBuild, type CloudflaredBuild } from '../../src/dev/cloudflared-release';
import { installCloudflared } from '../../src/dev/install-cloudflared';
import { FakeGitHub, redirectsTo, sends, sendsInChunks, type Answer } from '../support/fake-github';
import { TestOutput } from '../support/test-output';

const RELEASE = 'https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-test';
const STORAGE = 'https://release-assets.githubusercontent.com/file?signature=x';
const PROGRAM = Buffer.from('the program\n'.repeat(50_000));
const ARCHIVE = gzipSync(tarOf('cloudflared', PROGRAM));
const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex');

const PLAIN: CloudflaredBuild = {
	address: RELEASE,
	downloadHash: sha256(PROGRAM),
	programHash: sha256(PROGRAM),
	isArchive: false,
};
const PACKED: CloudflaredBuild = {
	address: `${RELEASE}.tgz`,
	downloadHash: sha256(ARCHIVE),
	programHash: sha256(PROGRAM),
	isArchive: true,
};

function tarOf(name: string, content: Buffer): Buffer {
	const header = Buffer.alloc(512);
	header.write(name, 0);
	header.write('0000755\0', 100);
	header.write(`${content.length.toString(8).padStart(11, '0')}\0`, 124);
	header.write('ustar\0', 257);

	return Buffer.concat([header, content, Buffer.alloc(1024 + ((512 - (content.length % 512)) % 512))]);
}

describe('installCloudflared', () => {
	let parent: string;
	let folder: string;
	let output: TestOutput;
	let gitHub: FakeGitHub;
	let stop: AbortController;

	beforeEach(() => {
		parent = mkdtempSync(join(tmpdir(), 'cloudflared-'));
		folder = join(parent, 'opencals-cli');
		output = new TestOutput();
		stop = new AbortController();
	});
	afterEach(() => {
		gitHub.stop();
		vi.useRealTimers();
		rmSync(parent, { recursive: true, force: true });
	});

	const install = (build = PLAIN) => installCloudflared({ build, folder, output, stop: stop.signal });
	const answering = async (answers: Record<string, Answer>) => (gitHub = await FakeGitHub.start(answers));
	const expectNothingKept = () => expect(existsSync(folder) ? readdirSync(folder) : []).toEqual([]);

	it.each([
		['program', PLAIN, PROGRAM],
		['archive', PACKED, ARCHIVE],
	])('downloads a %s once, and shows how far it is', async (_kind, build, content) => {
		await answering({ [build.address]: redirectsTo(STORAGE), [STORAGE]: sends(content) });
		const path = await install(build);

		expect(readFileSync(path).equals(PROGRAM)).toBe(true);
		expect(readdirSync(folder)).toHaveLength(1);
		expect(output.lines[0]).toBe('Downloading cloudflared 2026.12.2 from GitHub, once, for the tunnel.');
		expect(output.lines.at(-1)).toBe('Downloaded 100%');

		expect(await install(build)).toBe(path);
		expect(gitHub.asked).toEqual([build.address, STORAGE]);
	});

	it.each([
		['with a bar when the size is known', sends(PROGRAM), true],
		['without one when it is not', sendsInChunks(PROGRAM), false],
	])('shows a loader in a terminal, %s', async (_, answer, hasBar) => {
		await answering({ [RELEASE]: answer });
		const terminal = { write: () => undefined };
		const look = { isRich: true, hasColor: false, hasOldSigns: false };
		const rich = new Output(terminal, terminal, false, { stdout: look, stderr: look });
		const parts: number[] = [];
		vi.spyOn(rich, 'step').mockImplementation((_words, work) => work({ progress: (part) => void parts.push(part) }));
		await installCloudflared({ build: PLAIN, folder, output: rich, stop: stop.signal });

		expect(parts.length > 0).toBe(hasBar);
		expect(parts.every((part) => part > 0)).toBe(true);
	});

	it.skipIf(process.platform === 'win32')('is for its owner only, and can be run', async () => {
		await answering({ [RELEASE]: sends(PROGRAM) });

		expect(statSync(await install()).mode & 0o777).toBe(0o700);
		expect(statSync(folder).mode & 0o777).toBe(0o700);
	});

	it('checks it before each run, and downloads it again when it was changed', async () => {
		await answering({ [RELEASE]: sends(PROGRAM) });
		const path = await install();
		const changed = Buffer.from(PROGRAM);
		changed[1000] = 0;
		writeFileSync(path, changed);

		expect(await install()).toBe(path);
		expect(readFileSync(path).equals(PROGRAM)).toBe(true);
		expect(gitHub.asked).toHaveLength(2);
	});

	it.skipIf(process.platform === 'win32')('replaces a link, and leaves what it points to alone', async () => {
		await answering({ [RELEASE]: sends(PROGRAM) });
		const path = await install();
		const target = join(parent, 'target');
		writeFileSync(target, PROGRAM);
		rmSync(path);
		symlinkSync(target, path);
		await install();

		expect(gitHub.asked).toHaveLength(2);
		expect(statSync(target).mode & 0o100).toBe(0);
	});

	it.skipIf(process.platform === 'win32')('refuses a folder that others can write to', async () => {
		await answering({ [RELEASE]: sends(PROGRAM) });
		mkdirSync(folder);
		chmodSync(folder, 0o777);

		await expect(install()).rejects.toMatchObject({ code: 'folder_not_private' });
		expect(gitHub.asked).toEqual([]);
	});

	it('works for several at the same time', async () => {
		await answering({ [RELEASE]: sends(PROGRAM) });
		const paths = await Promise.all(Array.from({ length: 5 }, () => install()));

		expect(new Set(paths).size).toBe(1);
		expect(readFileSync(paths[0] ?? '').equals(PROGRAM)).toBe(true);
		expect(readdirSync(folder)).toHaveLength(1);
	});

	it.each([
		['another program', PLAIN, Buffer.from('something else')],
		['another archive', PACKED, gzipSync(tarOf('cloudflared', Buffer.from('something else')))],
	])('keeps nothing of %s', async (_what, build, content) => {
		await answering({ [build.address]: sends(content) });

		await expect(install(build)).rejects.toMatchObject({ code: 'download_changed' });
		expectNothingKept();
	});

	it('keeps nothing when the archive holds another program than the CLI knows', async () => {
		await answering({ [PACKED.address]: sends(ARCHIVE) });

		await expect(install({ ...PACKED, programHash: sha256(Buffer.from('other')) })).rejects.toMatchObject({
			code: 'download_changed',
		});
		expectNothingKept();
	});

	it.each([
		'https://example.com/file',
		'http://github.com/file',
		'https://github.com.example.com/file',
		'https://githubusercontent.com.example.com/file',
		'https://notgithubusercontent.com/file',
		'https://github.com:8443/file',
		'file:///etc/hosts',
	])('doesn’t follow a redirect to %s', async (location) => {
		await answering({ [RELEASE]: redirectsTo(location), [location]: sends(PROGRAM) });

		await expect(install()).rejects.toMatchObject({
			code: 'download_failed',
			message: expect.stringContaining('not GitHub'),
		});
		expect(gitHub.asked).toEqual([RELEASE]);
		expectNothingKept();
	});

	it('gives up on redirects without an end', async () => {
		await answering({ [RELEASE]: redirectsTo(RELEASE) });

		await expect(install()).rejects.toThrow('too many redirects');
	});

	it.each<[string, Answer, string]>([
		['an error', (_, response) => response.writeHead(503).end(), 'the answer was 503'],
		[
			'half a file',
			(_, response) => {
				response.writeHead(200, { 'content-length': PROGRAM.length });
				response.write(PROGRAM.subarray(0, 100_000), () => response.destroy());
			},
			"couldn't be downloaded",
		],
	])('says so after %s', async (_what, answer, reason) => {
		await answering({ [RELEASE]: answer });

		await expect(install()).rejects.toMatchObject({
			code: 'download_failed',
			message: expect.stringContaining(reason),
		});
		expectNothingKept();
	});

	it('stops reading a file that is too large', async () => {
		let sent = 0;
		await answering({
			[RELEASE]: (_, response) => {
				const chunk = Buffer.alloc(1_000_000);
				const more = () => {
					while (!response.destroyed && response.write(chunk)) sent += chunk.length;
				};
				response.on('drain', more);
				more();
			},
		});

		await expect(install()).rejects.toThrow('larger than it can be');
		expect(sent).toBeLessThan(150_000_000);
		expectNothingKept();
	});

	it('gives up when nothing arrives anymore', async () => {
		let hasStarted = false;
		await answering({
			[RELEASE]: (_, response) => {
				response.writeHead(200).write('a beginning');
				hasStarted = true;
			},
		});
		const { setTimeout } = globalThis;
		const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) =>
			setTimeout(callback, delay === 30_000 ? 500 : delay)) as typeof setTimeout);

		await expect(install()).rejects.toThrow('nothing arrived for 30 seconds');
		expect(hasStarted).toBe(true);
		spy.mockRestore();
	});

	it('ends the download when it is stopped, and keeps nothing', async () => {
		await answering({
			[RELEASE]: (_, response) => {
				response.writeHead(200).write('a beginning');
				setTimeout(() => stop.abort(), 50);
			},
		});

		await expect(install()).rejects.toMatchObject({ name: 'AbortError' });
		expectNothingKept();
	});
});

describe('cloudflaredBuild', () => {
	it.each([
		['darwin', 'arm64', 'cloudflared-darwin-arm64.tgz'],
		['darwin', 'x64', 'cloudflared-darwin-amd64.tgz'],
		['linux', 'arm64', 'cloudflared-linux-arm64'],
		['linux', 'x64', 'cloudflared-linux-amd64'],
		['win32', 'x64', 'cloudflared-windows-amd64.exe'],
	])('knows the one for %s %s', (platform, architecture, file) => {
		const { address, downloadHash, programHash, isArchive } = cloudflaredBuild(platform, architecture);

		expect(address).toBe(`https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/${file}`);
		expect(downloadHash).toMatch(/^[0-9a-f]{64}$/);
		expect(programHash === downloadHash).toBe(!isArchive);
	});

	it.each([
		['freebsd', 'x64'],
		['linux', 'arm'],
		['win32', 'arm64'],
	])('names the way out on %s %s', (platform, architecture) => {
		expect(() => cloudflaredBuild(platform, architecture)).toThrow(/--tunnel-url/);
	});
});
