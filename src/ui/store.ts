import {
	DEFAULT_GLOBAL_SETTINGS,
	type CardAvatarPriority,
	type CompanionModelBundle,
	type GlobalSettings,
	type LearningMetrics,
	type ModelSummary,
	type MoodId,
} from "../shared/contract.ts";

export interface BackendState {
	settings: GlobalSettings;
	models: ModelSummary[];
	activeModelId: string | null;
	metrics: LearningMetrics;
	modelsDir: string;
}

export interface AvatarCacheLike {
	getAvatarForMood(modelId: string, mood: MoodId, priority: CardAvatarPriority): string | null;
	getIllustrationForMood(modelId: string, mood: MoodId, priority: CardAvatarPriority): string | null;
	setCustomAvatars(modelId: string, avatars: Record<string, string>): void;
	setGeneratedAvatar(modelId: string, mood: MoodId, dataUrl: string): void;
	subscribe(listener: () => void): () => void;
}

export function createMemoryAvatarCache(): AvatarCacheLike {
	const customByModel = new Map<string, Record<string, string>>();
	const generatedByModel = new Map<string, Partial<Record<MoodId, string>>>();
	const listeners = new Set<() => void>();

	const notify = (): void => {
		for (const fn of listeners) {
			try {
				fn();
			} catch {
				// isolate listener errors
			}
		}
	};

	const pickCustom = (map: Record<string, string> | undefined, mood: MoodId): string | null => {
		if (!map) return null;
		return map[mood] ?? map.default ?? map.idle ?? Object.values(map)[0] ?? null;
	};

	const pickGenerated = (map: Partial<Record<MoodId, string>> | undefined, mood: MoodId): string | null => {
		if (!map) return null;
		return map[mood] ?? map.idle ?? Object.values(map).find((v): v is string => typeof v === "string") ?? null;
	};

	return {
		getAvatarForMood(modelId, mood, priority) {
			const custom = pickCustom(customByModel.get(modelId), mood);
			const generated = pickGenerated(generatedByModel.get(modelId), mood);
			if (priority === "live2d-only") {
				return generated ?? custom;
			}
			return custom ?? generated;
		},
		getIllustrationForMood(modelId, mood, priority) {
			const custom = pickCustom(customByModel.get(modelId), mood);
			const generated = pickGenerated(generatedByModel.get(modelId), mood);
			if (priority === "live2d-only") {
				return generated ?? custom;
			}
			return custom ?? generated;
		},
		setCustomAvatars(modelId, avatars) {
			customByModel.set(modelId, { ...avatars });
			notify();
		},
		setGeneratedAvatar(modelId, mood, dataUrl) {
			const existing = generatedByModel.get(modelId) ?? {};
			if (existing[mood] === dataUrl) return;
			generatedByModel.set(modelId, { ...existing, [mood]: dataUrl });
			notify();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}

export const EMPTY_METRICS: LearningMetrics = {
	sessionId: null,
	combo: 0,
	sessionCorrect: 0,
	sessionTotal: 0,
	sessionAccuracy: null,
	overallAccuracy: null,
	todayQuestions: 0,
	planVisited: 0,
	planTotal: 0,
	graphNodes: 0,
	graphChains: 0,
};

/**
 * Convert metrics accuracy into an integer percentage (0..100), or null if unavailable.
 * Supports both 0..100 integer percentages and 0..1 ratios cleanly.
 */
export function resolveAccuracyPercent(metrics: LearningMetrics): number | null {
	if (metrics.sessionTotal > 0) {
		return Math.round((metrics.sessionCorrect / metrics.sessionTotal) * 100);
	}
	const raw = metrics.sessionAccuracy ?? metrics.overallAccuracy;
	if (raw === null || !Number.isFinite(raw)) return null;
	if (raw > 0 && raw <= 1) {
		return Math.round(raw * 100);
	}
	return Math.max(0, Math.min(100, Math.round(raw)));
}

export class CompanionStore {
	settings: GlobalSettings = { ...DEFAULT_GLOBAL_SETTINGS, bubbleEvents: { ...DEFAULT_GLOBAL_SETTINGS.bubbleEvents } };
	models: ModelSummary[] = [];
	activeModelId: string | null = null;
	metrics: LearningMetrics = { ...EMPTY_METRICS };
	modelsDir = "";
	currentMood: MoodId = "idle";
	readonly bundleCache = new Map<string, CompanionModelBundle>();
	readonly avatarCache: AvatarCacheLike;

	private readonly listeners = new Set<() => void>();

	constructor(avatarCache?: AvatarCacheLike) {
		this.avatarCache = avatarCache ?? createMemoryAvatarCache();
	}

	get activeModel(): ModelSummary | null {
		if (!this.activeModelId) return null;
		return this.models.find((m) => m.id === this.activeModelId) ?? null;
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private emit(): void {
		for (const listener of this.listeners) {
			try {
				listener();
			} catch {
				// isolate listener errors
			}
		}
	}

	applyBackendState(state: BackendState): void {
		this.settings = {
			...state.settings,
			bubbleEvents: { ...state.settings.bubbleEvents },
		};
		this.models = state.models;
		this.activeModelId = state.activeModelId ?? state.settings.activeModelId ?? null;
		this.metrics = state.metrics;
		this.modelsDir = state.modelsDir;

		for (const model of state.models) {
			const customAvatars = model.capabilities.customAvatars;
			if (customAvatars && Object.keys(customAvatars).length > 0) {
				this.avatarCache.setCustomAvatars(model.id, customAvatars);
			}
		}

		this.emit();
	}

	setMetrics(metrics: LearningMetrics): void {
		this.metrics = metrics;
		this.emit();
	}

	setCurrentMood(mood: MoodId): void {
		if (this.currentMood === mood) return;
		this.currentMood = mood;
		this.emit();
	}

	updateSettingsLocal(patch: Partial<GlobalSettings>): void {
		this.settings = {
			...this.settings,
			...patch,
			bubbleEvents: patch.bubbleEvents
				? { ...this.settings.bubbleEvents, ...patch.bubbleEvents }
				: { ...this.settings.bubbleEvents },
		};
		if ("activeModelId" in patch) {
			this.activeModelId = patch.activeModelId ?? null;
		}
		this.emit();
	}

	getCachedBundle(modelId: string): CompanionModelBundle | undefined {
		return this.bundleCache.get(modelId);
	}

	setCachedBundle(modelId: string, bundle: CompanionModelBundle): void {
		this.bundleCache.set(modelId, bundle);
		if (bundle.customAvatars && Object.keys(bundle.customAvatars).length > 0) {
			this.avatarCache.setCustomAvatars(modelId, bundle.customAvatars);
		}
	}

	clearBundleCache(modelId?: string): void {
		if (modelId) {
			this.bundleCache.delete(modelId);
		} else {
			this.bundleCache.clear();
		}
	}
}
