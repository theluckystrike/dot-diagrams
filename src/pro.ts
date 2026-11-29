// Pro through GitHub Sponsors (packages/license, github.ts). product.yaml pro: holds the same values; fx check compares them.
// Every Pro check in the plugin calls isPro(); views redraw through onProChange(). main.ts binds the manager in onload.
import { Notice } from 'obsidian';
import type { SponsorsConfig, SponsorsManager } from './license/index';
import { CATALOG_TEXT, PRO_FAILED_CHECK_TEXT, PRO_RECHECK_TEXT, proNoticeKind, showProNotice } from './license/github-obsidian';

export const SPONSORS: SponsorsConfig = {
	// Public client id of the seller's OAuth App (device flow on, no client secret anywhere).
	clientId: 'Ov23lic5UPGPZqhBlBGg',
	sponsorLogin: 'theluckystrike',
	minMonthlyUsd: 5,
	oneTimeUsd: 15,
	// 0 = a one-time sponsorship turns Pro on for life.
	oneTimeMonths: 0,
	// Read-only profile access: the sponsorship tier fields need it. No repository or write access.
	scope: 'read:user',
};

export const PRO_UI = {
	proSummary: 'Pro adds the fdp, sfdp, twopi and osage layouts, export to SVG and PNG, notes that open from wikilink nodes and style presets.',
	priceText: 'Sponsor $5 a month, or $15 once. When you have paid $15 in total, Pro stays on.',
};

type Listener = () => void;

let manager: SponsorsManager | null = null;
let unbind: (() => void) | null = null;
const listeners = new Set<Listener>();

/** True when Pro features are on. From the cached GitHub Sponsors answer; never sends a request. */
export function isPro(): boolean {
	return manager?.isPro() ?? false;
}

/** Calls cb each time the Pro state may have changed. Returns a function that removes the listener. */
export function onProChange(cb: Listener): () => void {
	listeners.add(cb);
	return () => {
		listeners.delete(cb);
	};
}

/** Connects the facade to the plugin's GitHub Sponsors manager. */
export function bindPro(pro: SponsorsManager): void {
	unbind?.();
	manager = pro;
	unbind = pro.onChange(() => {
		for (const cb of [...listeners]) cb();
	});
}

/** Disconnects the manager and removes all listeners (plugin unload). */
export function resetPro(): void {
	unbind?.();
	unbind = null;
	manager = null;
	listeners.clear();
}

/** Measured upgrade link routed through notemods.com/pro/go for a given in-plugin surface. */
export function proGoUrl(surface: string): string {
	const s = surface.toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 32) || 'notice';
	return `https://notemods.com/pro/go?p=dot-diagrams&s=${s}`;
}

/** Shows the shared Pro notice: the lead, then the next step for this user. A free user gets a Sponsor on GitHub button. */
export function proNotice(lead: string): void {
	showProNotice(manager, lead);
}

/** Shows a contextual Pro upgrade notice routed via /pro/go?p=dot-diagrams&s=<surface>. Never pitches a Pro user. */
export function showUpgradeNotice(lead: string, surface: string): Notice | null {
	const kind = manager ? proNoticeKind(manager) : 'pitch';
	if (kind === 'none') return null;
	if (kind === 'recheck') return new Notice(`${lead} ${PRO_RECHECK_TEXT}`);
	const failed = !!manager && manager.hasToken() && manager.getState().status === 'unchecked';
	const body = `${lead} Export SVG and PNG diagrams to your vault attachment folder, plus Pro layouts and note links. ${CATALOG_TEXT}${failed ? ` ${PRO_FAILED_CHECK_TEXT}` : ''}`;
	const url = proGoUrl(surface);
	const fragment = createFragment((f) => {
		f.createSpan({ text: body });
		const btn = f.createDiv().createEl('button', { text: 'Get Pro', cls: 'mod-cta dot-diagrams-pro-cta', attr: { 'data-pro-url': url } });
		btn.addEventListener('click', () => window.open(url, '_blank', 'noopener'));
	});
	return new Notice(fragment, 10000);
}
