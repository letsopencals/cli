/** Text that must not be published, by kind. Repositories, hosts and addresses that are public are listed here too. */
const PUBLIC_REPOSITORIES = 'app-bridge|admin-sdk|cli';
const PUBLIC_EMAIL_DOMAINS = 'users\\.noreply\\.github\\.com|example\\.(?:com|org|net)';
/** Standards and algorithms written like an internal id. */
const STANDARD_NAMES = 'SHA|UTF|AES|ISO|RFC|RSA|HMAC|HS|ES|RS|P|CVE|GHSA|MD|BCP|TLS|HTTP|ISC|BSD|MIT|L?GPL|MPL|CC|BY';

export const DENYLIST = [
	{ kind: 'link to a private repository', pattern: new RegExp(`letsopencals/(?!(?:${PUBLIC_REPOSITORIES})(?![\\w-]))[\\w.-]+`, 'i') },
	{ kind: 'reference to an internal document', pattern: /hand(?:book)|internal[-]docs|\bfeatures\/[\w-]+\/[A-Z]/i },
	{ kind: 'internal host', pattern: /(?:\bdev|\bstaging|\bdemo)\.opencals\.|\b[\w-]+\.internal\b|\.compute\.amazonaws\.|\.elb\.amazonaws\./i },
	{ kind: 'private network address', pattern: /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/ },
	{ kind: 'AWS ARN', pattern: /\barn:aws[\w-]*:/ },
	{ kind: 'AWS account id', pattern: /(?<![\w.-])\d{12}(?![\w.-])/ },
	{ kind: 'S3 bucket', pattern: /\bs3:\/\/[\w.-]|[\w-]\.s3[.-][\w.-]*amazonaws/ },
	{ kind: 'local path', pattern: /\/(?:Users|home)\/[a-z][\w.-]*\// },
	{
		// `//user@host` is the user part of a URL, not an address.
		kind: 'email address',
		pattern: new RegExp(`(?<![\\w.+/-])[\\w.+-]+@(?!(?:${PUBLIC_EMAIL_DOMAINS})\\b)[a-z\\d-]+(?:\\.[a-z\\d-]+)*\\.[a-z]{2,}\\b`, 'i'),
	},
	{ kind: 'decision or finding number', pattern: /\b(?:decision|finding)s?\s+#?\d+|§\s?\d/i },
	{
		kind: 'internal id',
		pattern: new RegExp(`(?<![\\w/+=.-])(?!(?:${STANDARD_NAMES})-)[A-Z]{1,4}\\d?-\\d{1,3}(?![\\w/+=-])`),
	},
];
