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
const PLANTED = {
	secret: joined('ghp', '_', 'x7Kq2mVb9TzR4wYc6NsJ8dLf3GhP5aQe1UoZ'),
	'link to a private repository': joined('https://github.com/letsopencals', '/', 'some-private-repo'),
	'reference to an internal document': joined('see the hand', 'book'),
	'internal host': joined('https://api.dev', '.opencals.com'),
	'private network address': joined('10.', '1.2.3'),
	'AWS ARN': joined('arn', ':aws:iam::x:role/deploy'),
	'AWS account id': joined('123456', '789012'),
	'S3 bucket': joined('s3', '://some-bucket/key'),
	'local path': joined('/Us', 'ers/someone/project'),
	'email address': joined('someone', '@', 'gmail.com'),
	'decision or finding number': joined('decision', ' 12'),
	'internal id': joined('AB', '-12'),
	'private term': 'Acme Widgets',
};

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

function scan(dir, file) {
	const terms = join(work, 'terms.txt');
	writeFileSync(terms, '# terms\nacme widgets\n');
	const { status, stdout, stderr } = spawnSync(process.execPath, [SCAN, file], {
		cwd: dir,
		encoding: 'utf8',
		env: { ...process.env, RELEASE_DENYLIST_FILE: terms },
	});
	return { status, output: stdout + stderr };
}

const CLEAN = 'export const url = "https://user@app.opencals.com"; // SHA-256, UTF-8, letsopencals/cli\n';

test('passes clean files, history and tarballs', () => {
	const { dir, commit } = repository('clean');
	commit('index.js', CLEAN);

	const { status, output } = scan(dir, tarball('clean', CLEAN));
	assert.equal(status, 0, output);
});

for (const [kind, text] of Object.entries(PLANTED)) {
	const label = kind === 'secret' ? 'secret: github-pat' : kind;

	test(`finds a planted ${kind} in a file, in a deleted version and in a tarball`, () => {
		const { dir, commit } = repository(`planted-${kind.replaceAll(' ', '-')}`);
		commit('kept.js', `\n// ${text}\n`);
		commit('deleted.js', `\n\n// once more ${text}\n`);
		commit('deleted.js', CLEAN);

		const { status, output } = scan(dir, tarball('planted', `// ${text}\n`));
		const lines = output.split('\n').filter((line) => line.endsWith(label));

		assert.equal(status, 1);
		assert.ok(lines.some((line) => line.startsWith('files kept.js:2 ')), output);
		assert.ok(lines.some((line) => /^history .*:3 /.test(line)), output);
		assert.ok(lines.some((line) => line.startsWith('planted.tgz package/index.js:1 ')), output);
		assert.ok(!output.toLowerCase().includes(text.toLowerCase()), 'the text itself is not printed');
	});
}

test('finds a personal address in a commit and a term in its message, whatever an ignore file says', () => {
	const { dir, git, commit } = repository('commits');
	git('config', 'user.email', PLANTED['email address']);
	commit('.gitleaksignore', 'anything\n', PLANTED['private term']);

	const { status, output } = scan(dir, tarball('clean-2', CLEAN));
	assert.equal(status, 1);
	assert.match(output, /history commits:\d+ {2}email address/);
	assert.match(output, /history commits:\d+ {2}private term/);
});

test('fails when gitleaks is missing instead of passing', () => {
	const { dir, commit } = repository('no-gitleaks');
	commit('index.js', CLEAN);
	const { status } = spawnSync(process.execPath, [SCAN, tarball('clean-3', CLEAN)], { cwd: dir, env: { PATH: '/usr/bin:/bin' } });
	assert.notEqual(status, 0);
});
