import type { AppConfigFile } from '../../src/app-config/config-file';

/** Every key a file can have. */
export const FULL_FILE: AppConfigFile = {
	clientId: 'oc_client_0a1b2c3d',
	pulledVersion: 12,
	name: 'Meeting Notes',
	description: 'Notes on every booking',
	url: 'https://my-app.example.com',
	embedded: true,
	redirectUrls: ['/auth/callback', 'https://other.example.com/callback'],
	complianceUrl: '/api/compliance',
	accessModes: ['personal', 'store'],
	permissions: ['appointments.view', 'customers.view'],
	extensions: [
		{
			handle: 'appointment-note',
			target: 'appointment.details.block',
			title: 'Booking note',
			path: '/extensions/appointment-note',
		},
		{
			handle: 'add-note',
			target: 'appointment.details.action',
			title: 'Add note',
			path: '/extensions/add-note',
			size: 'large',
		},
	],
	dev: { command: 'npm run dev', port: 3000 },
};

/** The same as a person may write it. */
export const FULL_TEXT = `
schema = 1
client_id = "oc_client_0a1b2c3d"
pulled_version = 12 # a comment
name = "Meeting Notes"
description = "Notes on every booking"
url = "https://my-app.example.com"
embedded = true
redirect_urls = ["/auth/callback", "https://other.example.com/callback"]
compliance_url = "/api/compliance"

[access]
modes = ["personal", "store"]
permissions = ["appointments.view", "customers.view"]

[[extensions]]
handle = "appointment-note"
target = "appointment.details.block"
title = "Booking note"
path = "/extensions/appointment-note"

[[extensions]]
handle = "add-note"
target = "appointment.details.action"
title = "Add note"
path = "/extensions/add-note"
size = "large"

[dev]
command = "npm run dev"
port = 3000
`;

/** The full text with one line, found by its start, replaced. An empty text takes the line out. */
export function withLine(start: string, line: string): string {
	const lines = FULL_TEXT.split('\n');
	const index = lines.findIndex((candidate) => candidate.startsWith(start));
	if (index < 0) throw new Error(`no line starts with ${start}`);
	lines.splice(index, 1, ...(line ? [line] : []));

	return lines.join('\n');
}

/** The text that is required, and nothing else. */
export const SMALLEST_TEXT = `
schema = 1
client_id = "oc_client_0a1b2c3d"
name = "Meeting Notes"
embedded = false
redirect_urls = []
[access]
modes = ["store"]
permissions = []
`;
