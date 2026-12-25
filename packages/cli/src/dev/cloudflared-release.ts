import { CliError } from '../core/cli-error';

export const CLOUDFLARED_VERSION = '2026.12.2';

const RELEASE = `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}`;

export interface CloudflaredBuild {
	address: string;
	/** SHA-256 of what is downloaded, as GitHub lists it for the release. */
	downloadHash: string;
	/** SHA-256 of the program: the download itself, or the one file in the archive. */
	programHash: string;
	isArchive: boolean;
}

/** The program's hash was taken from the archive with the hash beside it. */
const BUILDS: Readonly<Record<string, CloudflaredBuild>> = {
	'darwin-arm64': archive(
		'cloudflared-darwin-arm64.tgz',
		'9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3',
		'fc141a98e7ea45a691b9c5b72fde614b1e5f17bf4ae3e499084a8da6d6595082',
	),
	'darwin-x64': archive(
		'cloudflared-darwin-amd64.tgz',
		'f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97',
		'9baf2bba0c2d8e7cf4e78e7a452cd69a045d4c02d4b46e2267d2bb8e5230bbe7',
	),
	'linux-arm64': program(
		'cloudflared-linux-arm64',
		'4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947',
	),
	'linux-x64': program(
		'cloudflared-linux-amd64',
		'758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2',
	),
	'win32-x64': program(
		'cloudflared-windows-amd64.exe',
		'6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264',
	),
};

export function cloudflaredBuild(platform: string, architecture: string): CloudflaredBuild {
	const build = BUILDS[`${platform}-${architecture}`];
	if (build) return build;

	throw new CliError(
		'tunnel_not_supported',
		`The CLI has no tunnel program for this system (${platform} ${architecture}). Run a tunnel of your own and give its address with --tunnel-url.`,
	);
}

function archive(file: string, downloadHash: string, programHash: string): CloudflaredBuild {
	return { address: `${RELEASE}/${file}`, downloadHash, programHash, isArchive: true };
}

function program(file: string, hash: string): CloudflaredBuild {
	return { address: `${RELEASE}/${file}`, downloadHash: hash, programHash: hash, isArchive: false };
}
