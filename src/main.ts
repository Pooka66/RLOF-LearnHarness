import "./live2d/core-loader.ts";
import {
	getAvatarForMood,
	getIllustrationForMood,
	populateCustomAvatars,
	subscribeAvatarCache,
} from "./live2d/avatar-cache.ts";
import type { PluginFrontendContext } from "learnharness-plugin-api";
import type { CompanionModelBundle, DisplayMode } from "./shared/contract.ts";
import { getStringsForSetting } from "./shared/i18n.ts";
import { mountCompanionCard } from "./ui/companion-card.ts";
import { EventDirector } from "./ui/event-director.ts";
import { registerSettingsPanel } from "./ui/settings-panel.ts";
import { StageHost } from "./ui/stage-host.ts";
import { CompanionStore, type AvatarCacheLike, type BackendState } from "./ui/store.ts";

const MODE_CYCLE: readonly DisplayMode[] = ["pet", "panel", "hidden"];

const SPARKLES_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/></svg>`;

function nextDisplayMode(current: DisplayMode): DisplayMode {
	const idx = MODE_CYCLE.indexOf(current);
	return MODE_CYCLE[(idx + 1) % MODE_CYCLE.length] ?? "pet";
}

function createLiveAvatarCacheAdapter(): AvatarCacheLike {
	return {
		getAvatarForMood(modelId, mood, priority) {
			return getAvatarForMood(modelId, mood, priority);
		},
		getIllustrationForMood(modelId, mood, priority) {
			return getIllustrationForMood(modelId, mood, priority);
		},
		setCustomAvatars() {
			// Custom avatars are populated from loaded CompanionModelBundle via populateCustomAvatars()
		},
		setGeneratedAvatar() {
			// Headshots are populated via populateFromController()
		},
		subscribe(listener) {
			return subscribeAvatarCache(() => listener());
		},
	};
}

export async function activate(ctx: PluginFrontendContext): Promise<() => void> {
	const store = new CompanionStore(createLiveAvatarCacheAdapter());

	// Load initial authoritative state from backend
	try {
		const initial = await ctx.call<BackendState>("getState");
		if (ctx.signal.aborted) {
			return () => {};
		}
		store.applyBackendState(initial);
	} catch (err) {
		console.warn("[live2d-companion] Failed to load initial state:", err);
	}

	const stageHost = new StageHost(ctx, store);
	const eventDirector = new EventDirector(ctx, store, stageHost);
	const unregisterSettings = registerSettingsPanel(ctx, store, stageHost);

	// Dynamically register / unregister `companion` code block renderer based on settings.cardsEnabled
	let unregisterCodeBlock: (() => void) | null = null;
	const syncCodeBlockRegistration = (): void => {
		if (ctx.signal.aborted) return;
		const shouldEnable = store.settings.cardsEnabled;
		if (shouldEnable && !unregisterCodeBlock) {
			try {
				unregisterCodeBlock = ctx.registerCodeBlock({
					language: "companion",
					mount(container, block) {
						return mountCompanionCard(container, block, store);
					},
				});
			} catch (err) {
				console.warn("[live2d-companion] Failed to register companion code block:", err);
			}
		} else if (!shouldEnable && unregisterCodeBlock) {
			unregisterCodeBlock();
			unregisterCodeBlock = null;
		}
	};

	syncCodeBlockRegistration();
	const unsubCodeBlockSync = store.subscribe(syncCodeBlockRegistration);

	// Warm custom avatars for companion cards even when stage is hidden
	const warmedCustomAvatarModels = new Set<string>();
	const warmCustomAvatarsIfNeeded = (): void => {
		if (ctx.signal.aborted || !store.settings.cardsEnabled) return;
		const active = store.activeModel;
		if (!active || warmedCustomAvatarModels.has(active.id)) return;
		if (Object.keys(active.capabilities.customAvatars ?? {}).length === 0) return;

		const cached = store.getCachedBundle(active.id);
		if (cached) {
			warmedCustomAvatarModels.add(active.id);
			populateCustomAvatars(active.id, cached);
			return;
		}
		if (store.settings.displayMode === "hidden") {
			warmedCustomAvatarModels.add(active.id);
			void ctx
				.call<CompanionModelBundle>("loadModelBundle", { modelId: active.id })
				.then((bundle) => {
					if (ctx.signal.aborted) return;
					store.setCachedBundle(active.id, bundle);
					populateCustomAvatars(active.id, bundle);
				})
				.catch(() => {
					warmedCustomAvatarModels.delete(active.id);
				});
		}
	};
	warmCustomAvatarsIfNeeded();
	const unsubAvatarWarm = store.subscribe(warmCustomAvatarsIfNeeded);

	// Register quick display-mode toggle action in both sidebar & session top-bar
	const initialStrings = getStringsForSetting(store.settings.uiLanguage);
	const unregisterAction = ctx.registerAction({
		id: "toggle-live2d-mode",
		name: initialStrings.actionToggleMode,
		icon: SPARKLES_ICON_SVG,
		async run() {
			const nextMode = nextDisplayMode(store.settings.displayMode);
			const updated = await ctx.call<BackendState>("updateGlobalSettings", { displayMode: nextMode });
			if (!ctx.signal.aborted) {
				store.applyBackendState(updated);
			}
		},
	});

	const unregisterSidebarPlacement = ctx.placeAction({
		id: "live2d-sidebar-toggle",
		actionId: "toggle-live2d-mode",
		location: "sidebar",
	});

	const unregisterTopBarPlacement = ctx.placeAction({
		id: "live2d-topbar-toggle",
		actionId: "toggle-live2d-mode",
		location: "top-bar",
		sessions: ["teaching", "practice"],
		iconOnly: true,
	});

	// Re-fetch authoritative state after reconnect / resync
	const unsubResync = ctx.onResync(() => {
		void ctx
			.call<BackendState>("getState")
			.then((fresh) => {
				if (!ctx.signal.aborted) {
					store.applyBackendState(fresh);
				}
			})
			.catch(() => {
				// ignore transient resync error
			});
	});

	let disposed = false;
	const cleanup = (): void => {
		if (disposed) return;
		disposed = true;
		unsubResync();
		unsubAvatarWarm();
		unsubCodeBlockSync();
		if (unregisterCodeBlock) {
			unregisterCodeBlock();
			unregisterCodeBlock = null;
		}
		unregisterTopBarPlacement();
		unregisterSidebarPlacement();
		unregisterAction();
		unregisterSettings();
		eventDirector.dispose();
		stageHost.dispose();
	};

	ctx.cleanup(cleanup);
	return cleanup;
}
