import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { PluginAgentKind, PluginBackendContext } from "learnharness-plugin-api";
import {
	MOOD_IDS,
	sanitizeGlobalSettings,
	sanitizeModelProfile,
	type GlobalSettings,
	type LearningMetrics,
	type ModelProfile,
	type ModelSummary,
	type MoodBinding,
	type MoodEventPayload,
	type MoodId,
} from "./shared/contract.ts";
import {
	autoMapMoodBindings,
	ensureModelsDir,
	importModelZip,
	importModelZipFromBuffer,
	loadModelBundle,
	loadModelFileChunk,
	loadModelManifest,
	openModelsFolder,
	saveModelProfile,
	scanModels,
} from "./backend/models.ts";
import { computeLearningMetrics } from "./backend/metrics.ts";

const SETTINGS_FILE = "settings.json";
const TARGET_AGENTS: PluginAgentKind[] = ["prober", "teacher", "practice"];
const MOOD_SET = new Set<string>(MOOD_IDS);

const SET_COMPANION_MOOD_SCHEMA = Type.Object({
	mood: Type.Union(
		[
			Type.Literal("idle"),
			Type.Literal("thinking"),
			Type.Literal("question"),
			Type.Literal("happy"),
			Type.Literal("encourage"),
			Type.Literal("surprised"),
			Type.Literal("check"),
			Type.Literal("serious"),
		],
		{ description: "Companion mood to express on screen." },
	),
	reason: Type.Optional(Type.String({ description: "Short reason for selecting this mood." })),
	bubble: Type.Optional(Type.String({ description: "Optional concise speech bubble line (1 sentence)." })),
});

export interface BackendStateSnapshot {
	settings: GlobalSettings;
	models: ModelSummary[];
	activeModelId: string | null;
	metrics: LearningMetrics;
	modelsDir: string;
}

function isMoodId(value: unknown): value is MoodId {
	return typeof value === "string" && MOOD_SET.has(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function atomicWriteJson(filePath: string, data: unknown): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
	try {
		fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
		fs.renameSync(tmpPath, filePath);
	} catch (err) {
		try {
			fs.unlinkSync(tmpPath);
		} catch {
			// ignore
		}
		throw err;
	}
}

function loadGlobalSettings(settingsPath: string): GlobalSettings {
	if (!fs.existsSync(settingsPath)) {
		return sanitizeGlobalSettings(null);
	}
	try {
		const raw: unknown = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
		return sanitizeGlobalSettings(raw);
	} catch {
		return sanitizeGlobalSettings(null);
	}
}

function buildCompanionInstructions(settings: GlobalSettings, activeModel: ModelSummary | undefined): string {
	const blocks: string[] = [];

	if (activeModel && activeModel.profile.personaEnabled && activeModel.profile.personaPrompt.trim()) {
		blocks.push(
			[
				`## Active Companion Persona (${activeModel.displayName})`,
				"Apply the following character voice and persona in your interactions with the learner. You MUST strictly preserve all pedagogical standards, factual accuracy, honest correction of mistakes, tool-calling protocols, and Markdown/math formatting standards — never sacrifice accuracy or agree with a wrong claim to stay in character:",
				"",
				activeModel.profile.personaPrompt.trim(),
			].join("\n"),
		);
	}

	const hasCards = settings.cardsEnabled && Boolean(activeModel);
	const hasMoodTool = Boolean(activeModel && activeModel.profile.moodToolEnabled);

	if (hasCards || hasMoodTool) {
		const skillLines: string[] = [
			"## Skill: Companion Mood Illustrations & Emphasis Callouts (Live2D 伴学表现技能)",
			"You have live visual companion affordances built into LearnHarness. Use them deliberately to give explanations rhythm, highlight cognitive turning points, and anchor load-bearing takeaways — while keeping every explanation rigorous and honest.",
			"",
			"### Mood Vocabulary (`mood`)",
			"- `surprised`: cognitive twist, counterexample, \"wait—look at this!\" (惊讶 / 转折 / 反直觉)",
			"- `serious`: common trap, misconception warning, strict condition/invariant (认真 / 警醒 / 避坑)",
			"- `thinking`: pausing to analyze, decomposing a tricky step (思考 / 推演)",
			"- `question`: probing an assumption, asking the learner \"why?\" (疑惑 / 反问)",
			"- `check`: verifying a derivation, recap, sanity check (核对 / 总结)",
			"- `happy`: genuine breakthrough or clean deduction (开心 / 认可)",
			"- `encourage`: steady reassurance after a miss or tough hurdle (鼓励 / 安慰)",
			"- `idle`: calm neutral baseline (平静 / 待机)",
		];

		if (hasCards) {
			skillLines.push(
				"",
				"### 1. Inline Mood Illustration (`companion` block, default / `style: illustration`)",
				"Renders a clean, expressive upper-body portrait (with matching pose + expression) directly in the lesson flow, optionally with a short character reaction line underneath.",
				"**When to use**: Insert right at a **turning point / plot twist** (e.g. \"但是……\", revealing an edge case or counterexample), catching a subtle trap, or punctuating an emotional beat between dense paragraphs.",
				"- Pure visual reaction cut-in (no caption):",
				"```companion",
				"mood: surprised",
				"```",
				"- Cut-in portrait with a crisp 1-line character reaction:",
				"```companion",
				"mood: thinking",
				"style: illustration",
				"text: 等等——如果这里去掉理想气体假设，结论还成立吗？",
				"```",
				"",
				"### 2. Special Emphasis Callout Card (`companion` block with `style: card`)",
				"Renders a highlighted, bordered emphasis box featuring the companion's close-up mood avatar, speaker badge, and learning progress bar.",
				"**When to use**: Use `style: card` explicitly when you want a **high-salience emphasis box** for:",
				"- A single load-bearing takeaway, core definition, or \"don't confuse A with B\" anchor that the learner must remember.",
				"- A punchy misconception warning or targeted encouragement callout after a tough question.",
				"```companion",
				"mood: serious",
				"style: card",
				"text: 关键区分：相关性（correlation）只能说明两者同步变化，绝不能直接推出因果关系。",
				"```",
			);
		}

		if (hasMoodTool) {
			skillLines.push(
				"",
				"### 3. Live On-Screen Companion Reaction (`set_companion_mood` tool)",
				`Call \`set_companion_mood\` (moods: ${MOOD_IDS.join(", ")}) to animate the live Live2D companion standing beside the chat (triggering motion, expression, and an optional 1-sentence floating speech bubble).`,
				"**When to use**: Call at meaningful teaching beats (e.g. `thinking` on a hard problem, `surprised`/`serious` when spotting a misconception, `happy` on a real breakthrough, `encourage` after a miss) without spamming every minor turn.",
			);
		}

		skillLines.push(
			"",
			"### Craft & Restraint Rules",
			"- **Be proactive when a lesson has a twist, pitfall, or core takeaway**: actively combine normal Markdown teaching with a well-placed `companion` illustration or `style: card` emphasis box so the feature shines naturally.",
			"- **Keep it disciplined**: at most **1–2 `companion` blocks per response** (e.g. one twist illustration + one `style: card` summary at most). Never spam blocks on trivial filler.",
			"- **Keep `text:` concise (1–2 sentences of plain prose)**: put multi-line formulas, derivations, tables, and code in normal Markdown outside the `companion` block.",
			"- **Never compromise pedagogy**: never soften a factual correction or replace clear reasoning with an illustration.",
		);

		blocks.push(skillLines.join("\n"));
	}

	return blocks.join("\n\n");
}

function mergeModelProfile(
	current: ModelProfile,
	patch: Record<string, unknown>,
	fallbackName: string,
	autoBindings: Partial<Record<MoodId, MoodBinding>>,
): ModelProfile {
	const mergedMoodBindings: Record<string, unknown> = {};
	for (const mood of MOOD_IDS) {
		if (current.moodBindings[mood]) {
			mergedMoodBindings[mood] = { ...current.moodBindings[mood] };
		}
	}
	if (isPlainObject(patch.moodBindings)) {
		for (const mood of MOOD_IDS) {
			if (mood in patch.moodBindings) {
				const entry = patch.moodBindings[mood];
				if (entry === null || entry === undefined) {
					mergedMoodBindings[mood] = {};
				} else if (isPlainObject(entry)) {
					mergedMoodBindings[mood] = { ...entry };
				}
			}
		}
	}

	const merged: Record<string, unknown> = {
		...current,
		...patch,
		petLayout: {
			...current.petLayout,
			...(isPlainObject(patch.petLayout) ? patch.petLayout : {}),
		},
		panelLayout: {
			...current.panelLayout,
			...(isPlainObject(patch.panelLayout) ? patch.panelLayout : {}),
		},
		bubbleTemplates: {
			...current.bubbleTemplates,
			...(isPlainObject(patch.bubbleTemplates) ? patch.bubbleTemplates : {}),
		},
		moodBindings: mergedMoodBindings,
	};

	return sanitizeModelProfile(merged, fallbackName, autoBindings);
}

export function activate(ctx: PluginBackendContext): () => void {
	const settingsPath = path.join(ctx.dataDirectory, SETTINGS_FILE);
	const modelsDir = ensureModelsDir(ctx.dataDirectory);

	let settings = loadGlobalSettings(settingsPath);
	let models = scanModels(ctx.dataDirectory);

	const reconcileActiveModel = (persistIfChanged: boolean): void => {
		const hasActive =
			settings.activeModelId !== null && models.some((m) => m.id === settings.activeModelId);
		if (!hasActive) {
			const nextActive = models[0]?.id ?? null;
			if (nextActive !== settings.activeModelId) {
				settings = sanitizeGlobalSettings({ ...settings, activeModelId: nextActive });
				if (persistIfChanged) {
					atomicWriteJson(settingsPath, settings);
				}
			}
		}
	};

	reconcileActiveModel(true);

	let unregisterInstructions: (() => void) | null = null;
	let unregisterTools: (() => void) | null = null;

	const getActiveModel = (): ModelSummary | undefined =>
		settings.activeModelId ? models.find((m) => m.id === settings.activeModelId) : undefined;

	const syncAgentIntegrations = (): void => {
		if (unregisterInstructions) {
			unregisterInstructions();
			unregisterInstructions = null;
		}
		if (unregisterTools) {
			unregisterTools();
			unregisterTools = null;
		}
		if (ctx.signal.aborted) return;

		const activeModel = getActiveModel();
		const instructionsText = buildCompanionInstructions(settings, activeModel);
		if (instructionsText.trim()) {
			unregisterInstructions = ctx.registerInstructions({
				agents: TARGET_AGENTS,
				text: instructionsText,
			});
		}

		if (activeModel && activeModel.profile.moodToolEnabled) {
			unregisterTools = ctx.registerTools({
				agents: TARGET_AGENTS,
				create(): AgentTool<any>[] {
					const moodTool: AgentTool<typeof SET_COMPANION_MOOD_SCHEMA, { mood: MoodId }> = {
						name: "set_companion_mood",
						label: "Set Companion Mood",
						description:
							"Animate the on-screen Live2D companion with a matching mood expression/motion and optional 1-sentence speech bubble at key teaching beats (twists, breakthroughs, warnings, encouragement).",
						parameters: SET_COMPANION_MOOD_SCHEMA,
						async execute(_toolCallId, params, signal) {
							if (signal?.aborted) {
								return {
									content: [{ type: "text", text: "Cancelled." }],
									details: { mood: "idle" },
									isError: true,
								};
							}
							const mood: MoodId = isMoodId(params.mood) ? params.mood : "idle";
							const reason =
								typeof params.reason === "string" && params.reason.trim()
									? params.reason.trim()
									: undefined;
							const bubble =
								typeof params.bubble === "string" && params.bubble.trim()
									? params.bubble.trim()
									: undefined;
							const payload: MoodEventPayload = {
								mood,
								...(reason ? { reason } : {}),
								...(bubble ? { bubble } : {}),
								source: "tool",
							};
							ctx.events.emit("mood", payload);
							return {
								content: [{ type: "text", text: "Companion mood updated." }],
								details: { mood },
							};
						},
					};
					return [moodTool];
				},
			});
		}
	};

	syncAgentIntegrations();

	const buildState = (sessionId?: string | null): BackendStateSnapshot => ({
		settings,
		models,
		activeModelId: settings.activeModelId,
		metrics: computeLearningMetrics(ctx.learning, sessionId),
		modelsDir,
	});

	const emitStateChanged = (state: BackendStateSnapshot): void => {
		ctx.events.emit("state-changed", state);
	};

	const unregisters: Array<() => void> = [];

	unregisters.push(
		ctx.handle("getState", (input) => {
			const sessionId =
				isPlainObject(input) && typeof input.sessionId === "string" ? input.sessionId : undefined;
			return buildState(sessionId);
		}),
	);

	unregisters.push(
		ctx.handle("updateGlobalSettings", (input) => {
			if (!isPlainObject(input)) {
				throw new Error("Expected settings patch object.");
			}
			const merged: Record<string, unknown> = {
				...settings,
				...input,
				bubbleEvents: {
					...settings.bubbleEvents,
					...(isPlainObject(input.bubbleEvents) ? input.bubbleEvents : {}),
				},
			};
			settings = sanitizeGlobalSettings(merged);
			if (settings.activeModelId && !models.some((m) => m.id === settings.activeModelId)) {
				models = scanModels(ctx.dataDirectory);
			}
			reconcileActiveModel(false);
			atomicWriteJson(settingsPath, settings);
			syncAgentIntegrations();
			const state = buildState();
			emitStateChanged(state);
			return state;
		}),
	);

	unregisters.push(
		ctx.handle("updateModelProfile", (input) => {
			if (!isPlainObject(input) || typeof input.modelId !== "string" || !isPlainObject(input.patch)) {
				throw new Error("Expected { modelId, patch }.");
			}
			let idx = models.findIndex((m) => m.id === input.modelId);
			if (idx < 0) {
				models = scanModels(ctx.dataDirectory);
				idx = models.findIndex((m) => m.id === input.modelId);
			}
			if (idx < 0) {
				throw new Error(`Model not found: ${input.modelId}`);
			}
			const target = models[idx]!;
			const autoBindings = autoMapMoodBindings(target.capabilities);
			const nextProfile = mergeModelProfile(target.profile, input.patch, target.id, autoBindings);
			saveModelProfile(ctx.dataDirectory, target.id, nextProfile);
			models = scanModels(ctx.dataDirectory);
			reconcileActiveModel(true);
			syncAgentIntegrations();
			const state = buildState();
			emitStateChanged(state);
			return state;
		}),
	);

	unregisters.push(
		ctx.handle("resetMoodBindings", (input) => {
			if (!isPlainObject(input) || typeof input.modelId !== "string") {
				throw new Error("Expected { modelId }.");
			}
			let target = models.find((m) => m.id === input.modelId);
			if (!target) {
				models = scanModels(ctx.dataDirectory);
				target = models.find((m) => m.id === input.modelId);
			}
			if (!target) {
				throw new Error(`Model not found: ${input.modelId}`);
			}
			const nextBindings = autoMapMoodBindings(target.capabilities);
			const nextProfile: ModelProfile = {
				...target.profile,
				moodBindings: nextBindings,
			};
			saveModelProfile(ctx.dataDirectory, target.id, nextProfile);
			models = scanModels(ctx.dataDirectory);
			reconcileActiveModel(true);
			syncAgentIntegrations();
			const state = buildState();
			emitStateChanged(state);
			return state;
		}),
	);

	unregisters.push(
		ctx.handle("rescanModels", () => {
			models = scanModels(ctx.dataDirectory);
			reconcileActiveModel(true);
			syncAgentIntegrations();
			const state = buildState();
			emitStateChanged(state);
			return state;
		}),
	);

	unregisters.push(
		ctx.handle("openModelsFolder", () => {
			openModelsFolder(ctx.dataDirectory);
			return { ok: true, path: modelsDir };
		}),
	);

	const activeZipUploads = new Map<string, { fileName: string; tmpPath: string; bytesWritten: number }>();

	const cleanupZipUpload = (uploadId: string): void => {
		const rec = activeZipUploads.get(uploadId);
		if (!rec) return;
		activeZipUploads.delete(uploadId);
		try {
			fs.unlinkSync(rec.tmpPath);
		} catch {
			// ignore
		}
	};

	unregisters.push(
		ctx.handle("beginZipImport", (input) => {
			if (!isPlainObject(input) || typeof input.fileName !== "string") {
				throw new Error("Expected { fileName }.");
			}
			const uploadId = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
			const tmpPath = path.join(os.tmpdir(), `lh-l2d-zip-${uploadId}.tmp`);
			fs.writeFileSync(tmpPath, Buffer.alloc(0));
			activeZipUploads.set(uploadId, { fileName: input.fileName, tmpPath, bytesWritten: 0 });
			return { uploadId };
		}),
	);

	unregisters.push(
		ctx.handle("appendZipChunk", (input) => {
			if (!isPlainObject(input) || typeof input.uploadId !== "string" || typeof input.base64 !== "string") {
				throw new Error("Expected { uploadId, base64 }.");
			}
			const rec = activeZipUploads.get(input.uploadId);
			if (!rec) {
				throw new Error("Unknown or expired ZIP upload session.");
			}
			const chunkBuf = Buffer.from(input.base64, "base64");
			rec.bytesWritten += chunkBuf.length;
			if (rec.bytesWritten > 256 * 1024 * 1024) {
				cleanupZipUpload(input.uploadId);
				throw new Error("ZIP archive exceeds maximum allowed size (256 MB).");
			}
			fs.appendFileSync(rec.tmpPath, chunkBuf);
			return { ok: true, bytesWritten: rec.bytesWritten };
		}),
	);

	unregisters.push(
		ctx.handle("finishZipImport", (input) => {
			if (!isPlainObject(input) || typeof input.uploadId !== "string") {
				throw new Error("Expected { uploadId }.");
			}
			const rec = activeZipUploads.get(input.uploadId);
			if (!rec) {
				throw new Error("Unknown or expired ZIP upload session.");
			}
			try {
				const zipBuf = fs.readFileSync(rec.tmpPath);
				const imported = importModelZipFromBuffer(ctx.dataDirectory, rec.fileName, zipBuf);
				models = scanModels(ctx.dataDirectory);
				settings = sanitizeGlobalSettings({ ...settings, activeModelId: imported.modelId });
				reconcileActiveModel(false);
				atomicWriteJson(settingsPath, settings);
				syncAgentIntegrations();
				const state = buildState();
				emitStateChanged(state);
				return { ...state, importedModelId: imported.modelId };
			} finally {
				cleanupZipUpload(input.uploadId);
			}
		}),
	);

	unregisters.push(
		ctx.handle("abortZipImport", (input) => {
			if (isPlainObject(input) && typeof input.uploadId === "string") {
				cleanupZipUpload(input.uploadId);
			}
			return { ok: true };
		}),
	);

	unregisters.push(
		ctx.handle("importModelZip", (input) => {
			if (!isPlainObject(input) || typeof input.fileName !== "string" || typeof input.base64 !== "string") {
				throw new Error("Expected { fileName, base64 }.");
			}
			const imported = importModelZip(ctx.dataDirectory, input.fileName, input.base64);
			models = scanModels(ctx.dataDirectory);
			settings = sanitizeGlobalSettings({ ...settings, activeModelId: imported.modelId });
			reconcileActiveModel(false);
			atomicWriteJson(settingsPath, settings);
			syncAgentIntegrations();
			const state = buildState();
			emitStateChanged(state);
			return { ...state, importedModelId: imported.modelId };
		}),
	);

	unregisters.push(
		ctx.handle("loadModelBundle", (input) => {
			const requestedId =
				isPlainObject(input) && typeof input.modelId === "string" && input.modelId.trim()
					? input.modelId.trim()
					: settings.activeModelId;
			if (!requestedId) {
				throw new Error("No model selected.");
			}
			return loadModelBundle(ctx.dataDirectory, requestedId);
		}),
	);

	unregisters.push(
		ctx.handle("loadModelManifest", (input) => {
			const requestedId =
				isPlainObject(input) && typeof input.modelId === "string" && input.modelId.trim()
					? input.modelId.trim()
					: settings.activeModelId;
			if (!requestedId) {
				throw new Error("No model selected.");
			}
			return loadModelManifest(ctx.dataDirectory, requestedId);
		}),
	);

	unregisters.push(
		ctx.handle("loadModelFileChunk", (input) => {
			if (!isPlainObject(input) || typeof input.path !== "string") {
				throw new Error("Expected { modelId, path, offset, length }.");
			}
			const requestedId =
				typeof input.modelId === "string" && input.modelId.trim()
					? input.modelId.trim()
					: settings.activeModelId;
			if (!requestedId) {
				throw new Error("No model selected.");
			}
			const offset = typeof input.offset === "number" ? input.offset : 0;
			const length = typeof input.length === "number" ? input.length : 3 * 1024 * 1024;
			return loadModelFileChunk(ctx.dataDirectory, requestedId, input.path, offset, length);
		}),
	);

	unregisters.push(
		ctx.handle("getMetrics", (input) => {
			const sessionId =
				isPlainObject(input) && typeof input.sessionId === "string"
					? input.sessionId
					: isPlainObject(input) && input.sessionId === null
						? null
						: undefined;
			return computeLearningMetrics(ctx.learning, sessionId);
		}),
	);

	unregisters.push(
		ctx.handle("triggerMood", (input) => {
			if (!isPlainObject(input) || !isMoodId(input.mood)) {
				throw new Error("Expected valid { mood }.");
			}
			const bubble =
				typeof input.bubble === "string" && input.bubble.trim() ? input.bubble.trim() : undefined;
			const reason =
				typeof input.reason === "string" && input.reason.trim() ? input.reason.trim() : undefined;
			const payload: MoodEventPayload = {
				mood: input.mood,
				...(bubble ? { bubble } : {}),
				...(reason ? { reason } : {}),
				source: "manual",
			};
			ctx.events.emit("mood", payload);
			return { ok: true };
		}),
	);

	let disposed = false;
	return () => {
		if (disposed) return;
		disposed = true;
		if (unregisterInstructions) {
			unregisterInstructions();
			unregisterInstructions = null;
		}
		if (unregisterTools) {
			unregisterTools();
			unregisterTools = null;
		}
		for (const uploadId of Array.from(activeZipUploads.keys())) {
			cleanupZipUpload(uploadId);
		}
		for (const dispose of unregisters) {
			dispose();
		}
		unregisters.length = 0;
	};
}
