// Reusable Pro value card for Obsidian plugin settings tabs.
// Renders plain-English catalog value copy, price-lock notice, and measured /pro/go + BRAT links with zero external assets.
import type { Setting, SettingDefinition } from 'obsidian';

export const PRO_VALUE_HEADLINE = 'One $29 payment unlocks lifetime Pro across 278+ NoteMods plugins';
export const PRO_VALUE_CTA_TEXT = 'Unlock lifetime Pro ($29 once)';
export const PRO_VALUE_CTA_ARIA_LABEL =
	'Sponsor $29 once for lifetime Pro access across all 278+ NoteMods plugins forever';
export const PRO_MONTHLY_CTA_TEXT = 'Subscribe monthly ($9/mo, cancel anytime)';
export const PRO_MONTHLY_CTA_ARIA_LABEL =
	'Sponsor $9/mo recurring to unlock all 278+ NoteMods plugins plus every new Bases and MCP release, cancel anytime';
export const PRO_VALUE_COMPARE_CTA_TEXT = 'Compare all 278+ Pro plugins';
export const PRO_VALUE_ACTIVATE_NOTE =
	'Activate instantly with GitHub sign-in below after sponsoring. No license keys to copy.';
export const PRO_VALUE_PRICE_LOCK =
	'Pay $29 once to own all 278+ NoteMods plugins forever (191 sold, next tier $49, final $79), or choose $9/mo monthly (cancel anytime) for all 278+ plugins plus every new Bases and MCP release.';
export const PRO_SPONSOR_CHECKOUT_URL =
	'https://github.com/sponsors/theluckystrike/sponsorships?sponsor=theluckystrike&tier_id=690565&frequency=one-time';
export const PRO_MONTHLY_CHECKOUT_URL =
	'https://github.com/sponsors/theluckystrike/sponsorships?sponsor=theluckystrike&tier_id=690564&frequency=recurring';
export const PRO_BRAT_CTA_TEXT = 'Install 141+ Bases and MCP plugins via BRAT';
export const PRO_BRAT_INSTALL_URL = 'https://notemods.com/install-now/';
export const PRO_TOOLS_URL = 'https://notemods.com/tools/';
export const PRO_STARTER_VAULT_URL = 'https://notemods.com/starter-vault/';
export const PRO_GO_BASE_URL = 'https://notemods.com/pro/go';

export interface ProValueCardOptions {
	/** Obsidian plugin id (manifest.id). Passed as ?p=<id> to /pro/go. */
	pluginId: string;
	/** Attribution surface passed as &s=<surface>. Defaults to "settings". */
	surface?: string;
	/** Optional supporting line rendered under the headline. */
	detail?: string;
	/** Optional plugin-specific Pro feature bullets rendered inside the card. */
	proFeatures?: string[];
	/** Optional primary CTA label. Defaults to PRO_VALUE_CTA_TEXT. */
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
	const features = (options.proFeatures ?? []).map((item) => item.trim()).filter((item) => item.length > 0);
	if (features.length > 0) {
		const list = card.createEl('ul', { cls: 'pf-pro-value-card-features' });
		for (const feature of features) {
			list.createEl('li', { text: feature });
		}
	}
	card.createEl('p', {
		text: PRO_VALUE_PRICE_LOCK,
		cls: 'pf-pro-value-card-price-lock',
	});
	card.createEl('a', {
		text: options.ctaText?.trim() || PRO_VALUE_CTA_TEXT,
		cls: 'pf-pro-value-card-cta-primary',
		href: PRO_SPONSOR_CHECKOUT_URL,
		attr: {
			target: '_blank',
			rel: 'noopener noreferrer',
			'aria-label': PRO_VALUE_CTA_ARIA_LABEL,
		},
	});
	card.createEl('a', {
		text: PRO_MONTHLY_CTA_TEXT,
		cls: 'pf-pro-value-card-cta-monthly',
		href: PRO_MONTHLY_CHECKOUT_URL,
		attr: {
			target: '_blank',
			rel: 'noopener noreferrer',
			'aria-label': PRO_MONTHLY_CTA_ARIA_LABEL,
		},
	});
	card.createEl('a', {
		text: PRO_VALUE_COMPARE_CTA_TEXT,
		cls: 'pf-pro-value-card-cta',
		href: url,
		attr: {
			target: '_blank',
			rel: 'noopener noreferrer',
		},
	});
	card.createEl('a', {
		text: PRO_BRAT_CTA_TEXT,
		cls: 'pf-pro-value-card-brat',
		href: PRO_BRAT_INSTALL_URL,
		attr: {
			target: '_blank',
			rel: 'noopener noreferrer',
		},
	});
	card.createEl('p', {
		text: PRO_VALUE_ACTIVATE_NOTE,
		cls: 'pf-pro-value-card-activate',
	});
	return card;
}

/** Declarative settings tab item that renders the Pro value card. */
export function proValueCardSettingItem(options: ProValueCardOptions): SettingDefinition {
	return {
		name: 'Pro catalog value',
		render: (setting: Setting) => {
			setting.setName(PRO_VALUE_HEADLINE);
			if (options.detail?.trim()) {
				setting.setDesc(options.detail.trim());
			} else {
				setting.setDesc(PRO_VALUE_PRICE_LOCK);
			}
			setting.setClass('pf-pro-value-card-setting');
			const url = proValueCardUrl(options.pluginId, options.surface ?? 'settings');
			setting.controlEl.createEl('a', {
				text: options.ctaText?.trim() || PRO_VALUE_CTA_TEXT,
				cls: 'pf-pro-value-card-cta-primary',
				href: PRO_SPONSOR_CHECKOUT_URL,
				attr: {
					target: '_blank',
					rel: 'noopener noreferrer',
					'aria-label': PRO_VALUE_CTA_ARIA_LABEL,
				},
			});
			setting.controlEl.createEl('a', {
				text: PRO_MONTHLY_CTA_TEXT,
				cls: 'pf-pro-value-card-cta-monthly',
				href: PRO_MONTHLY_CHECKOUT_URL,
				attr: {
					target: '_blank',
					rel: 'noopener noreferrer',
					'aria-label': PRO_MONTHLY_CTA_ARIA_LABEL,
				},
			});
			setting.controlEl.createEl('a', {
				text: PRO_VALUE_COMPARE_CTA_TEXT,
				cls: 'pf-pro-value-card-cta',
				href: url,
				attr: {
					target: '_blank',
					rel: 'noopener noreferrer',
				},
			});
			setting.controlEl.createEl('a', {
				text: PRO_BRAT_CTA_TEXT,
				cls: 'pf-pro-value-card-brat',
				href: PRO_BRAT_INSTALL_URL,
				attr: {
					target: '_blank',
					rel: 'noopener noreferrer',
				},
			});
		},
	};
}
