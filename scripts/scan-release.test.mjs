// Plants forbidden text in a throwaway repository and a tarball, and expects each piece to be found and none printed.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCAN = fileURLToPath(new URL('./scan-release.mjs', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'scan-release-test-'));
after(() => rmSync(work, { recursive: true, force: true }));

// Put together here, so this file holds none of the text the scan looks for.
const joined = (...parts) => parts.join('');
const PERSONAL_ADDRESS = joined('someone', '@', 'gmail.com');
const PRIVATE_TERM = 'Acme Widgets';
const SECRET = joined('ghp', '_', 'x7Kq2mVb9TzR4wYc6NsJ8dLf3GhP5aQe1UoZ');
const PLANTED = [
	['secret', SECRET],
	['link to a private repository', joined('https://github.com/letsopencals', '/', 'some-private-repo')],
	['link to a private repository', joined('pull request #1 from letsopencals', '/', 'some-private-repo')],
	['link to a private repository', joined('https://raw.githubusercontent.com/letsopencals', '/', 'some-private-repo/main/x')],
	['link to a private repository', joined('https://api.github.com/repos/letsopencals', '/', 'some-private-repo')],
	['link to a private repository', joined('https://codecov.io/gh/letsopencals', '/', 'some-private-repo')],
	['reference to an internal document', joined('see the hand', 'book')],
	['internal host', joined('https://api.dev', '.opencals.com')],
	['private network address', joined('10.', '1.2.3')],
	['AWS ARN', joined('arn', ':aws:iam::x:role/deploy')],
	['AWS account id', joined('123456', '789012')],
	['AWS account id', joined('123456', '789012', '.dkr.ecr.eu-west-2.example')],
	['AWS account id', joined('assets-', '123456', '789012', '-eu-west-2')],
	...['oca', 'occ', 'ocr', 'odc', 'odt', 'oc_secret', 'ik', 'spk', 'whsec'].map((prefix) => ['Opencals credential', joined(prefix, '_a1b2c3d4e5f6a7b8c9d0')]),
	...['sk', 'sfk', 'spk'].map((prefix) => ['Opencals credential', joined(prefix, '_', 'a1b2c3d4'.repeat(4), '.c2VjcmV0dmFsdWVoZXJl')]),
	['S3 bucket', joined('s3', '://some-bucket/key')],
	['S3 bucket', joined('https://some-bucket.s3', '.eu-west-2.amazonaws.com/key')],
	['S3 bucket', joined('https://s3', '.eu-west-2.amazonaws.com/some-bucket')],
	['S3 bucket', joined('https://s3', '.amazonaws.com/some-bucket')],
	['local path', joined('/Us', 'ers/someone/project')],
	['local path', joined('/Us', 'ers/Anna/project')],
	['local path', joined('C:', '\\Us', 'ers\\anna\\project')],
	['local path', joined('C:', '\\\\Us', 'ers\\\\anna\\\\project')],
	['email address', PERSONAL_ADDRESS],
	['email address', joined('noreply', '@', 'github.com')],
	['decision or finding number', joined('decision', ' 12')],
	['internal id', joined('AB', '-12')],
	['private term', PRIVATE_TERM],
];

function repository(name) {
	const dir = join(work, name);
	mkdirSync(dir);
	const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
	git('init', '--quiet', '-b', 'main');
	git('config', 'user.name', 'Example');
	git('config', 'user.email', 'example@users.noreply.github.com');
	const commit = (file, text, message = 'Change a file') => {
		writeFileSync(join(dir, file), text);
		git('add', '-A');
		git('commit', '--quiet', '-m', message);
	};
	return { dir, git, commit };
}

function tarball(name, text) {
	const folder = join(work, `${name}-src`);
	mkdirSync(join(folder, 'package'), { recursive: true });
	writeFileSync(join(folder, 'package/index.js'), text);
	const file = join(work, `${name}.tgz`);
	execFileSync('tar', ['-czf', file, '-C', folder, 'package']);
	return file;
}

function scan(dir, file, { env = {}, flags = [] } = {}) {
	const terms = join(work, 'terms.txt');
	writeFileSync(terms, '# terms\nacme widgets # a comment\ncaf\u00e9 bleu\n');
	const { status, stdout, stderr } = spawnSync(process.execPath, [SCAN, ...flags, file], {
		cwd: dir,
		encoding: 'utf8',
		env: { ...process.env, RELEASE_DENYLIST_FILE: terms, ...env },
	});
	return { status, output: stdout + stderr };
}

const CLEAN = 'export const url = "https://user@app.opencals.com"; // SHA-256, UTF-8, letsopencals/cli\n' +
	'// 0.123456789012, 2f1c9f0e-5f0b-4c57-9d5e-123456789012, C:\\\\Users, https://s3.amazonaws.com\n' +
	'// @letsopencals/anything, oca_token, sk_your_key_id.your_secret, oc_client_a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6\n';

test('passes clean files, history and tarballs', () => {
	const { dir, commit } = repository('clean');
	commit('index.js', CLEAN);

	const { status, output } = scan(dir, tarball('clean', CLEAN));
	assert.equal(status, 0, output);
});

for (const [index, [kind, text]] of PLANTED.entries()) {
	const label = kind === 'secret' ? 'secret: github-pat' : kind;

	test(`finds a planted ${kind} (${index}) in a file, in a deleted version and in a tarball`, () => {
		const { dir, commit } = repository(`planted-${index}`);
		commit('kept.js', `\n// ${text}\n`);
		commit('deleted.js', `\n\n// once more ${text}\n`);
		commit('deleted.js', CLEAN);

		const { status, output } = scan(dir, tarball(`planted-${index}`, `// ${text}\n`));
		const lines = output.split('\n').filter((line) => line.endsWith(label));

		assert.equal(status, 1);
		assert.ok(lines.some((line) => line.startsWith('files kept.js:2 ')), output);
		assert.ok(lines.some((line) => /^history .*:3 /.test(line)), output);
		assert.ok(lines.some((line) => line.startsWith(`planted-${index}.tgz package/index.js:1 `)), output);
		assert.ok(!output.toLowerCase().includes(text.toLowerCase()), 'the text itself is not printed');
	});
}

test("passes anyone's address as an author, but not ours or a private term", () => {
	const { dir, git, commit } = repository('people');
	git('config', 'user.email', PERSONAL_ADDRESS);
	commit('index.js', CLEAN);
	const passed = scan(dir, tarball('people', CLEAN));
	assert.equal(passed.status, 0, passed.output);

	git('config', 'user.name', PRIVATE_TERM);
	git('config', 'user.email', joined('someone', '@', 'opencals.com'));
	git('commit', '--quiet', '--amend', '--reset-author', '--no-edit');
	const { status, output } = scan(dir, tarball('people-2', CLEAN));
	assert.equal(status, 1);
	assert.match(output, /history people:\d+ {2}company email address/);
	assert.match(output, /history people:\d+ {2}private term/);
});

test('finds an address, a term and a secret in the messages of commits and tags', () => {
	const { dir, git, commit } = repository('messages');
	commit('index.js', CLEAN, `Change a file\n\n${PERSONAL_ADDRESS} ${PRIVATE_TERM}\n${SECRET}`);
	git('tag', '-a', 'v1', '-m', `First version\n\n${SECRET}`);
	commit('index.js', `${CLEAN}\n`);

	const { status, output } = scan(dir, tarball('messages', CLEAN));
	assert.equal(status, 1);
	assert.match(output, /^history commits:\d+ {2}email address$/m);
	assert.match(output, /^history commits:\d+ {2}private term$/m);
	assert.match(output, /^history commits:\d+ {2}secret: github-pat$/m);
	assert.match(output, /^history tags:\d+ {2}secret: github-pat$/m);
	assert.ok(!output.includes(SECRET));
});

test('fails on a gitleaks ignore file, which could hide a secret', () => {
	const { dir, commit } = repository('ignore-file');
	commit('.gitleaksignore', 'anything\n');

	const { status, output } = scan(dir, tarball('ignore-file', CLEAN));
	assert.equal(status, 1);
	assert.match(output, /^files \.gitleaksignore:1 {2}gitleaks ignore file$/m);
	assert.match(output, /^history \.gitleaksignore:1 {2}gitleaks ignore file$/m);
});

test('finds a secret in the history of a file marked as binary', () => {
	const { dir, commit } = repository('attributes');
	commit('.gitattributes', '*.js -diff\n');
	commit('index.js', SECRET);
	commit('index.js', CLEAN);

	assert.match(scan(dir, tarball('attributes', CLEAN)).output, /^history index\.js:1 \(\w+\) {2}secret: github-pat$/m);
});

test('reads a lockfile without the rules for addresses and ids, in the files and the history', () => {
	const { dir, commit } = repository('lockfile');
	commit('package-lock.json', `${PERSONAL_ADDRESS}\n${joined('sha512-x/AB', '-12')} ${joined(' AB', '-12')}\n`);
	const passed = scan(dir, tarball('lockfile', CLEAN));
	assert.equal(passed.status, 0, passed.output);

	commit('package-lock.json', joined('https://github.com/letsopencals', '/', 'some-private-repo'));
	const { output } = scan(dir, tarball('lockfile-2', CLEAN));
	assert.match(output, /^files package-lock\.json:1 {2}link to a private repository$/m);
	assert.match(output, /^history blob \w+:1 {2}link to a private repository$/m);
});

test('finds a term with an accent however the accent is written', () => {
	const { dir, commit } = repository('accents');
	commit('index.js', 'Cafe\u0301 Bleu\n');
	assert.match(scan(dir, tarball('accents', CLEAN)).output, /^files index\.js:1 {2}private term$/m);
});

test('finds an account id in the name of a remote branch', () => {
	const { dir, git, commit } = repository('remote');
	commit('index.js', CLEAN);
	git('update-ref', `refs/remotes/origin/for-${joined('123456', '789012')}`, 'HEAD');
	assert.match(scan(dir, tarball('remote', CLEAN)).output, /^history refs:\d+ {2}AWS account id$/m);
});

test('stops in a shallow clone', () => {
	const { dir, commit } = repository('full');
	commit('index.js', CLEAN);
	commit('index.js', `${CLEAN}\n`);
	const shallow = join(work, 'shallow');
	execFileSync('git', ['clone', '--quiet', '--depth', '1', `file://${dir}`, shallow], { stdio: 'pipe' });

	const { status, output } = scan(shallow, tarball('shallow', CLEAN));
	assert.notEqual(status, 0);
	assert.match(output, /This clone is shallow/);
});

test("passes GitHub's own merge commit, and nothing that only looks like one", () => {
	const { dir, git, commit } = repository('merge');
	commit('index.js', CLEAN);
	const committer = { GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: joined('noreply', '@', 'github.com') };
	const merge = (message) =>
		execFileSync('git', ['commit', '--quiet', '--allow-empty', '-m', message], {
			cwd: dir,
			stdio: 'pipe',
			env: { ...process.env, ...committer },
		});

	merge(joined('Merge pull request #1 from letsopencals', '/', 'fix/some-branch\n\nFix something'));
	merge(joined('Bump a package\n\nSigned-off-by: dependabot[bot] <support', '@', 'github.com>'));
	assert.equal(scan(dir, tarball('merge', CLEAN)).status, 0, scan(dir, tarball('merge-output', CLEAN)).output);

	merge(joined('Merge pull request #2 from letsopencals', '/', 'some-branch and more'));
	assert.equal(scan(dir, tarball('merge-2', CLEAN)).status, 1);
	git('reset', '--quiet', '--hard', 'HEAD~1');
	assert.equal(scan(dir, tarball('merge-3', CLEAN)).status, 0);
});

test('finds the old path of a file that was renamed or deleted', () => {
	const { dir, git, commit } = repository('paths');
	commit('Acme Widgets.md', CLEAN);
	git('mv', 'Acme Widgets.md', 'notes.md');
	commit('index.js', CLEAN, 'Rename a file');

	const { status, output } = scan(dir, tarball('paths', CLEAN));
	assert.equal(status, 1);
	assert.match(output, /^history file names:\d+ {2}private term$/m);
	assert.ok(!output.includes(PRIVATE_TERM));
});

test('fails without the private terms where they are required', () => {
	const { dir, commit } = repository('no-terms');
	commit('index.js', CLEAN);
	const file = tarball('no-terms', CLEAN);
	const empty = join(work, 'empty.txt');
	writeFileSync(empty, '# nothing yet\n\n');
	const required = (path) => scan(dir, file, { env: { RELEASE_DENYLIST_FILE: path }, flags: ['--require-terms'] });

	assert.equal(scan(dir, file, { env: { RELEASE_DENYLIST_FILE: '' } }).status, 0);
	assert.equal(scan(dir, file, { flags: ['--require-terms'] }).status, 0);
	assert.notEqual(required('').status, 0);
	assert.match(required('').output, /RELEASE_DENYLIST_FILE is not set/);
	assert.notEqual(required(empty).status, 0);
	assert.match(required(empty).output, /RELEASE_DENYLIST_FILE holds no terms/);
});

test('fails when gitleaks is missing instead of passing', () => {
	const { dir, commit } = repository('no-gitleaks');
	commit('index.js', CLEAN);
	const { status } = spawnSync(process.execPath, [SCAN, tarball('clean-3', CLEAN)], { cwd: dir, env: { PATH: '/usr/bin:/bin' } });
	assert.notEqual(status, 0);
});
