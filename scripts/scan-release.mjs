// Looks for secrets and private references in everything a release makes public: the tracked files, the whole
// history with its authors and messages, and the unpacked tarballs. Prints place and kind, never the text found.
//   node scripts/scan-release.mjs [--require-terms] [tarball...]    (without tarballs, packs the packages first)
// RELEASE_DENYLIST_FILE: a file kept outside the repository with more terms, one per line, found in any case. `#` starts a
//   comment.
// --require-terms: fail without that file instead of going on with the built-in list.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DENYLIST, PEOPLE_DENYLIST } from './release-denylist.mjs';

const args = process.argv.slice(2);
const termsRequired = args.includes('--require-terms');
const root = git(['rev-parse', '--show-toplevel'], process.cwd()).trim();
const work = mkdtempSync(join(tmpdir(), 'scan-release-'));

function git(args, cwd = root) {
	return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 30 });
}

function privateTerms() {
	const file = process.env.RELEASE_DENYLIST_FILE;
	if (!file && termsRequired) throw new Error('RELEASE_DENYLIST_FILE is not set');
	if (!file) {
		console.log('note: RELEASE_DENYLIST_FILE is not set, so only the built-in list is used');
		return [];
	}
	const terms = readFileSync(file, 'utf8').split('\n').map((line) => line.split('#')[0].trim().normalize('NFC')).filter(Boolean);
	if (terms.length === 0) throw new Error('RELEASE_DENYLIST_FILE holds no terms');
	return terms.map((term) => ({
		kind: 'private term',
		pattern: new RegExp(`(?<![a-z\\d])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z\\d])`, 'i'),
	}));
}

const terms = privateTerms();

/** A letter with an accent can be written in two ways: normalized, both match the same term. */
function denylistFindings(place, text, denylist = DENYLIST) {
	const rules = [...denylist, ...terms];
	return text.normalize('NFC').split('\n').flatMap((line, index) =>
		rules.filter(({ pattern }) => pattern.test(line)).map(({ kind }) => `${place}:${index + 1}  ${kind}`),
	);
}

const LOCKFILE_DENYLIST = DENYLIST.filter(({ skipInLockfile }) => !skipInLockfile);
const denylistFor = (file) => (basename(file) === 'package-lock.json' ? LOCKFILE_DENYLIST : DENYLIST);

function filesUnder(dir) {
	return readdirSync(dir, { recursive: true }).map(String).filter((file) => lstatSync(join(dir, file)).isFile());
}

function scanFolder(label, dir) {
	const files = filesUnder(dir);
	return [
		...files.flatMap((file) => denylistFindings(`${label} ${file}`, readFileSync(join(dir, file), 'utf8'), denylistFor(file))),
		...denylistFindings(`${label} file names`, files.join('\n')),
		...gitleaks(label, ['dir', dir], dir),
	];
}

/** Every version and path of every file, and every commit's and tag's author and message. */
function scanHistory() {
	if (git(['rev-parse', '--is-shallow-repository']).trim() === 'true') {
		throw new Error('This clone is shallow. Run `git fetch --unshallow` first, so the whole history is scanned');
	}
	const objects = git(['rev-list', '--objects', '--all']);
	const blobs = execFileSync('git', ['cat-file', '--batch-check=%(objecttype) %(objectname) %(rest)'], { cwd: root, input: objects, encoding: 'utf8', maxBuffer: 1 << 30 })
		.split('\n')
		.filter((line) => line.startsWith('blob '))
		.map((line) => /^blob (\S+) ?(.*)$/.exec(line).slice(1));
	const people = git(['log', '--all', '--format=%h %an <%ae> %cn <%ce>']) + git(['for-each-ref', '--format=%(taggername) %(taggeremail)', 'refs/tags']);
	const paths = git(['-c', 'log.showRoot=true', 'log', '--all', '-m', '--no-renames', '--name-only', '-z', '--format=']);
	const refs = git(['for-each-ref', '--format=%(refname)', 'refs/tags', 'refs/heads', 'refs/remotes']);
	const messages = {
		commits: git(['log', '--all', '--format=%h%n%B']),
		tags: git(['for-each-ref', '--format=%(refname)%0a%(contents)', 'refs/tags']),
	};

	return [
		...blobs.flatMap(([blob, file]) => denylistFindings(`history blob ${blob.slice(0, 12)}`, git(['cat-file', 'blob', blob]), denylistFor(file))),
		...denylistFindings('history file names', [...new Set(paths.split('\0'))].join('\n')),
		...denylistFindings('history people', people, PEOPLE_DENYLIST),
		...denylistFindings('history refs', refs),
		...Object.entries(messages).flatMap(([name, text]) => denylistFindings(`history ${name}`, text)),
		// `--text`: a .gitattributes file can't pass a text off as binary, which has no patch to read.
		...gitleaks('history', ['git', root, '--log-opts=--all -m --text'], root),
		...gitleaks('history', ['dir', writeMessages(messages)], join(work, 'messages')),
	];
}

/** gitleaks reads patches only, so the messages are scanned as files. */
function writeMessages(messages) {
	const folder = join(work, 'messages');
	mkdirSync(folder);
	for (const [name, text] of Object.entries(messages)) writeFileSync(join(folder, name), text);
	return folder;
}

/**
 * Runs gitleaks with its own rules only: no config or inline comment in the scanned files counts. It always reads the
 * ignore file of the folder it scans, so that file is a finding itself.
 */
function gitleaks(label, target, base) {
	const config = join(work, 'gitleaks.toml');
	const ignore = join(work, 'no-ignore');
	const report = join(work, 'report.json');
	writeFileSync(config, '[extend]\nuseDefault = true\n');
	mkdirSync(ignore, { recursive: true });
	rmSync(report, { force: true });

	const result = spawnSync(
		'gitleaks',
		[...target, '--no-banner', '--redact', '--ignore-gitleaks-allow', '--log-level=error', '--exit-code=0',
			`--config=${config}`, `--gitleaks-ignore-path=${ignore}`, '--report-format=json', `--report-path=${report}`],
		{ encoding: 'utf8' },
	);
	if (result.error || result.status !== 0 || !existsSync(report)) {
		throw new Error(`gitleaks could not run: ${result.error?.message ?? result.stderr}`);
	}
	const ignoreFile = existsSync(join(base, '.gitleaksignore')) ? [`${label} .gitleaksignore:1  gitleaks ignore file`] : [];
	const secrets = JSON.parse(readFileSync(report, 'utf8')).map(({ File, StartLine, RuleID, Commit }) => {
		const file = File.startsWith('/') ? relative(base, File) : File;
		return `${label} ${file}:${StartLine}${Commit ? ` (${Commit.slice(0, 12)})` : ''}  secret: ${RuleID}`;
	});
	return [...ignoreFile, ...secrets];
}

/** A copy of the tracked files as they are on disk. */
function trackedFiles() {
	const copy = join(work, 'files');
	mkdirSync(copy);
	for (const file of git(['ls-files', '-z']).split('\0').filter(Boolean)) {
		if (!existsSync(join(root, file))) continue;
		mkdirSync(dirname(join(copy, file)), { recursive: true });
		cpSync(join(root, file), join(copy, file));
	}
	return copy;
}

function tarballs() {
	const given = args.filter((arg) => arg !== '--require-terms');
	if (given.length > 0) return given;
	const folder = join(work, 'tarballs');
	execFileSync(process.execPath, [fileURLToPath(new URL('./pack.mjs', import.meta.url)), folder], { stdio: ['ignore', 'ignore', 'inherit'] });
	return readdirSync(folder).map((file) => join(folder, file));
}

function scanTarball(tarball) {
	const folder = join(work, 'unpacked', basename(tarball));
	mkdirSync(folder, { recursive: true });
	execFileSync('tar', ['-xzf', tarball, '-C', folder]);
	return scanFolder(basename(tarball), folder);
}

try {
	const packed = tarballs();
	const findings = [...scanFolder('files', trackedFiles()), ...scanHistory(), ...packed.flatMap(scanTarball)];

	if (findings.length > 0) {
		console.error(findings.join('\n'));
		console.error(`\n${findings.length} findings. The text itself is not shown.`);
		process.exitCode = 1;
	} else {
		console.log(`Nothing found in the files, the history and ${packed.length} tarballs.`);
	}
} finally {
	rmSync(work, { recursive: true, force: true });
}
