// Copies the app template that `opencals app init` starts from into packages/cli/template, from a commit of its own
// repository, and changes what only makes sense in that repository.
//   npm run sync:template -- <checkout of the template> [commit]    (default: origin/main)
// Every change names the text it replaces. When that text is different in the new commit, this fails and says which: look
// at the new text, then update the replacement here.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The template repository's own scan, CI and contributing files. */
const LEFT_OUT = [
	/^\.github\//,
	/^(?:CONTRIBUTING|SECURITY)\.md$/,
	/^scripts\/(?:denylist|gitleaks|history|scan-release|scan-release\.test)\.mjs$/,
	/^scripts\/use-local-packages\.sh$/,
];
const LEFT_OUT_SCRIPTS = ['scan:release', 'scan:files', 'scan:before-release', 'test:scan'];

/** npm leaves a .gitignore out of a package, so it ships under another name. `opencals app init` gives it back. */
const RENAMED = { '.gitignore': '_gitignore' };

/** `opencals app init` replaces these texts, so each must be there once. */
const PLACEHOLDERS = {
	'opencals.server.ts': "export const APP_HANDLE = 'my-app';",
	'package.json': '"name": "opencals-app-template"',
};

/** Sections of the README, by heading: the hash of the text that is replaced, and the file with the new one. */
const README_SECTIONS = [
	['## Before you start', '10d99b8c00110fd3', 'before-you-start.md'],
	['## Run it locally', '854caf94ebde294d', 'run-it-locally.md'],
	['#### Add a dashboard extension', 'a8f1164e893d8738', 'add-an-extension.md'],
	['## Deploy', 'ae1ffbefcea130df', 'deploy.md'],
	['## Contributing, security and license', 'ab01a7e0458eec4b', 'license.md'],
];

/** Shorter texts, by file. Each must be there once. */
const REPLACED_TEXTS = {
	'README.md': [
		[
			'# Opencals app template\n\nStart an app that runs inside the Opencals dashboard. This is a Next.js 16 app',
			'# Your Opencals app\n\nThis app runs inside the Opencals dashboard. It is a Next.js 16 app',
		],
		['This template shows each of those pieces once:', 'This app starts with one example of each of those pieces:'],
		[
			"`APP_BASE_URL` isn’t the address the dashboard opens. Set it to your tunnel’s address and restart the dev server.",
			"`APP_BASE_URL` isn’t the address the dashboard opens. Start the app with `opencals app dev`, which sets it to the tunnel’s address.",
		],
	],
	'AGENTS.md': [
		[
			'Everything else is the app’s own code.',
			'`opencals.app.toml` holds the app’s settings in Opencals: name, addresses, permissions and extensions. Check it with `opencals app validate` after a change. Never put a secret in it, and never run `opencals app deploy` without being asked: it changes the live app.\n\nEverything else is the app’s own code.',
		],
		[
			"Add the handle, target, title and path to the README's extensions table, so whoever sets up the app can declare it on the app's page in the organization (the app also needs the record's view key: `appointments.view`, `orders.view` or `customers.view`).",
			"Declare it in `opencals.app.toml` with its handle, target, title and path under `[[extensions]]`, and add it to the README's extensions table. The app also needs the record's view key in `permissions`: `appointments.view`, `orders.view` or `customers.view`.",
		],
	],
};

/** The template's files as `opencals app init` needs them, by path. */
export function templateFiles(checkout, commit, sections = README_SECTIONS, texts = REPLACED_TEXTS) {
	const git = (...args) => execFileSync('git', args, { cwd: checkout, maxBuffer: 1 << 28 });
	const files = new Map();

	for (const entry of git('ls-tree', '-r', '-z', commit).toString().split('\0').filter(Boolean)) {
		const [, mode, object, path] = /^(\d+) \w+ (\w+)\t(.+)$/s.exec(entry);
		if (LEFT_OUT.some((pattern) => pattern.test(path))) continue;
		if (mode !== '100644' && mode !== '100755') throw new Error(`${path} is neither a file nor a script`);
		files.set(path, git('cat-file', 'blob', object));
	}

	const change = (path, edit) => {
		if (!files.has(path)) throw new Error(`The template has no ${path}`);
		files.set(path, edit(files.get(path).toString()));
	};
	change('package.json', withoutRepositoryParts);
	for (const [heading, hash, file] of sections) {
		const text = readFileSync(new URL(`./template/${file}`, import.meta.url), 'utf8');
		change('README.md', (readme) => replaceSection(readme, heading, hash, text));
	}
	for (const [path, replacements] of Object.entries(texts)) {
		for (const [from, to] of replacements) change(path, (text) => replaceOnce(text, from, to, path));
	}
	for (const [path, text] of Object.entries(PLACEHOLDERS)) change(path, (content) => replaceOnce(content, text, text, path));

	assertNothingLeft(files);
	for (const [path, name] of Object.entries(RENAMED)) {
		files.set(name, files.get(path));
		files.delete(path);
	}

	return files;
}

function withoutRepositoryParts(text) {
	const { description: _description, license: _license, scripts, ...manifest } = JSON.parse(text);
	for (const name of LEFT_OUT_SCRIPTS) {
		if (!(name in scripts)) throw new Error(`package.json has no script ${name}`);
		delete scripts[name];
	}
	const { name, version, private: isPrivate, type, engines, ...rest } = manifest;

	return `${JSON.stringify({ name, version, private: isPrivate, type, engines, scripts, ...rest }, null, '\t')}\n`;
}

function replaceOnce(text, from, to, path) {
	if (text.split(from).length !== 2) throw new Error(`${path} doesn't have this text exactly once:\n${from}`);

	return text.replace(from, () => to);
}

/** A section goes up to the next heading of its level or above. Headings inside code blocks don't count. */
function replaceSection(markdown, heading, expectedHash, replacement) {
	const lines = markdown.split('\n');
	let isCode = false;
	const levels = lines.map((line) => {
		if (/^\s*```/.test(line)) isCode = !isCode;

		return isCode ? 0 : (/^(#+) /.exec(line)?.[1].length ?? 0);
	});
	const start = lines.findIndex((line, index) => line === heading && levels[index]);
	if (start < 0) throw new Error(`README.md has no section "${heading}"`);
	const next = levels.findIndex((level, index) => index > start && level && level <= levels[start]);
	const end = next < 0 ? lines.length : next;
	const hash = createHash('sha256').update(lines.slice(start, end).join('\n').trimEnd()).digest('hex').slice(0, 16);
	if (hash !== expectedHash) {
		throw new Error(`README.md: the section "${heading}" has changed. Update its replacement, then its hash to ${hash}`);
	}

	return [...lines.slice(0, start), replacement.trimEnd(), ...(next < 0 ? [''] : ['', ...lines.slice(end)])].join('\n');
}

/** No file may refer to one that was left out, and the secrets of `.env.local` must stay out of git. */
function assertNothingLeft(files) {
	for (const [path, content] of files) {
		const left = /CONTRIBUTING\.md|SECURITY\.md|scan:|use-local-packages/.exec(content.toString());
		if (left) throw new Error(`${path} still refers to ${left[0]}`);
	}
	const ignored = files.get('.gitignore')?.toString().split('\n') ?? [];
	if (!ignored.includes('.env*')) throw new Error("The template's .gitignore doesn't ignore .env*");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [checkout, ref = 'origin/main'] = process.argv.slice(2);
	if (!checkout) throw new Error('usage: node scripts/sync-template.mjs <checkout of the template> [commit]');
	const commit = execFileSync('git', ['rev-parse', `${ref}^{commit}`], { cwd: checkout, encoding: 'utf8' }).trim();
	const files = templateFiles(checkout, commit);
	const cli = fileURLToPath(new URL('../packages/cli/', import.meta.url));

	rmSync(join(cli, 'template'), { recursive: true, force: true });
	for (const [path, content] of files) {
		const target = join(cli, 'template', path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, content);
	}
	writeFileSync(join(cli, 'template-commit.txt'), `${commit}\n`);
	console.log(`${files.size} files from commit ${commit}`);
}
