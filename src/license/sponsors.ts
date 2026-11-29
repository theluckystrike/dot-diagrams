// GitHub Sponsors Pro state: the same cache and grace rules as the license key policy (policy.ts).
//  - Not signed in (no token): no request, ever. Pro is off.
//  - A "Pro" answer is kept for 7 days: no request in that time.
//  - Offline, rate limited or 5xx: Pro stays on for 14 days after the last "Pro" answer.
//  - A definite "no" (not sponsoring, below the tier, ended, one-time term over) turns Pro off at once
//    and stays until the user presses Refresh or signs in again.
//  - 401 from GitHub: the token is deleted and the user is signed out.
//  - The token lives only in the TokenStore (Obsidian SecretStorage). The saved state never holds it.
//  - Trial (config.trialDays 1 to 30 and a TrialStore): Pro is on for that many days after the user selects Start trial.
//    It needs no account and sends no request. The plugin data of the vault keeps the start time and the latest time
//    seen, so a reinstall does not restart it and a clock set back cannot extend it. Sign out and sign in keep it.
//    Honest limit: a new vault, or deleted plugin data, offers a new trial. Only a seller-side record can prevent that.
import { CACHE_MS, DAY_MS, DEFAULT_TIMEOUT_MS, FUTURE_SKEW_MS, GRACE_MS, RETRY_MS, withTimeout } from './policy';
import {
	checkSponsorship,
	isConfigured,
	isWellFormedToken,
	sponsorsTrialDays,
	requestDeviceCode,
	waitForDeviceToken,
	type DeviceCode,
	type DeviceStart,
	type NoReason,
	type SponsorsConfig,
	type SponsorsVerdict,
	type TokenResult,
} from './github';
import type { Decision, HttpClient } from './types';

export type SponsorsStatus = 'signed-out' | 'unchecked' | 'pro' | 'no';

/** Saved Pro state. It holds the GitHub login and tier, never the token. */
export interface SponsorsState {
	status: SponsorsStatus;
	login: string;
	tierName: string;
	usd: number;
	oneTime: boolean;
	/** End of a one-time term, or null. */
	expiresAt: number | null;
	reason: NoReason | '';
	/** Time of the last definite answer (pro or no). */
	lastAnswerAt: number;
	/** Time of the last "pro" answer. The 14-day offline grace counts from here. */
	lastValidAt: number;
	lastAttemptAt: number;
	/** Short user-facing text. Never contains the token. */
	message: string;
}

export function emptySponsorsState(): SponsorsState {
	return { status: 'signed-out', login: '', tierName: '', usd: 0, oneTime: false, expiresAt: null, reason: '', lastAnswerAt: 0, lastValidAt: 0, lastAttemptAt: 0, message: '' };
}

const STATUSES = new Set<SponsorsStatus>(['signed-out', 'unchecked', 'pro', 'no']);
const REASONS = new Set<string>(['not-sponsoring', 'ended', 'below-tier', 'one-time-below', 'one-time-expired', 'one-time-off']);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.slice(0, max) : '');

/** Repairs saved state (old, partial or hand-edited) so it never throws or grants Pro by accident. */
export function normalizeSponsorsState(saved: unknown): SponsorsState {
	const base = emptySponsorsState();
	if (saved === null || typeof saved !== 'object') return base;
	const s = saved as Record<string, unknown>;
	const status = typeof s.status === 'string' && STATUSES.has(s.status as SponsorsStatus) ? (s.status as SponsorsStatus) : 'signed-out';
	return {
		status,
		login: str(s.login, 39),
		tierName: str(s.tierName, 80),
		usd: num(s.usd),
		oneTime: s.oneTime === true,
		expiresAt: typeof s.expiresAt === 'number' && Number.isFinite(s.expiresAt) ? s.expiresAt : null,
		reason: typeof s.reason === 'string' && REASONS.has(s.reason) ? (s.reason as NoReason) : '',
		lastAnswerAt: num(s.lastAnswerAt),
		lastValidAt: num(s.lastValidAt),
		lastAttemptAt: num(s.lastAttemptAt),
		message: str(s.message, 300),
	};
}

/** The saved trial. startedAt 0 = not started. lastSeenAt = the latest clock time seen since the start. */
export interface TrialRecord {
	startedAt: number;
	lastSeenAt: number;
}

/** Where the trial lives: the plugin data of the vault (loadData and saveData), never local storage. */
export interface TrialStore {
	load(): unknown;
	save(rec: TrialRecord): void;
}

/** Repairs a saved trial so it never throws. A bad value reads as not started. */
export function normalizeTrial(saved: unknown): TrialRecord {
	if (saved === null || typeof saved !== 'object') return { startedAt: 0, lastSeenAt: 0 };
	const s = saved as Record<string, unknown>;
	const startedAt = num(s.startedAt);
	return { startedAt, lastSeenAt: startedAt === 0 ? 0 : Math.max(num(s.lastSeenAt), startedAt) };
}

/** The clock of the trial: never earlier than a time seen before. */
const trialClock = (rec: TrialRecord, now: number): number => Math.max(now, rec.lastSeenAt);

/** The end of the trial, or 0 when it has not started. */
export function sponsorsTrialEndsAt(rec: TrialRecord, trialDays: number): number {
	return trialDays > 0 && rec.startedAt > 0 ? rec.startedAt + trialDays * DAY_MS : 0;
}

/**
 * Trial in effect now. The trial clock is max(now, lastSeenAt), so a clock set back neither extends nor restarts
 * the trial. A start far after the device clock (a hand-edited value) is not trusted.
 */
export function sponsorsTrialActive(rec: TrialRecord, now: number, trialDays: number): boolean {
	if (trialDays <= 0 || rec.startedAt <= 0 || rec.startedAt - now > FUTURE_SKEW_MS) return false;
	const age = trialClock(rec, now) - rec.startedAt;
	return age >= -FUTURE_SKEW_MS && age < trialDays * DAY_MS;
}

/** Longest wait of one trial timer. Each tick saves lastSeenAt and sets the next timer, so no timer overflows. */
export const TRIAL_TICK_MS = 6 * 60 * 60 * 1000;

/**
 * The whole policy in one pure function (golden vectors: packages/spec/vectors/github-sponsors.json).
 * hasToken: a token is in SecretStorage. pro: may Pro features run now? shouldCheck: ask GitHub now?
 */
export function sponsorsDecision(state: SponsorsState, hasToken: boolean, now: number): Decision {
	if (!hasToken || state.status === 'signed-out') return { pro: false, shouldCheck: false };
	const retryOk = now - state.lastAttemptAt >= RETRY_MS || now < state.lastAttemptAt;
	if (state.status === 'unchecked') return { pro: false, shouldCheck: retryOk };
	if (state.status === 'no') return { pro: false, shouldCheck: false };
	const sinceValid = now - state.lastValidAt;
	const notExpired = state.expiresAt === null || now < state.expiresAt;
	const pro = sinceValid <= GRACE_MS && sinceValid >= -FUTURE_SKEW_MS && notExpired;
	const stale = now - state.lastAnswerAt >= CACHE_MS || now < state.lastAnswerAt || !notExpired;
	return { pro, shouldCheck: stale && retryOk };
}

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Folds one GitHub answer into the state. Pure. */
export function applySponsorsVerdict(state: SponsorsState, v: SponsorsVerdict, now: number): SponsorsState {
	if (v.kind === 'pro') {
		const until = v.expiresAt === null ? '' : ` until ${day(v.expiresAt)}`;
		return {
			...state,
			status: 'pro',
			login: v.login,
			tierName: v.tierName,
			usd: v.usd,
			oneTime: v.oneTime,
			expiresAt: v.expiresAt,
			reason: '',
			lastAnswerAt: now,
			lastValidAt: now,
			lastAttemptAt: now,
			message: `Signed in as @${v.login}. Pro is active${until} (${v.tierName}). Checked ${day(now)}.`,
		};
	}
	if (v.kind === 'no') {
		return { ...state, status: 'no', login: v.login, reason: v.reason, expiresAt: null, lastAnswerAt: now, lastAttemptAt: now, message: v.message };
	}
	if (v.kind === 'signed-out') return { ...emptySponsorsState(), message: v.message };
	const graceEnd = state.lastValidAt + GRACE_MS;
	// The same rule as isPro(), so the text never promises Pro after a one-time term ended.
	const tail = sponsorsDecision(state, true, now).pro ? ` Pro stays on until ${day(graceEnd)} without a check.` : '';
	return { ...state, lastAttemptAt: now, message: `Could not reach GitHub: ${v.reason}.${tail}` };
}

/** Where the token lives. Obsidian: app.secretStorage. Never data.json, never the saved state. */
export interface TokenStore {
	get(): string | null;
	set(token: string): void;
	clear(): void;
}

export interface SponsorsStateStore {
	load(): unknown;
	save(state: SponsorsState): void;
}

export interface SponsorsOptions {
	config: SponsorsConfig;
	http: HttpClient;
	tokens: TokenStore;
	store: SponsorsStateStore;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
	timeoutMs?: number;
	/** The trial store. Without it there is no trial, even with config.trialDays. */
	trial?: TrialStore;
}

export type SignInResult = TokenResult | { kind: 'checked'; state: SponsorsState };

/** Holds the cached state, runs the device flow and the sponsorship check, persists every change. */
export class SponsorsManager {
	private state: SponsorsState = emptySponsorsState();
	private inflight: Promise<void> | null = null;
	/** The token of the check in flight. */
	private inflightToken: string | null = null;
	private disposed = false;
	private listeners = new Set<() => void>();
	private readonly now: () => number;
	private readonly sleep: (ms: number) => Promise<void>;
	private readonly timeoutMs: number;
	private readonly trialDays: number;
	private trial: TrialRecord = { startedAt: 0, lastSeenAt: 0 };
	/** The next trial tick. It saves lastSeenAt and fires the listeners once when the trial ends. */
	private trialTimer: number | null = null;

	constructor(readonly opts: SponsorsOptions) {
		this.now = opts.now ?? (() => Date.now());
		this.sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => window.setTimeout(r, ms)));
		this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.trialDays = opts.trial ? sponsorsTrialDays(opts.config) : 0;
	}

	get config(): SponsorsConfig {
		return this.opts.config;
	}

	/**
	 * Plugin unload: stops a sign-in poll, sends no more requests, drops answers that arrive later
	 * and calls no listener. createGitHubSponsors registers it with the plugin.
	 */
	dispose(): void {
		this.disposed = true;
		this.listeners.clear();
		this.clearTrialTimer();
	}

	/** Loads the cache. Never sends a request. A state without a token is a signed-out state. */
	init(): void {
		this.state = normalizeSponsorsState(this.opts.store.load());
		if (!this.hasToken() && this.state.status !== 'signed-out') this.state = { ...emptySponsorsState(), message: this.state.message };
		if (this.trialDays > 0) {
			this.trial = normalizeTrial(this.opts.trial?.load());
			this.trialTick();
		}
	}

	/** Trial length in days from the config, or 0 when the plugin has no trial. */
	get trialLength(): number {
		return this.trialDays;
	}

	/** True when the user can start the trial: the plugin has one, it never started here, and the user does not sponsor. */
	trialAvailable(): boolean {
		return this.trialDays > 0 && this.trial.startedAt === 0 && !this.isSponsorPro();
	}

	/** Starts the trial (the user selected Start trial). Sends nothing. Returns false when no trial is available. */
	startTrial(): boolean {
		if (this.disposed || !this.trialAvailable()) return false;
		const now = this.now();
		this.trial = { startedAt: now, lastSeenAt: now };
		this.opts.trial?.save(this.trial);
		this.trialTick();
		for (const fn of this.listeners) fn();
		return true;
	}

	getTrial(): Readonly<TrialRecord> {
		return this.trial;
	}

	private clearTrialTimer(): void {
		if (this.trialTimer !== null) window.clearTimeout(this.trialTimer);
		this.trialTimer = null;
	}

	/**
	 * Saves a later lastSeenAt, then sets the next tick (at most TRIAL_TICK_MS away) while the trial runs.
	 * The tick that finds the trial over fires the listeners once, so Pro features turn off without a restart.
	 */
	private trialTick(fire = false): void {
		this.clearTrialTimer();
		if (this.disposed || this.trial.startedAt === 0) return;
		const now = this.now();
		if (now > this.trial.lastSeenAt) {
			this.trial = { ...this.trial, lastSeenAt: now };
			this.opts.trial?.save(this.trial);
		}
		if (!this.inTrial()) {
			if (fire) for (const fn of this.listeners) fn();
			return;
		}
		const left = sponsorsTrialEndsAt(this.trial, this.trialDays) - trialClock(this.trial, now);
		this.trialTimer = window.setTimeout(() => {
			this.trialTimer = null;
			this.trialTick(true);
		}, Math.min(Math.max(left, 0) + 1000, TRIAL_TICK_MS));
	}

	/** Called after every state change (the plugin re-applies Pro features). Returns an unsubscribe function. */
	onChange(fn: () => void): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	isConfigured(): boolean {
		return isConfigured(this.opts.config);
	}

	hasToken(): boolean {
		const t = this.opts.tokens.get();
		return typeof t === 'string' && isWellFormedToken(t);
	}

	/** Synchronous, from cache only. A sponsorship or the trial turns Pro on. */
	isPro(): boolean {
		return this.isSponsorPro() || this.inTrial();
	}

	/** Pro from the GitHub answer only, without the trial. */
	isSponsorPro(): boolean {
		return sponsorsDecision(this.state, this.hasToken(), this.now()).pro;
	}

	/**
	 * True while the trial runs. Each call moves lastSeenAt forward in memory, so a clock set back later in this
	 * session cannot turn the trial on again. The call that first sees the end saves it at once.
	 */
	inTrial(): boolean {
		const now = this.now();
		const t = this.trial;
		if (t.startedAt > 0 && now > t.lastSeenAt) {
			const end = sponsorsTrialEndsAt(t, this.trialDays);
			this.trial = { ...t, lastSeenAt: now };
			if (t.lastSeenAt < end && now >= end) this.opts.trial?.save(this.trial);
		}
		return sponsorsTrialActive(this.trial, now, this.trialDays);
	}

	/** Whole days left in the trial, rounded up, or 0. */
	trialDaysLeft(): number {
		if (!this.inTrial()) return 0;
		return Math.max(1, Math.ceil((sponsorsTrialEndsAt(this.trial, this.trialDays) - trialClock(this.trial, this.now())) / DAY_MS));
	}

	/** True while a sponsorship check is in flight. */
	isChecking(): boolean {
		return this.inflight !== null;
	}

	getState(): Readonly<SponsorsState> {
		return this.state;
	}

	/** Checks with GitHub only when the policy says so (startup and once a day). */
	async refresh(): Promise<void> {
		if (!sponsorsDecision(this.state, this.hasToken(), this.now()).shouldCheck) return;
		await this.check();
	}

	/** The Refresh button. Sends nothing when signed out. */
	async refreshNow(): Promise<void> {
		if (!this.hasToken()) return;
		await this.check();
	}

	/** Sign in, step 1: the user code to show. Sends only the client id and the scope to github.com. */
	async startSignIn(): Promise<DeviceStart> {
		if (this.disposed) return { kind: 'error', reason: 'The plugin is not loaded.' };
		try {
			return await withTimeout(requestDeviceCode(this.opts.http, this.opts.config, this.now()), this.timeoutMs);
		} catch {
			return { kind: 'error', reason: 'Could not reach GitHub. Check the connection and try again.' };
		}
	}

	/** Sign in, step 2: waits for the user to enter the code, stores the token, checks the sponsorship once. */
	async finishSignIn(code: DeviceCode, cancelled: () => boolean = () => false): Promise<SignInResult> {
		const timed: HttpClient = (req) => withTimeout(this.opts.http(req), this.timeoutMs);
		const stop = () => this.disposed || cancelled();
		if (stop()) return { kind: 'cancelled' };
		const result = await waitForDeviceToken(timed, this.opts.config, code, { now: this.now, sleep: this.sleep, cancelled: stop });
		if (result.kind !== 'token') return result;
		if (this.disposed) return { kind: 'cancelled' };
		this.opts.tokens.set(result.token);
		this.state = { ...emptySponsorsState(), status: 'unchecked' };
		this.save();
		await this.check();
		return { kind: 'checked', state: this.state };
	}

	/** Deletes the token and the cached answer. Sends nothing. */
	signOut(): void {
		this.opts.tokens.clear();
		this.state = emptySponsorsState();
		this.save();
	}

	private check(): Promise<void> {
		if (this.disposed) return Promise.resolve();
		const token = this.opts.tokens.get();
		// A check with an older token drops its answer; check the new token after it ends.
		if (this.inflight && this.inflightToken !== token) return this.inflight.then(() => this.check());
		if (!this.inflight) {
			this.inflightToken = token;
			this.inflight = this.runCheck().finally(() => {
				this.inflight = null;
				this.inflightToken = null;
			});
		}
		return this.inflight;
	}

	private async runCheck(): Promise<void> {
		const token = this.opts.tokens.get();
		if (typeof token !== 'string' || !isWellFormedToken(token)) return;
		// The time before the request: a 6-hour tick then finds the retry due, not a few ms short.
		const startedAt = this.now();
		let verdict: SponsorsVerdict;
		try {
			verdict = await withTimeout(checkSponsorship(this.opts.http, this.opts.config, token, this.now), this.timeoutMs);
		} catch (e) {
			verdict = { kind: 'error', reason: e instanceof Error && e.message === 'timeout' ? 'timeout' : 'network error' };
		}
		// The user may have signed out or in again, or the plugin unloaded, while the request ran; drop a stale answer.
		if (this.disposed || this.opts.tokens.get() !== token) return;
		if (verdict.kind === 'signed-out') this.opts.tokens.clear();
		this.state = applySponsorsVerdict(this.state, verdict, startedAt);
		this.save();
	}

	private save(): void {
		this.opts.store.save(this.state);
		for (const fn of this.listeners) fn();
	}
}
