/** The environment for programs the CLI starts. They have no use for the deploy token. */
export function childEnvironment(): NodeJS.ProcessEnv {
	const { OPENCALS_DEPLOY_TOKEN: _token, ...environment } = process.env;

	return environment;
}
