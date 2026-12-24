import { describe, expect, it } from 'vitest';
import { chooseDashboard, chooseServer } from '../../src/core/server';

const PRODUCTION = 'https://api.opencals.com';

describe('chooseServer', () => {
	it('takes the option, then the environment, then production', () => {
		const environment = { OPENCALS_SERVER: 'https://b.example.com' };

		expect(chooseServer('https://a.example.com', environment).origin).toBe('https://a.example.com');
		expect(chooseServer(undefined, environment).origin).toBe('https://b.example.com');
		expect(chooseServer(undefined, {}).origin).toBe(PRODUCTION);
		expect(chooseServer(undefined, { OPENCALS_SERVER: '' }).origin).toBe(PRODUCTION);
	});

	it.each([
		['https://API.example.com:443/', 'https://api.example.com'],
		['http://localhost:3000', 'http://localhost:3000'],
		['http://127.0.0.1:3000', 'http://127.0.0.1:3000'],
	])('reads %s', (address, origin) => {
		expect(chooseServer(address, {}).origin).toBe(origin);
	});

	it.each([
		'',
		'api.example.com',
		'http://api.example.com',
		'http://localhost.example.com',
		'http://127.0.0.2',
		'http://[::1]:3000',
		'ftp://api.example.com',
		'file:///etc',
		'https://api.example.com/path',
		'https://api.example.com?a=b',
		'https://api.example.com#a',
		'https://a"b.example.com',
	])('refuses %j', (address) => {
		expect(() => chooseServer(address, {})).toThrow(expect.objectContaining({ exitCode: 2 }));
	});

	it('does not repeat a password in the address', () => {
		expect(() => chooseServer('https://anna:hunter2@example.com', {})).toThrow(/^(?!.*hunter2)/);
	});
});

describe('chooseDashboard', () => {
	const dashboardOf = (server: string | undefined, option: string | undefined, environment: NodeJS.ProcessEnv) =>
		chooseDashboard(chooseServer(server, environment), option, environment);

	it('knows production’s own', () => {
		expect(dashboardOf(undefined, undefined, {})).toBe('https://app.opencals.com');
		expect(dashboardOf(PRODUCTION, undefined, {})).toBe('https://app.opencals.com');
	});

	it('takes the one given with the server', () => {
		const environment = { OPENCALS_SERVER: 'https://b.example.com', OPENCALS_DASHBOARD: 'https://c.example.com' };

		expect(dashboardOf('https://a.example.com', 'https://d.example.com', {})).toBe('https://d.example.com');
		expect(dashboardOf(undefined, undefined, environment)).toBe('https://c.example.com');
		expect(dashboardOf(undefined, 'https://d.example.com', environment)).toBe('https://d.example.com');
	});

	it('never pairs a server with another one’s dashboard', () => {
		const environment = { OPENCALS_SERVER: 'https://b.example.com', OPENCALS_DASHBOARD: 'https://c.example.com' };

		expect(() => dashboardOf('https://a.example.com', undefined, environment)).toThrow(/--dashboard <address>\.$/);
		expect(() => dashboardOf(undefined, undefined, { OPENCALS_DASHBOARD: 'https://c.example.com' })).toThrow(
			/without a server/,
		);
		expect(() => dashboardOf(undefined, 'https://c.example.com', {})).toThrow(/without a server/);
	});
});
