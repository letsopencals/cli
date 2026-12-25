// Checks the packages as a stranger gets them: packs a fresh clone of the last commit, inspects the tarballs, installs
// them in an empty folder and runs the end-to-end tests against that copy, on this Node and on the oldest supported one.
//   npm run check:tarballs
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OLDEST_NODE = '20';
/** Only what the published packages are meant to hold, by the start of their tarball's name. */
const EXPECTED_FILES = {
	'opencals-cli-': /^(package\.json|README\.md|LICENSE|dist\/.+\.js|schema\/opencals\.app\.schema\.json|template\/.+)$/,
	'opencals-create-app-': /^(package\.json|README\.md|LICENSE|bin\/create-app\.js)$/,
};
/** npm drops or renames files with these names, so the template has them under another one. */
const TEMPLATE_FILES = ['template/_gitignore', 'template/.env.example', 'template/package.json'];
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

	return Object.entries(EXPECTED_FILES).map(([prefix, expected]) => {
		const tarball = tarballs.find((file) => file.startsWith(prefix));
		if (!tarball) throw new Error(`no tarball ${prefix} in ${tarballs}`);

		return { tarball: join(work, 'tarballs', tarball), expected };
	});
}

function inspect({ tarball, expected }) {
	step(`Inspect ${basename(tarball)}`);
	const files = run('tar', ['-tzf', basename(tarball)], { cwd: join(work, 'tarballs') })
		.trim()
		.split(/\r?\n/)
		.map((file) => file.replace(/^package\//, ''));
	const unexpected = files.filter((file) => !expected.test(file));
	check(unexpected.length === 0, `${files.length} files, none unexpected ${unexpected}`);
	const isCli = files.some((file) => file.startsWith('template/'));
	for (const required of ['README.md', 'LICENSE', ...(isCli ? TEMPLATE_FILES : [])]) check(files.includes(required), `has ${required}`);

	run('npx', ['publint', 'run', tarball, '--strict'], { cwd: repo });
	console.log('  ok: publint');
}

function install(tarballs) {
	step('Install them in an empty folder');
	const project = join(work, 'project');
	mkdirSync(project);
	writeFileSync(join(project, 'package.json'), '{"private":true}');
	run('npm', ['install', '--silent', '--no-audit', '--no-fund', ...tarballs], { cwd: project });

	const folder = join(project, 'node_modules/@opencals');
	const manifestOf = (name) => JSON.parse(readFileSync(join(folder, name, 'package.json'), 'utf8'));
	const { version, dependencies, scripts = {} } = manifestOf('cli');
	const installed = readdirSync(join(project, 'node_modules')).filter((name) => !name.startsWith('.'));
	const versions = Object.entries(dependencies).join();
	check(
		/^smol-toml,\d+\.\d+\.\d+$/.test(versions) && installed.sort().join() === '@opencals,smol-toml',
		`it brings only ${versions}`,
	);
	check(manifestOf('create-app').dependencies['@opencals/cli'] === version, 'create-app runs this version of the CLI');
	check(!INSTALL_SCRIPTS.some((name) => name in scripts), 'it runs nothing on install');
	check(
		run('npx', ['--no-install', 'opencals', '--version'], { cwd: project }).trim() === version,
		`opencals ${version} runs`,
	);

	return { cli: join(folder, 'cli/dist/opencals.js'), createApp: join(folder, 'create-app/bin/create-app.js') };
}

function testOn(node, { cli, createApp }) {
	const version = run(node, ['--version']).trim();
	step(`Run the end-to-end tests on Node ${version}`);
	const output = run('npx', ['vitest', 'run', 'test/e2e'], {
		cwd: repo,
		env: {
			...process.env,
			OPENCALS_CLI_ENTRY: cli,
			OPENCALS_CREATE_APP_ENTRY: createApp,
			OPENCALS_CLI_NODE: node,
			NO_COLOR: '1',
		},
	});
	console.log(`  ok: ${/Tests .*/.exec(output)?.[0]}`);
}

function oldestNode() {
	return run('npx', ['-y', `node@${OLDEST_NODE}`, '-p', 'process.execPath'], { cwd: work }).trim();
}

try {
	const packed = packFreshClone();
	packed.forEach(inspect);
	const entries = install(packed.map(({ tarball }) => tarball));
	testOn(process.execPath, entries);
	testOn(oldestNode(), entries);
	console.log('\nThe tarballs are good.');
} finally {
	rmSync(work, { recursive: true, force: true });
}
