// Checks the CLI as a stranger gets it: packs a fresh clone of the last commit, inspects the tarball, installs it in an
// empty folder and runs the end-to-end tests against that copy, on this Node and on the oldest supported one.
//   npm run check:tarballs
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OLDEST_NODE = '20';
const EXPECTED_FILE = /^(package\.json|README\.md|LICENSE|dist\/.+\.js)$/;
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare'];
/** npm and npx are scripts on Windows, which only a shell can start. */
const needsShell = (command) => process.platform === 'win32' && ['npm', 'npx'].includes(command);

const work = realpathSync(mkdtempSync(join(tmpdir(), 'check-tarballs-')));
const repo = join(work, 'repo');

/** Runs a command and returns its output, which is printed only when the command fails. */
function run(command, args, options = {}) {
	try {
		return execFileSync(command, args, {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'inherit'],
			shell: needsShell(command),
			...options,
		});
	} catch (error) {
		console.error(error.stdout);
		throw error;
	}
}

function step(title) {
	console.log(`\n${title}`);
}

function check(condition, message) {
	if (!condition) throw new Error(message);
	console.log(`  ok: ${message}`);
}

function packFreshClone() {
	step('Pack a fresh clone');
	if (run('git', ['status', '--porcelain'], { cwd: ROOT })) {
		console.log('  note: the working tree has changes; only the last commit is checked');
	}
	run('git', ['clone', '--quiet', ROOT, repo]);
	run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: repo });
	run(process.execPath, ['scripts/pack.mjs', join(work, 'tarballs')], { cwd: repo });

	const tarballs = readdirSync(join(work, 'tarballs'));
	const tarball = tarballs.find((file) => file.startsWith('opencals-cli-'));
	if (!tarball) throw new Error(`no tarball of the CLI in ${tarballs}`);

	return join(work, 'tarballs', tarball);
}

function inspect(tarball) {
	step(`Inspect ${basename(tarball)}`);
	const files = run('tar', ['-tzf', basename(tarball)], { cwd: join(work, 'tarballs') })
		.trim()
		.split(/\r?\n/)
		.map((file) => file.replace(/^package\//, ''));
	const unexpected = files.filter((file) => !EXPECTED_FILE.test(file));
	check(unexpected.length === 0, `${files.length} files, none unexpected ${unexpected}`);
	for (const required of ['README.md', 'LICENSE']) check(files.includes(required), `has ${required}`);

	run('npx', ['publint', 'run', tarball, '--strict'], { cwd: repo });
	console.log('  ok: publint');
}

function install(tarball) {
	step('Install it in an empty folder');
	const project = join(work, 'project');
	mkdirSync(project);
	writeFileSync(join(project, 'package.json'), '{"private":true}');
	run('npm', ['install', '--silent', '--no-audit', '--no-fund', tarball], { cwd: project });

	const folder = join(project, 'node_modules/@opencals/cli');
	const { version, dependencies = {}, scripts = {} } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
	const installed = readdirSync(join(project, 'node_modules')).filter((name) => !name.startsWith('.'));
	check(Object.keys(dependencies).length === 0 && installed.join() === '@opencals', 'it brings no other package');
	check(!INSTALL_SCRIPTS.some((name) => name in scripts), 'it runs nothing on install');
	check(
		run('npx', ['--no-install', 'opencals', '--version'], { cwd: project }).trim() === version,
		`opencals ${version} runs`,
	);

	return join(folder, 'dist/opencals.js');
}

function testOn(node, entry) {
	const version = run(node, ['--version']).trim();
	step(`Run the end-to-end tests on Node ${version}`);
	const output = run('npx', ['vitest', 'run', 'test/e2e'], {
		cwd: repo,
		env: { ...process.env, OPENCALS_CLI_ENTRY: entry, OPENCALS_CLI_NODE: node, NO_COLOR: '1' },
	});
	console.log(`  ok: ${/Tests .*/.exec(output)?.[0]}`);
}

function oldestNode() {
	return run('npx', ['-y', `node@${OLDEST_NODE}`, '-p', 'process.execPath'], { cwd: work }).trim();
}

try {
	const tarball = packFreshClone();
	inspect(tarball);
	const entry = install(tarball);
	testOn(process.execPath, entry);
	testOn(oldestNode(), entry);
	console.log('\nThe tarball is good.');
} finally {
	rmSync(work, { recursive: true, force: true });
}
