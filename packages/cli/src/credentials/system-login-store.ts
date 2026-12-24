import { systemKeychain } from './keychain';
import { LoginFiles, loginFolder } from './login-file';
import { LoginStore } from './login-store';

/** The logins of the person running the CLI. */
export function systemLoginStore(environment: NodeJS.ProcessEnv): LoginStore {
	return new LoginStore(systemKeychain(process.platform), new LoginFiles(loginFolder(process.platform, environment)));
}
