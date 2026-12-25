// Runs the copy against a small repository, and expects it to fail when a text it replaces is different.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { templateFiles } from './sync-template.mjs';

const work = mkdtempSync(join(tmpdir(), 'sync-template-test-'));
after(() => rmSync(work, { recursive: true, force: true }));

const SECTION = '## Deploy\n\nThe old way.\n\n```bash\n# not a heading\n```\n\n### Below\n\nMore.';
const FILES = {
	'.gitignore': 'node_modules\n.env*\n',
	'.github/ci.yml': 'left out',
	'CONTRIBUTING.md': 'left out',
	'README.md': `# Title\n\nIntro.\n\n${SECTION}\n\n## Last\n\nEnd.\n`,
	'opencals.server.ts': "export const APP_HANDLE = 'my-app';\n",
	'package.json': JSON.stringify({
		name: 'opencals-app-template',
		version: '0.1.0',
		private: true,
		description: 'The template',
		license: 'MIT',
		type: 'module',
		engines: { node: '>=20' },
		scripts: { dev: 'next dev', 'scan:release': '', 'scan:files': '', 'scan:before-release': '', 'test:scan': '' },
	}),
};
const HASH = createHash('sha256').update(SECTION).digest('hex').slice(0, 16);
const SECTIONS = [['## Deploy', HASH, 'license.md']];
const TEXTS = { 'README.md': [['Intro.', 'Yours.']] };

let count = 0;
function copy(changes = {}, texts = TEXTS) {
	const checkout = join(work, String((count += 1)));
	for (const [path, text] of Object.entries({ ...FILES, ...changes })) {
		mkdirSync(dirname(join(checkout, path)), { recursive: true });
		writeFileSync(join(checkout, path), text);
	}
	const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim();
	git('init', '-q');
	git('add', '-A', '-f');
	git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'Files');
	// Only what was committed counts.
	writeFileSync(join(checkout, 'README.md'), 'changed since');

	return templateFiles(checkout, git('rev-parse', 'HEAD'), SECTIONS, texts);
}

test('copies the commit, without what belongs to its repository', () => {
	const files = copy();

	assert.deepEqual([...files.keys()].sort(), ['README.md', '_gitignore', 'opencals.server.ts', 'package.json']);
	assert.match(files.get('README.md').toString(), /^# Title\n\nYours\.\n\n## License\n\n[^#]+\n\n## Last\n\nEnd\.\n$/);
	const { scripts, description, license } = JSON.parse(files.get('package.json').toString());
	assert.deepEqual([scripts, description, license], [{ dev: 'next dev' }, undefined, undefined]);
});

for (const [title, changes, message] of [
	['a replaced section', { 'README.md': FILES['README.md'].replace('old way', 'new way') }, /"## Deploy" has changed/],
	['a replaced section’s heading', { 'README.md': '# Title\n\nIntro.\n' }, /no section "## Deploy"/],
	['a replaced text', { 'README.md': FILES['README.md'].replace('Intro.', 'Hello.') }, /exactly once/],
	['a text that is there twice', { 'README.md': `${FILES['README.md']}\nIntro.\n` }, /exactly once/],
	['the place of the handle', { 'opencals.server.ts': "export const APP_HANDLE = 'app';\n" }, /APP_HANDLE/],
	['a reference to a file that is left out', { 'AGENTS.md': 'See CONTRIBUTING.md' }, /AGENTS\.md still refers to/],
	['a .gitignore that lets secrets through', { '.gitignore': 'node_modules\n' }, /doesn't ignore \.env\*/],
]) {
	test(`fails for ${title}`, () => assert.throws(() => copy(changes), message));
}
