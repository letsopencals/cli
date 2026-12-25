import { ApiClient } from '../api/api-client';
import { CliError } from '../core/cli-error';
import type { CommandContext } from '../core/command';
import { hasDeployToken, requireCredential, type CredentialSource } from '../credentials/credential';
import { systemLoginStore } from '../credentials/system-login-store';

/** Opencals, as the person or the CI job running the command. */
export interface ApiSession {
	api: ApiClient;
	/** `environment` is a deploy token: it reads, compares and deploys one app, and nothing else. */
	source: CredentialSource;
}

export async function openSession(context: CommandContext): Promise<ApiSession> {
	const { server, environment, output } = context;
	const credential = await requireCredential(context, systemLoginStore(environment));

	return { api: new ApiClient(server.origin, output, credential), source: credential.source };
}

/** For commands a deploy token can't do. Says so before any request. */
export async function openLoginSession(context: CommandContext, commandName: string): Promise<ApiSession> {
	if (hasDeployToken(context.environment)) {
		throw new CliError(
			'login_required',
			`${commandName} needs a person's login, and OPENCALS_DEPLOY_TOKEN is set. Unset it, then run opencals login.`,
		);
	}

	return openSession(context);
}
