import {
	MOOD_IDS,
	type CardAvatarPriority,
	type CompanionModelBundle,
	type ModelProfile,
	type MoodId,
} from "../shared/contract.ts";
import type { Live2DController } from "./cubism-engine.ts";

export type AvatarCacheListener = (modelId: string) => void;

type CustomAvatarMap = Partial<Record<MoodId, string>> & { default?: string };

const live2dHeadshots = new Map<string, Partial<Record<MoodId, string>>>();
const live2dIllustrations = new Map<string, Partial<Record<MoodId, string>>>();
const customAvatarCache = new Map<string, CustomAvatarMap>();
const captureGeneration = new Map<string, number>();
const listeners = new Set<AvatarCacheListener>();

const MOOD_SET: ReadonlySet<string> = new Set<string>(MOOD_IDS);

function normalizePath(p: string): string {
	return p
		.replace(/\\/g, "/")
		.replace(/^(\.\/|\/)+/, "")
		.replace(/\/+/g, "/")
		.toLowerCase();
}

function basename(p: string): string {
	const norm = normalizePath(p);
	const idx = norm.lastIndexOf("/");
	return idx >= 0 ? norm.slice(idx + 1) : norm;
}

function notify(modelId: string): void {
	for (const listener of listeners) {
		try {
			listener(modelId);
		} catch {
			// Isolate listener errors so other cards still update
		}
	}
}

function resolveBundleFileToDataUrl(
	ref: string,
	byPath: Map<string, { mime: string; base64: string }>,
	byBase: Map<string, { mime: string; base64: string }>,
): string | null {
	const trimmed = ref.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith("data:image/")) return trimmed;

	const norm = normalizePath(trimmed);
	const entry = byPath.get(norm) ?? byBase.get(basename(norm));
	if (!entry || !entry.base64) return null;

	const mime = entry.mime || inferImageMime(norm);
	const b64 = entry.base64.startsWith("data:") ? entry.base64 : `data:${mime};base64,${entry.base64}`;
	return b64;
}

function inferImageMime(path: string): string {
	if (path.endsWith(".webp")) return "image/webp";
	if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
	if (path.endsWith(".gif")) return "image/gif";
	if (path.endsWith(".svg")) return "image/svg+xml";
	return "image/png";
}

function normalizeCustomKey(key: string): MoodId | "default" | null {
	const lower = key.trim().toLowerCase();
	if (lower === "default" || lower === "avatar" || lower === "main") return "default";
	if (MOOD_SET.has(lower)) return lower as MoodId;
	const aliases: Record<string, MoodId> = {
		think: "thinking",
		ask: "question",
		confused: "question",
		smile: "happy",
		praise: "happy",
		proud: "happy",
		sad: "encourage",
		comfort: "encourage",
		shy: "encourage",
		shock: "surprised",
		warn: "surprised",
		warning: "surprised",
		notes: "check",
		search: "check",
		angry: "serious",
		strict: "serious",
	};
	return aliases[lower] ?? null;
}

function scheduleNextBatch(fn: () => void): void {
	if (typeof requestAnimationFrame === "function") {
		requestAnimationFrame(() => fn());
	} else {
		setTimeout(fn, 0);
	}
}

/**
 * Subscribe to avatar cache updates (e.g. so open Tavern/Anko cards refresh
 * automatically when custom avatars or Live2D headshots become ready).
 * Returns an unsubscribe function.
 */
export function subscribeAvatarCache(listener: AvatarCacheListener): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/**
 * Resolves the best cached avatar data URL for `(modelId, mood)` according to `priority`.
 */
export function getAvatarForMood(
	modelId: string,
	mood: MoodId,
	priority: CardAvatarPriority,
): string | null {
	if (!modelId) return null;

	const custom = customAvatarCache.get(modelId);
	const headshots = live2dHeadshots.get(modelId);

	if (priority === "custom-first") {
		if (custom?.[mood]) return custom[mood]!;
		if (headshots?.[mood]) return headshots[mood]!;
		if (custom?.default) return custom.default;
		if (headshots?.idle) return headshots.idle;
		if (custom) {
			for (const id of MOOD_IDS) {
				if (custom[id]) return custom[id]!;
			}
		}
		if (headshots) {
			for (const id of MOOD_IDS) {
				if (headshots[id]) return headshots[id]!;
			}
		}
		return null;
	}

	// priority === "live2d-only"
	if (headshots?.[mood]) return headshots[mood]!;
	if (headshots?.idle) return headshots.idle;
	if (headshots) {
		for (const id of MOOD_IDS) {
			if (headshots[id]) return headshots[id]!;
		}
	}
	return null;
}

/**
 * Resolves the large bust/upper-body portrait data URL for standalone mood illustrations.
 */
export function getIllustrationForMood(
	modelId: string,
	mood: MoodId,
	priority: CardAvatarPriority,
): string | null {
	if (!modelId) return null;

	const custom = customAvatarCache.get(modelId);
	const illus = live2dIllustrations.get(modelId);

	if (priority === "custom-first") {
		if (custom?.[mood]) return custom[mood]!;
		if (illus?.[mood]) return illus[mood]!;
		if (custom?.default) return custom.default;
		if (illus?.idle) return illus.idle;
		if (illus) {
			for (const id of MOOD_IDS) {
				if (illus[id]) return illus[id]!;
			}
		}
		return getAvatarForMood(modelId, mood, priority);
	}

	if (illus?.[mood]) return illus[mood]!;
	if (illus?.idle) return illus.idle;
	if (illus) {
		for (const id of MOOD_IDS) {
			if (illus[id]) return illus[id]!;
		}
	}
	return getAvatarForMood(modelId, mood, priority);
}

/**
 * Returns a read-only view of the currently cached Live2D expression headshots for a model.
 */
export function getModelHeadshots(modelId: string): Readonly<Partial<Record<MoodId, string>>> {
	return live2dHeadshots.get(modelId) ?? {};
}

/**
 * Synchronously resolves and caches custom avatar data URLs from `bundle.customAvatars`
 * and `bundle.files`, notifying subscribers if any entries were populated.
 */
export function populateCustomAvatars(modelId: string, bundle: CompanionModelBundle): void {
	const rawCustom = bundle.customAvatars ?? bundle.capabilities?.customAvatars;
	if (!rawCustom || Object.keys(rawCustom).length === 0) {
		return;
	}

	const byPath = new Map<string, { mime: string; base64: string }>();
	const byBase = new Map<string, { mime: string; base64: string }>();
	for (const file of bundle.files) {
		const norm = normalizePath(file.path);
		const record = { mime: file.mime, base64: file.base64 };
		byPath.set(norm, record);
		const base = basename(norm);
		if (!byBase.has(base)) byBase.set(base, record);
	}

	const resolved: CustomAvatarMap = { ...(customAvatarCache.get(modelId) ?? {}) };
	let changed = false;

	for (const [rawKey, rawRef] of Object.entries(rawCustom)) {
		if (typeof rawRef !== "string") continue;
		const key = normalizeCustomKey(rawKey);
		if (!key) continue;
		const dataUrl = resolveBundleFileToDataUrl(rawRef, byPath, byBase);
		if (dataUrl && resolved[key] !== dataUrl) {
			resolved[key] = dataUrl;
			changed = true;
		}
	}

	if (changed) {
		customAvatarCache.set(modelId, resolved);
		notify(modelId);
	}
}

/**
 * Warms up custom avatars immediately from `bundle` and generates/caches Live2D
 * expression headshots for all 8 moods via `controller.captureMoodHeadshot(...)`.
 *
 * Captures `idle` immediately for instant card display, then finishes the remaining
 * moods across short animation-frame batches so initial mount stays smooth.
 */
export function populateFromController(
	modelId: string,
	controller: Live2DController,
	bundle: CompanionModelBundle,
	profile: ModelProfile,
): void {
	if (!modelId || controller.isDisposed()) return;

	// 1. Custom avatars are available synchronously from the bundle
	populateCustomAvatars(modelId, bundle);

	// 2. Bump generation to cancel any in-flight capture loop for this model
	const gen = (captureGeneration.get(modelId) ?? 0) + 1;
	captureGeneration.set(modelId, gen);

	const bucket: Partial<Record<MoodId, string>> = { ...(live2dHeadshots.get(modelId) ?? {}) };
	live2dHeadshots.set(modelId, bucket);
	const illusBucket: Partial<Record<MoodId, string>> = { ...(live2dIllustrations.get(modelId) ?? {}) };
	live2dIllustrations.set(modelId, illusBucket);

	const captureOne = (mood: MoodId): boolean => {
		if (controller.isDisposed() || captureGeneration.get(modelId) !== gen) return false;
		let hit = false;
		const headUrl = controller.captureMoodHeadshot(mood, profile.moodBindings, profile.facing);
		if (headUrl) {
			bucket[mood] = headUrl;
			hit = true;
		}
		const illusUrl = controller.captureMoodIllustration(mood, profile.moodBindings, profile.facing);
		if (illusUrl) {
			illusBucket[mood] = illusUrl;
			hit = true;
		}
		return hit;
	};

	// Capture `idle` immediately so cards can render right away
	if (captureOne("idle")) {
		notify(modelId);
	}

	const remaining: MoodId[] = MOOD_IDS.filter((m) => m !== "idle");
	let cursor = 0;

	const runBatch = () => {
		if (controller.isDisposed() || captureGeneration.get(modelId) !== gen) return;

		let updatedInBatch = false;
		const batchEnd = Math.min(cursor + 2, remaining.length);
		while (cursor < batchEnd) {
			const mood = remaining[cursor++];
			if (mood && captureOne(mood)) {
				updatedInBatch = true;
			}
		}

		if (cursor < remaining.length) {
			if (updatedInBatch) notify(modelId);
			scheduleNextBatch(runBatch);
		} else if (updatedInBatch) {
			notify(modelId);
		}
	};

	if (remaining.length > 0) {
		scheduleNextBatch(runBatch);
	}
}

/**
 * Invalidates cached headshots (and optionally custom avatars) for a model,
 * e.g. when expression bindings or facing change.
 */
export function invalidateModelAvatars(
	modelId: string,
	options: { keepCustom?: boolean } = {},
): void {
	captureGeneration.set(modelId, (captureGeneration.get(modelId) ?? 0) + 1);
	live2dHeadshots.delete(modelId);
	live2dIllustrations.delete(modelId);
	if (!options.keepCustom) {
		customAvatarCache.delete(modelId);
	}
	notify(modelId);
}

/**
 * Clears all cached avatars across all models.
 */
export function clearAvatarCache(): void {
	for (const modelId of new Set([...live2dHeadshots.keys(), ...live2dIllustrations.keys(), ...customAvatarCache.keys()])) {
		captureGeneration.set(modelId, (captureGeneration.get(modelId) ?? 0) + 1);
	}
	live2dHeadshots.clear();
	live2dIllustrations.clear();
	customAvatarCache.clear();
}
