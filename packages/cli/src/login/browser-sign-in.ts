import type { ApiClient } from '../api/api-client';
import { ApiError } from '../api/api-error';
import { exchangeSignInCode, readNewLogin, type NewLogin, type SignInExchange } from '../api/developer-session';
import { CliError, StoppedError, UsageError } from '../core/cli-error';
import type { Output } from '../core/output';
import { dim } from '../look/line';
import { CallbackListener, type SignInAnswer } from './callback-listener';
import { openBrowser } from './open-browser';
import { endUnusedLogins } from './end-unused-logins';
import { createSignInRequest, signInAddress } from './sign-in-request';

const APPROVAL_TIMEOUT_MINUTES = 5;

interface BrowserSignIn {
	api: ApiClient;
	dashboardOrigin: string;
	/** 0 takes any free port. */
	port: number;
	output: Output;
	/** Aborted by an interrupt. */
	stop: AbortSignal;
}

/** Has the person approve this computer in the dashboard, and returns the login that makes. */
export async function signInWithBrowser({
	api,
	dashboardOrigin,
	port,
	output,
	stop,
}: BrowserSignIn): Promise<NewLogin> {
	const request = createSignInRequest();
	output.hide(request.verifier);
	const listener = await startListener(port, request.state, output);

	try {
		const address = signInAddress(dashboardOrigin, request, listener.port);
		announce(output, request.matchingCode, address);
		openBrowser(address, () => output.warn("The browser couldn't be opened. Open the address above yourself."));

		const waiting = `Waiting for your approval, up to ${APPROVAL_TIMEOUT_MINUTES} minutes (Ctrl+C stops)`;
		const answer = await output.step({ doing: waiting }, () => waitForAnswer(listener.answer, stop));
		if (answer.kind === 'cancelled') {
			throw new StoppedError('sign_in_cancelled', 'Sign-in cancelled in the browser. Nothing was changed.');
		}
		output.hide(answer.code);

		const exchange = await exchangeCode(api, answer.code, request.verifier);
		try {
			return readNewLogin(exchange);
		} catch (error) {
			await endUnusedLogins([exchange.token], api.origin, output);
			throw error;
		}
	} finally {
		await listener.close();
	}
}

async function startListener(port: number, state: string, output: Output): Promise<CallbackListener> {
	let hasWarned = false;
	const onForeignAnswer = () => {
		if (hasWarned) return;
		hasWarned = true;
		output.warn(
			"Ignored an answer that doesn't belong to this sign-in. Use the address above, or press Ctrl+C and run opencals login again.",
		);
	};

	try {
		return await CallbackListener.start({ port, state, onForeignAnswer });
	} catch (error) {
		const reason = error instanceof Error && 'code' in error ? error.code : undefined;
		if (port !== 0 && reason === 'EADDRINUSE') {
			throw new UsageError(`Port ${port} is in use. Choose another one, or leave out --port.`, 'port_in_use');
		}

		throw error;
	}
}

function announce(output: Output, matchingCode: string, address: string): void {
	const compare = 'Your browser opens a page that shows a code. Approve only if it is this one.';
	const byHand = "If the browser doesn't open, go to this address yourself, and don't share it:";

	output.show(
		[
			'',
			`  Your code: ${matchingCode}`,
			'',
			compare,
			byHand,
			'',
			address,
			'',
			`Waiting for your approval, for up to ${APPROVAL_TIMEOUT_MINUTES} minutes. Press Ctrl+C to stop.`,
		],
		['', ['  Your code  ', { text: matchingCode, isBold: true, color: 'green' }], '', compare, dim(byHand), '', address, ''],
	);
}

async function waitForAnswer(answer: Promise<SignInAnswer>, stop: AbortSignal): Promise<SignInAnswer> {
	let timer: NodeJS.Timeout | undefined;
	let onStop: (() => void) | undefined;

	const giveUp = new Promise<never>((_resolve, reject) => {
		onStop = () => reject(new StoppedError('sign_in_stopped', 'Sign-in stopped. Nothing was changed.'));
		if (stop.aborted) onStop();
		stop.addEventListener('abort', onStop);
		timer = setTimeout(() => {
			const message = `Nobody approved the sign-in within ${APPROVAL_TIMEOUT_MINUTES} minutes. Run opencals login to try again.`;
			reject(new CliError('sign_in_timeout', message));
		}, APPROVAL_TIMEOUT_MINUTES * 60_000);
	});

	try {
		return await Promise.race([answer, giveUp]);
	} finally {
		clearTimeout(timer);
		if (onStop) stop.removeEventListener('abort', onStop);
	}
}

async function exchangeCode(api: ApiClient, code: string, verifier: string): Promise<SignInExchange> {
	try {
		return await exchangeSignInCode(api, code, verifier);
	} catch (error) {
		if (error instanceof ApiError && error.code === 'invalid_code') {
			throw new CliError(
				'invalid_code',
				'The approval has expired or was already used: it is good for one minute. Run opencals login to try again.',
			);
		}

		throw error;
	}
}
