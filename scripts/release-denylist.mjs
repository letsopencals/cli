/**
 * Text that must not be published, by kind. Repositories, hosts and addresses that are public are listed here too.
 * package-lock.json holds hashes and other people's notices, so rules with `skipInLockfile` don't read it.
 */
const PUBLIC_REPOSITORIES = 'app-bridge|admin-sdk|cli|opencals-app-template';
const PUBLIC_EMAIL_DOMAINS = 'users\\.noreply\\.github\\.com|example\\.(?:com|org|net)';
/** Standards and algorithms written like an internal id. */
const STANDARD_NAMES = 'SHA|UTF|AES|ISO|RFC|RSA|HMAC|HS|ES|RS|P|CVE|GHSA|MD|BCP|TLS|HTTP|ISC|BSD|MIT|L?GPL|MPL|CC|BY';

/** What GitHub itself writes into the merge commit of a pull request: a branch name. */
const MERGE_LINE = '^Merge pull request #\\d+ from ';
/** Dependabot signs its commits off with this public address. */
const GITHUB_SUPPORT = 'support@github\\.com(?![\\w-]|\\.\\w)';
const UUID_START = '[\\da-f]{8}-(?:[\\da-f]{4}-){3}';

export const DENYLIST = [
	{
		// Admin and storefront keys are `<prefix><hex id>.<secret>`; Stripe's keys, which start the same, are for gitleaks.
		kind: 'Opencals credential',
		pattern: /\b(?:(?:oca|occ|ocr|odc|odt|oc_secret|ik|spk|whsec)_(?!not-a-real-)[\w-]{16,}|(?:sk|sfk)_[\da-f]{16,}\.[\w+/=-]{16,})/,
	},
	{ kind: 'link to a private repository', pattern: new RegExp(`(?<!@)(?<!${MERGE_LINE}(?=letsopencals/[\\w./-]+$))letsopencals/(?!(?:${PUBLIC_REPOSITORIES})(?![\\w-]))[\\w.-]+`, 'i') },
	{ kind: 'reference to an internal document', pattern: /hand(?:book)|internal[-]docs|\bfeatures\/[\w-]+\/[A-Z]/i },
	{ kind: 'internal host', pattern: /(?:\bdev|\bstaging|\bdemo)\.opencals\.|\b[\w-]+\.internal\b|\.compute\.amazonaws\.|\.elb\.amazonaws\./i },
	{ kind: 'private network address', pattern: /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/ },
	{ kind: 'AWS ARN', pattern: /\barn:aws[\w-]*:/ },
	{ kind: 'AWS account id', pattern: new RegExp(`(?<![A-Za-z\\d]|\\d\\.|${UUID_START})\\d{12}(?![A-Za-z\\d])`, 'i') },
	{ kind: 'S3 bucket', pattern: /\bs3:\/\/[\w.-]|[\w-]\.s3[.-][\w.-]*amazonaws|\bs3[.-](?:[\w-]+\.)*amazonaws\.com(?:\.cn)?\/\w/ },
	{ kind: 'local path', pattern: /\/(?:Users|home)\/[A-Za-z][\w.-]*\/|\b[A-Za-z]:[\\/]+Users[\\/]+\w/ },
	{
		// `//user@host` is the user part of a URL, not an address.
		kind: 'email address',
		skipInLockfile: true,
		pattern: new RegExp(`(?<![\\w.+/-])(?!${GITHUB_SUPPORT})[\\w.+-]+@(?!(?:${PUBLIC_EMAIL_DOMAINS})\\b)[a-z\\d-]+(?:\\.[a-z\\d-]+)*\\.[a-z]{2,}\\b`, 'i'),
	},
	{ kind: 'decision or finding number', skipInLockfile: true, pattern: /\b(?:decision|finding)s?\s+#?\d+|§\s?\d/i },
	{
		kind: 'internal id',
		skipInLockfile: true,
		pattern: new RegExp(`(?<![\\w/+=.-])(?!(?:${STANDARD_NAMES})-)[A-Z]{1,4}\\d?-\\d{1,3}(?![\\w/+=-])`),
	},
];

/** For authors and committers. Anyone's address may be there, except one of ours. */
export const PEOPLE_DENYLIST = [{ kind: 'company email address', pattern: /@(?:[\w-]+\.)*opencals\.com\b/i }];
