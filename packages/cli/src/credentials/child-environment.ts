const DEPLOY_TOKEN = 'OPENCALS_DEPLOY_TOKEN';

/** The environment for programs the CLI starts. They have no use for the deploy token. */
export function childEnvironment(): NodeJS.ProcessEnv {
	// Windows finds the same variable under any case, so it is taken out in any case.
	return Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== DEPLOY_TOKEN));
}
