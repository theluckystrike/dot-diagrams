// Reusable Pro value card for Obsidian plugin settings tabs.
// Renders plain-English catalog value copy and a measured /pro/go link with zero external assets.
import type { Setting, SettingDefinition } from 'obsidian';

export const PRO_VALUE_HEADLINE = '1 payment unlocks Pro in 170+ NoteMods plugins';
export const PRO_VALUE_CTA_TEXT = 'Unlock Pro';
export const PRO_GO_BASE_URL = 'https://notemods.com/pro/go';

export interface ProValueCardOptions {
	/** Obsidian plugin id (manifest.id). Passed as ?p=<id> to /pro/go. */
	pluginId: string;
	/** Attribution surface passed as &s=<surface>. Defaults to "settings". */
	surface?: string;
	/** Optional supporting line rendered under the headline. */
	detail?: string;
	/** Optional CTA label. Defaults to PRO_VALUE_CTA_TEXT. */
	ctaText?: string;
}

/** Builds a clean /pro/go?p=<id>&s=<surface> URL for a plugin surface. */
export function proValueCardUrl(pluginId: string, surface = 'settings'): string {
	const p =
		pluginId
			.toLowerCase()
			.replace(/[^a-z0-9-]/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 60) || 'site';
	const s =
		surface
			.toLowerCase()
			.replace(/[^a-z0-9_-]/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 32) || 'settings';
	return `${PRO_GO_BASE_URL}?p=${p}&s=${s}`;
}

/**
 * Renders the Pro value card into containerEl using local DOM nodes only (no external images,
 * stylesheets, scripts, or fonts). Returns the card root element.
 */
export function renderProValueCard(containerEl: HTMLElement, options: ProValueCardOptions): HTMLElement {
	const url = proValueCardUrl(options.pluginId, options.surface ?? 'settings');
	const card = containerEl.createDiv({ cls: 'pf-pro-value-card' });
	card.createEl('p', {
		text: PRO_VALUE_HEADLINE,
		cls: 'pf-pro-value-card-headline',
	});
	if (options.detail?.trim()) {
		card.createEl('p', {
			text: options.detail.trim(),
			cls: 'pf-pro-value-card-detail',
		});
	}
	card.createEl('a', {
		text: options.ctaText?.trim() || PRO_VALUE_CTA_TEXT,
		cls: 'pf-pro-value-card-cta',
		href: url,
		attr: {
			target: '_blank',
			rel: 'noopener noreferrer',
		},
	});
	return card;
}

/** Declarative settings tab item that renders the Pro value card. */
export function proValueCardSettingItem(options: ProValueCardOptions): SettingDefinition {
	return {
		name: 'Pro catalog value',
		render: (setting: Setting) => {
			setting.setName(PRO_VALUE_HEADLINE);
			if (options.detail?.trim()) setting.setDesc(options.detail.trim());
			setting.setClass('pf-pro-value-card-setting');
			const url = proValueCardUrl(options.pluginId, options.surface ?? 'settings');
			setting.controlEl.createEl('a', {
				text: options.ctaText?.trim() || PRO_VALUE_CTA_TEXT,
				cls: 'pf-pro-value-card-cta',
				href: url,
				attr: {
					target: '_blank',
					rel: 'noopener noreferrer',
				},
			});
		},
	};
}
