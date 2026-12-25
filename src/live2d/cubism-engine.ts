import { ensureCubismCore } from "./core-loader.ts";

import { parseExpression, type Expression } from "@mochi2d/anim/expression.js";
import { evaluateCurve, parseMotion, type Motion } from "@mochi2d/anim/motion.js";
import type { LookEntry } from "@mochi2d/anim/effects.js";
import type { ModelInstance } from "@mochi2d/core/eval/instance.js";
import {
	FileNotFoundError,
	normalizePath,
	type FileSource,
} from "@mochi2d/core/io/file-source.js";
import { outputPosition, type Framing } from "@mochi2d/core/render/framing.js";
import { loadLiveModel } from "@mochi2d/lib/load.js";
import type { LiveModel } from "@mochi2d/lib/live-model.js";
import { createGl2Context } from "@mochi2d/render/gl/context.js";
import { readbackRgba } from "@mochi2d/render/gl/readback.js";
import { RenderTarget } from "@mochi2d/render/gl/render-target.js";

import type {
	CompanionModelBundle,
	FacingPreference,
	FramingMode,
	MaxFps,
	MoodBinding,
	MoodId,
} from "../shared/contract.ts";

// ============================================================================
// Public Types
// ============================================================================

export type FacingSide = "left" | "center" | "right";

export interface Live2DTransform {
	scale: number;
	offsetX: number;
	offsetY: number;
}

export interface Live2DStageOptions {
	bundle: CompanionModelBundle;
	maxFps?: MaxFps;
	autoPauseHidden?: boolean;
	mouseTracking?: boolean;
	streamingLipSync?: boolean;
	transform?: Partial<Live2DTransform>;
	framing?: FramingMode;
	brightness?: number;
	facing?: FacingPreference;
	preferredSide?: FacingSide;
	onError?: (err: Error) => void;
}

// ============================================================================
// In-Memory Bundle Utilities & FileSource
// ============================================================================

interface BundleFileEntry {
	bytes: Uint8Array;
	mime: string;
	originalPath: string;
	normalizedPath: string;
}

function normalizeRelPath(input: string): string {
	return input
		.replace(/\\/g, "/")
		.replace(/^(\.\/|\/)+/, "")
		.replace(/\/+/g, "/")
		.toLowerCase();
}

function cleanPosixPath(input: string): string {
	return input
		.replace(/\\/g, "/")
		.replace(/^(\.\/|\/)+/, "")
		.replace(/\/+/g, "/");
}

function dirnamePosix(path: string): string {
	const norm = cleanPosixPath(path);
	const idx = norm.lastIndexOf("/");
	return idx >= 0 ? norm.slice(0, idx) : "";
}

function basenamePosix(path: string): string {
	const norm = cleanPosixPath(path);
	const idx = norm.lastIndexOf("/");
	return idx >= 0 ? norm.slice(idx + 1) : norm;
}

function stripExt(name: string, ext: string): string {
	const lower = name.toLowerCase();
	return lower.endsWith(ext) ? name.slice(0, name.length - ext.length) : name;
}

function base64ToUint8Array(b64: string): Uint8Array {
	const comma = b64.indexOf(",");
	const clean = comma >= 0 && b64.slice(0, comma).includes(";base64") ? b64.slice(comma + 1) : b64;
	const binary = atob(clean);
	const len = binary.length;
	const bytes = new Uint8Array(len);
	for (let i = 0; i < len; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

function clamp(v: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, v));
}

/**
 * Case- and Unicode-normalization-tolerant in-memory FileSource backed by
 * `CompanionModelBundle` so Mochi2D loads all assets with zero network I/O.
 */
class BundleFileSource implements FileSource {
	readonly label: string;
	private readonly exact = new Map<string, Uint8Array>();
	private readonly lower = new Map<string, Uint8Array>();
	private readonly nfcLower = new Map<string, Uint8Array>();
	private readonly byBase = new Map<string, Uint8Array>();

	constructor(label: string) {
		this.label = label;
	}

	add(rawPath: string, bytes: Uint8Array): void {
		let norm: string;
		try {
			norm = normalizePath(rawPath);
		} catch {
			norm = cleanPosixPath(rawPath);
		}
		if (!norm) return;
		this.exact.set(norm, bytes);
		const lo = norm.toLowerCase();
		if (!this.lower.has(lo)) this.lower.set(lo, bytes);
		const nfcLo = norm.normalize("NFC").toLowerCase();
		if (!this.nfcLower.has(nfcLo)) this.nfcLower.set(nfcLo, bytes);
		const base = basenamePosix(norm).normalize("NFC").toLowerCase();
		if (base && !this.byBase.has(base)) this.byBase.set(base, bytes);
	}

	list(): readonly string[] {
		return [...this.exact.keys()].sort();
	}

	async read(path: string): Promise<Uint8Array> {
		let norm: string;
		try {
			norm = normalizePath(path);
		} catch {
			norm = cleanPosixPath(path);
		}
		const hit =
			this.exact.get(norm) ??
			this.lower.get(norm.toLowerCase()) ??
			this.nfcLower.get(norm.normalize("NFC").toLowerCase()) ??
			this.byBase.get(basenamePosix(norm).normalize("NFC").toLowerCase());
		if (!hit) throw new FileNotFoundError(path, this.label);
		return hit;
	}
}

// ============================================================================
// Parameter Mapping & Procedural Micro-Motion Envelopes
// ============================================================================

interface ParamEntry {
	index: number;
	id: string;
	min: number;
	max: number;
	def: number;
}

interface ResolvedParams {
	angleX: ParamEntry | null;
	angleY: ParamEntry | null;
	angleZ: ParamEntry | null;
	eyeBallX: ParamEntry | null;
	eyeBallY: ParamEntry | null;
	eyeLOpen: ParamEntry | null;
	eyeROpen: ParamEntry | null;
	eyeLSmile: ParamEntry | null;
	eyeRSmile: ParamEntry | null;
	mouthOpenY: ParamEntry | null;
	mouthForm: ParamEntry | null;
	browLY: ParamEntry | null;
	browRY: ParamEntry | null;
	cheek: ParamEntry | null;
	breath: ParamEntry | null;
	bodyAngleX: ParamEntry | null;
	bodyAngleY: ParamEntry | null;
	bodyAngleZ: ParamEntry | null;
}

interface ProceduralPose {
	angleX: number;
	angleY: number;
	angleZ: number;
	bodyAngleX: number;
	bodyAngleZ: number;
	eyeBallX: number;
	eyeBallY: number;
	eyeSmile: number;
	eyeOpenBias: number;
	mouthForm: number;
	mouthOpen: number;
	browY: number;
	cheek: number;
}

const ZERO_POSE: ProceduralPose = {
	angleX: 0,
	angleY: 0,
	angleZ: 0,
	bodyAngleX: 0,
	bodyAngleZ: 0,
	eyeBallX: 0,
	eyeBallY: 0,
	eyeSmile: 0,
	eyeOpenBias: 0,
	mouthForm: 0,
	mouthOpen: 0,
	browY: 0,
	cheek: 0,
};

function evaluateProceduralMoodPose(mood: MoodId, elapsed: number, duration: number): ProceduralPose {
	const norm = clamp(elapsed / Math.max(0.2, duration), 0, 1);
	const attack = clamp(elapsed / 0.24, 0, 1);
	const attackEase = 1 - (1 - attack) * (1 - attack);
	const release = norm > 0.65 ? 1 - (norm - 0.65) / 0.35 : 1;
	const releaseEase = release * release * (3 - 2 * release);
	const env = attackEase * releaseEase;

	switch (mood) {
		case "thinking":
			return {
				...ZERO_POSE,
				angleX: 7.5 * env,
				angleY: 6.0 * env + Math.sin(elapsed * 2.1) * 1.6 * env,
				angleZ: 11.5 * env,
				bodyAngleX: 2.5 * env,
				bodyAngleZ: 3.5 * env,
				eyeBallX: 0.35 * env,
				eyeBallY: 0.4 * env,
				mouthForm: -0.15 * env,
				browY: 0.15 * env,
			};
		case "question":
			return {
				...ZERO_POSE,
				angleX: -6.5 * env,
				angleY: 5.5 * env,
				angleZ: -13.0 * env,
				bodyAngleZ: -3.5 * env,
				eyeBallX: -0.15 * env,
				eyeBallY: 0.2 * env,
				browY: 0.42 * env,
				mouthForm: -0.1 * env,
				mouthOpen: 0.12 * env,
			};
		case "happy": {
			const doubleNod = Math.sin(elapsed * Math.PI * 2.4) * Math.exp(-elapsed * 1.15);
			const sway = Math.sin(elapsed * Math.PI * 1.6) * env;
			return {
				...ZERO_POSE,
				angleY: 5.0 * env + doubleNod * 9.0,
				angleZ: sway * 6.5,
				bodyAngleZ: sway * 4.5,
				eyeSmile: 0.85 * env,
				mouthForm: 0.75 * env,
				mouthOpen: 0.18 * env,
				cheek: 0.55 * env,
				browY: 0.25 * env,
			};
		}
		case "encourage": {
			const slowNod = Math.sin(elapsed * Math.PI * 1.35) * Math.exp(-elapsed * 0.8);
			return {
				...ZERO_POSE,
				angleY: -3.0 * env - slowNod * 7.5,
				angleZ: 6.5 * env,
				bodyAngleZ: 2.8 * env,
				eyeSmile: 0.55 * env,
				mouthForm: 0.55 * env,
				cheek: 0.3 * env,
				browY: 0.15 * env,
			};
		}
		case "surprised": {
			const pop = Math.sin(clamp(elapsed / 0.45, 0, 1) * Math.PI);
			return {
				...ZERO_POSE,
				angleY: 10.5 * env + pop * 5.0,
				angleZ: -4.5 * env,
				bodyAngleZ: -3.0 * env,
				eyeOpenBias: 0.25 * env,
				browY: 0.65 * env,
				mouthOpen: 0.38 * env,
			};
		}
		case "check":
			return {
				...ZERO_POSE,
				angleX: -5.0 * env,
				angleY: -10.5 * env + Math.sin(elapsed * 2.6) * 1.5 * env,
				angleZ: -4.0 * env,
				bodyAngleX: -2.0 * env,
				eyeBallY: -0.45 * env,
				mouthForm: 0.1 * env,
			};
		case "serious":
			return {
				...ZERO_POSE,
				angleY: -6.0 * env,
				angleZ: -3.5 * env,
				bodyAngleX: 2.0 * env,
				bodyAngleZ: -2.5 * env,
				browY: -0.55 * env,
				mouthForm: -0.35 * env,
				eyeOpenBias: -0.08 * env,
			};
		case "idle":
		default:
			return ZERO_POSE;
	}
}

function getStaticMoodFacialCue(mood: MoodId): ProceduralPose {
	switch (mood) {
		case "happy":
			return {
				...ZERO_POSE,
				angleY: 4,
				angleZ: 5,
				eyeSmile: 0.85,
				mouthForm: 0.8,
				mouthOpen: 0.2,
				cheek: 0.5,
				browY: 0.25,
			};
		case "encourage":
			return {
				...ZERO_POSE,
				angleY: 2,
				angleZ: 6,
				eyeSmile: 0.55,
				mouthForm: 0.6,
				cheek: 0.3,
				browY: 0.15,
			};
		case "thinking":
			return {
				...ZERO_POSE,
				angleX: 6,
				angleY: 5,
				angleZ: 10,
				eyeBallX: 0.3,
				eyeBallY: 0.35,
				mouthForm: -0.15,
				browY: 0.1,
			};
		case "question":
			return { ...ZERO_POSE, angleX: -6, angleY: 4, angleZ: -11, browY: 0.45, mouthOpen: 0.14 };
		case "surprised":
			return { ...ZERO_POSE, angleY: 8, angleZ: -4, browY: 0.65, eyeOpenBias: 0.25, mouthOpen: 0.4 };
		case "check":
			return { ...ZERO_POSE, angleX: -4, angleY: -8, angleZ: -3, eyeBallY: -0.35, mouthForm: 0.1 };
		case "serious":
			return { ...ZERO_POSE, angleY: -5, angleZ: -3, browY: -0.55, mouthForm: -0.35, eyeOpenBias: -0.08 };
		case "idle":
		default:
			return { ...ZERO_POSE, mouthForm: 0.15 };
	}
}

// ============================================================================
// Live2DController (powered by MIT Mochi2D WebGL2 runtime)
// ============================================================================

const PRIORITY_IDLE = 1;
const PRIORITY_NORMAL = 2;
const TEXTURE_BUDGET_BYTES = 128 * 1024 * 1024; // 128 MiB cap (auto-downscales 4K/8K VTS sheets cleanly)

export class Live2DController {
	private readonly canvas: HTMLCanvasElement;
	private readonly gl: WebGL2RenderingContext;
	private readonly liveModel: LiveModel;
	private readonly expressions: Map<string, Expression>;
	private readonly motionSourceMap: Map<
		string,
		{ entry: BundleFileEntry; fadeIn?: number; fadeOut?: number }
	>;
	private readonly motionCache = new Map<string, Motion>();
	private readonly motionKeys: string[];
	private readonly params: ResolvedParams;
	private readonly lipSyncIds: string[];
	private readonly brightnessTints: Float32Array;
	private readonly hitPixel = new Uint8Array(4);

	private maxFps: MaxFps;
	private autoPauseHidden: boolean;
	private mouseTracking: boolean;
	private streamingLipSync: boolean;
	private framing: FramingMode;
	private brightness: number;
	private facing: FacingPreference;
	private preferredSide: FacingSide;
	private transform: Live2DTransform;
	private readonly onError?: (err: Error) => void;
	private neutralBounds: { minX: number; maxX: number; minY: number; maxY: number } | null = null;
	private lastFraming: Framing | null = null;
	private portraitTarget: RenderTarget | null = null;

	private disposed = false;
	private paused = false;
	private rafId: number | null = null;
	private lastFrameTimeMs = 0;
	private lastRenderTimeMs = 0;
	private elapsedTotalSec = 0;

	// Pointer tracking state
	private pointerTargetX = 0;
	private pointerTargetY = 0;

	// Procedural blink state (fallback when model has no EyeBlink group)
	private procBlinkPhase: "open" | "closing" | "closed" | "opening" = "open";
	private procBlinkTimer = 2.4;

	// Mood & procedural micro-motion state
	private currentMood: MoodId = "idle";
	private currentBindings: Partial<Record<MoodId, MoodBinding>> | undefined;
	private currentMoodHasExpression = false;
	private procMoodActive = false;
	private procMoodElapsed = 0;
	private procMoodDuration = 2.0;
	private idleMotionKey: string | null = null;

	// Streaming lip-sync state
	private speakingActive = false;
	private speakingWeight = 0;
	private speakingPhaseSec = 0;

	// Visibility listener
	private readonly handleVisibilityChange: () => void;

	private constructor(args: {
		canvas: HTMLCanvasElement;
		gl: WebGL2RenderingContext;
		liveModel: LiveModel;
		expressions: Map<string, Expression>;
		motionSourceMap: Map<string, { entry: BundleFileEntry; fadeIn?: number; fadeOut?: number }>;
		motionKeys: string[];
		params: ResolvedParams;
		lipSyncIds: string[];
		options: Live2DStageOptions;
	}) {
		this.canvas = args.canvas;
		this.gl = args.gl;
		this.liveModel = args.liveModel;
		this.expressions = args.expressions;
		this.motionSourceMap = args.motionSourceMap;
		this.motionKeys = args.motionKeys;
		this.params = args.params;
		this.lipSyncIds = args.lipSyncIds;

		const meshCount = this.liveModel.runtime.model.meshes.ids.length;
		this.brightnessTints = new Float32Array(meshCount * 4);

		this.maxFps = args.options.maxFps ?? 30;
		this.autoPauseHidden = args.options.autoPauseHidden ?? true;
		this.mouseTracking = args.options.mouseTracking ?? true;
		this.streamingLipSync = args.options.streamingLipSync ?? true;
		this.framing = args.options.framing ?? "half";
		this.brightness = clamp(args.options.brightness ?? 0.9, 0.6, 1.1);
		this.facing = args.options.facing ?? "C";
		this.preferredSide = args.options.preferredSide ?? "right";
		this.onError = args.options.onError;
		this.transform = {
			scale: clamp(args.options.transform?.scale ?? 1, 0.4, 2.5),
			offsetX: clamp(args.options.transform?.offsetX ?? 0, -1, 1),
			offsetY: clamp(args.options.transform?.offsetY ?? 0, -1, 1),
		};

		this.refreshBrightnessTints();

		// Let our directional playMood loop manage idle motions instead of Mochi2D's random Idle picker
		this.liveModel.runtime.setEffect("idle", false);
		this.liveModel.runtime.setEffect("look", true);

		// Compute neutral visible bounds once after initial evaluation
		this.liveModel.runtime.evaluate();
		this.liveModel.renderer.update(this.liveModel.instance);
		this.neutralBounds = computeVisibleModelBounds(this.liveModel.instance);

		this.handleVisibilityChange = () => {
			if (this.disposed) return;
			if (this.autoPauseHidden && document.visibilityState === "hidden") {
				this.stopLoop();
			} else if (!this.paused) {
				this.lastFrameTimeMs = performance.now();
				this.startLoop();
			}
		};
		if (typeof document !== "undefined") {
			document.addEventListener("visibilitychange", this.handleVisibilityChange);
		}

		// Find default idle motion if one exists in model3.json or bundle
		this.idleMotionKey = this.findDefaultIdleMotionKey();

		// Initial resize from canvas client dimensions if available
		const rectW = this.canvas.clientWidth || this.canvas.width || 280;
		const rectH = this.canvas.clientHeight || this.canvas.height || 360;
		this.resize(rectW, rectH);

		// Render one initial frame synchronously and begin animation loop
		this.stepAndRender(0.016);
		this.startLoop();
	}

	/**
	 * Factory: checks WebGL2 readiness, loads the in-memory bundle into the pure MIT
	 * Mochi2D runtime, uploads textures, and starts the render loop.
	 */
	public static async create(
		canvas: HTMLCanvasElement,
		options: Live2DStageOptions,
	): Promise<Live2DController> {
		await ensureCubismCore();

		const { bundle } = options;
		const modelDir = dirnamePosix(bundle.modelFile);
		const settingsFileName = basenamePosix(bundle.modelFile) || "model.model3.json";

		// 1. Decode all files in bundle into in-memory Uint8Arrays and populate BundleFileSource
		const source = new BundleFileSource(bundle.id);
		const fileMap = new Map<string, BundleFileEntry>();
		const basenameMap = new Map<string, BundleFileEntry>();

		const modelJsonBytes = new TextEncoder().encode(JSON.stringify(bundle.modelJson ?? {}));
		source.add(settingsFileName, modelJsonBytes);

		for (const file of bundle.files) {
			const bytes = file.buffer ? new Uint8Array(file.buffer) : base64ToUint8Array(file.base64);
			const cleanPath = cleanPosixPath(file.path);
			const normalizedPath = normalizeRelPath(file.path);
			const entry: BundleFileEntry = {
				bytes,
				mime: file.mime,
				originalPath: file.path,
				normalizedPath,
			};
			fileMap.set(normalizedPath, entry);
			source.add(cleanPath, bytes);
			if (modelDir && normalizedPath.startsWith(`${modelDir.toLowerCase()}/`)) {
				const relToModelDir = cleanPath.slice(modelDir.length + 1);
				if (relToModelDir) source.add(relToModelDir, bytes);
			}
			const base = basenamePosix(normalizedPath);
			if (!basenameMap.has(base)) {
				basenameMap.set(base, entry);
			}
		}

		const lookupFile = (refPath: string): BundleFileEntry | undefined => {
			if (!refPath) return undefined;
			const clean = normalizeRelPath(refPath);
			if (modelDir) {
				const joined = normalizeRelPath(`${modelDir}/${clean}`);
				const hitJoined = fileMap.get(joined);
				if (hitJoined) return hitJoined;
			}
			const direct = fileMap.get(clean);
			if (direct) return direct;
			return basenameMap.get(basenamePosix(clean));
		};

		// 2. Create WebGL2 context (preserveDrawingBuffer: true enables pixel-accurate click-through)
		const gl = createGl2Context(canvas, {
			alpha: true,
			premultipliedAlpha: true,
			preserveDrawingBuffer: true,
			antialias: true,
			stencil: true,
		});
		if (gl.isContextLost()) {
			throw new Error("Unable to initialize WebGL2 context for Live2D canvas.");
		}

		const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
		const initW = Math.max(1, canvas.width || Math.round((canvas.clientWidth || 280) * dpr));
		const initH = Math.max(1, canvas.height || Math.round((canvas.clientHeight || 360) * dpr));
		canvas.width = initW;
		canvas.height = initH;

		// 3. Load LiveModel (runtime + textures + WebGL2 renderer) completely in-memory
		const liveModel = await loadLiveModel(gl, source, settingsFileName, {
			masks: "atlas",
			maskMeshes: "active",
			textureBudget: TEXTURE_BUDGET_BYTES,
			runtime: {
				lookThroughPhysics: true,
				stopClearsPriority: true,
				holdPhysicsInZeroSteps: true,
				animation: { settle: true },
			},
		});

		const runtime = liveModel.runtime;
		const params = resolveModelParameters(runtime.model);

		// Support legacy Cubism 2/3 uppercase parameter names in Mochi2D Look when modern IDs are absent
		runtime.animator.look.entries = patchLegacyLookEntries(
			runtime.animator.look.entries,
			params,
			runtime.model.parameters.ids,
		);

		// Resolve LipSync parameter IDs
		const lipSyncIds: string[] = [];
		const lipGroup = runtime.settings.groups.find((g) => g.target === "Parameter" && g.name === "LipSync");
		if (lipGroup) {
			for (const id of lipGroup.ids) {
				if (id) lipSyncIds.push(id);
			}
		}
		if (lipSyncIds.length === 0 && params.mouthOpenY) {
			lipSyncIds.push(params.mouthOpenY.id);
		}

		// 4. Pre-parse Expressions (both model3.json + loose VTS *.exp3.json files)
		const expressions = new Map<string, Expression>();
		const loadedExprPaths = new Set<string>();

		const registerExpression = (keys: string[], entry: BundleFileEntry) => {
			try {
				const expr = parseExpression(entry.bytes, keys[0] ?? entry.originalPath);
				for (const k of keys) {
					if (!k) continue;
					expressions.set(k, expr);
					expressions.set(k.toLowerCase(), expr);
					expressions.set(normalizeRelPath(k), expr);
				}
			} catch {
				// Ignore malformed expression file
			}
		};

		for (const ref of runtime.settings.expressions) {
			const entry = lookupFile(ref.file);
			if (!entry) continue;
			loadedExprPaths.add(entry.normalizedPath);
			const stem = stripExt(basenamePosix(entry.originalPath), ".exp3.json");
			registerExpression([ref.name, ref.file, entry.originalPath, entry.normalizedPath, stem], entry);
		}
		for (const entry of fileMap.values()) {
			if (!entry.normalizedPath.endsWith(".exp3.json") || loadedExprPaths.has(entry.normalizedPath)) continue;
			const stem = stripExt(basenamePosix(entry.originalPath), ".exp3.json");
			registerExpression([stem, entry.originalPath, entry.normalizedPath, basenamePosix(entry.originalPath)], entry);
		}

		// 5. Index Motions (lazy-parsed on first play to keep mount fast)
		const motionSourceMap = new Map<
			string,
			{ entry: BundleFileEntry; fadeIn?: number; fadeOut?: number }
		>();
		const motionKeysSet = new Set<string>();

		const registerMotionSource = (
			keys: string[],
			entry: BundleFileEntry,
			fadeIn?: number,
			fadeOut?: number,
		) => {
			const record = { entry, fadeIn, fadeOut };
			motionKeysSet.add(entry.normalizedPath);
			for (const k of keys) {
				if (!k) continue;
				const norm = normalizeRelPath(k);
				if (!motionSourceMap.has(k)) motionSourceMap.set(k, record);
				if (!motionSourceMap.has(norm)) motionSourceMap.set(norm, record);
			}
		};

		for (const group of runtime.settings.motions) {
			for (let idx = 0; idx < group.entries.length; idx++) {
				const item = group.entries[idx];
				if (!item) continue;
				const entry = lookupFile(item.file);
				if (!entry) continue;
				const stem = stripExt(basenamePosix(entry.originalPath), ".motion3.json");
				registerMotionSource(
					[
						item.file,
						entry.originalPath,
						entry.normalizedPath,
						`${group.group}:${idx}`,
						`${group.group}_${idx}`,
						stem,
						basenamePosix(entry.originalPath),
					],
					entry,
					item.fadeInTime,
					item.fadeOutTime,
				);
			}
		}
		for (const entry of fileMap.values()) {
			if (!entry.normalizedPath.endsWith(".motion3.json")) continue;
			const stem = stripExt(basenamePosix(entry.originalPath), ".motion3.json");
			registerMotionSource([entry.originalPath, entry.normalizedPath, stem, basenamePosix(entry.originalPath)], entry);
		}

		return new Live2DController({
			canvas,
			gl,
			liveModel,
			expressions,
			motionSourceMap,
			motionKeys: Array.from(motionKeysSet),
			params,
			lipSyncIds,
			options,
		});
	}

	// ========================================================================
	// Public Control API
	// ========================================================================

	public isDisposed(): boolean {
		return this.disposed;
	}

	public setPointerTarget(nx: number, ny: number): void {
		this.pointerTargetX = clamp(Number.isFinite(nx) ? nx : 0, -1, 1);
		this.pointerTargetY = clamp(Number.isFinite(ny) ? ny : 0, -1, 1);
		if (this.mouseTracking && !this.disposed) {
			this.liveModel.runtime.lookAt(this.pointerTargetX, this.pointerTargetY);
		}
	}

	public setSpeaking(active: boolean): void {
		this.speakingActive = Boolean(active);
	}

	public setPaused(paused: boolean): void {
		if (this.disposed) return;
		this.paused = paused;
		if (paused) {
			this.stopLoop();
		} else if (!this.autoPauseHidden || typeof document === "undefined" || document.visibilityState !== "hidden") {
			this.lastFrameTimeMs = performance.now();
			this.startLoop();
		}
	}

	public updateOptions(
		partial: Partial<
			Pick<
				Live2DStageOptions,
				"maxFps" | "autoPauseHidden" | "mouseTracking" | "streamingLipSync" | "framing" | "brightness" | "facing" | "preferredSide"
			>
		>,
	): void {
		const prevDir = this.resolveFacingCode(this.facing, this.preferredSide);
		if (partial.maxFps !== undefined) this.maxFps = partial.maxFps;
		if (partial.autoPauseHidden !== undefined) {
			this.autoPauseHidden = partial.autoPauseHidden;
			if (!this.autoPauseHidden && !this.paused && !this.disposed) {
				this.startLoop();
			}
		}
		if (partial.mouseTracking !== undefined) {
			this.mouseTracking = partial.mouseTracking;
			if (!this.mouseTracking) {
				this.pointerTargetX = 0;
				this.pointerTargetY = 0;
				if (!this.disposed) {
					this.liveModel.runtime.releaseLook();
				}
			}
		}
		if (partial.streamingLipSync !== undefined) this.streamingLipSync = partial.streamingLipSync;
		if (partial.framing !== undefined) this.framing = partial.framing;
		if (partial.brightness !== undefined && Number.isFinite(partial.brightness)) {
			this.brightness = clamp(partial.brightness, 0.6, 1.1);
			this.refreshBrightnessTints();
		}
		if (partial.facing !== undefined) this.facing = partial.facing;
		if (partial.preferredSide !== undefined) this.preferredSide = partial.preferredSide;

		const nextDir = this.resolveFacingCode(this.facing, this.preferredSide);
		if (!this.disposed && nextDir !== prevDir) {
			this.playMood(this.currentMood, this.currentBindings, this.facing, this.preferredSide);
		}
		if (!this.disposed && (this.paused || this.rafId === null)) {
			this.renderCurrentFrame();
		}
	}

	/**
	 * Fast CPU drawable bounding-box precheck followed by pixel-accurate alpha hit test
	 * against the rendered WebGL2 canvas. Returns true only on opaque character pixels.
	 */
	public hitTestClientPoint(clientX: number, clientY: number): boolean {
		if (this.disposed || this.canvas.width <= 0 || this.canvas.height <= 0) return false;
		const rect = this.canvas.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return false;
		if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
			return false;
		}
		const nx = (clientX - rect.left) / rect.width;
		const ny = (clientY - rect.top) / rect.height;
		const pxTop = clamp(Math.floor(nx * this.canvas.width), 0, this.canvas.width - 1);
		const pyTop = clamp(Math.floor(ny * this.canvas.height), 0, this.canvas.height - 1);

		// Fast zero-GPU-stall rejection outside all visible drawables
		if (this.lastFraming) {
			const [mx, my] = outputPosition(this.lastFraming, pxTop + 0.5, pyTop + 0.5);
			if (!this.liveModel.runtime.drawableAt(mx, my)) {
				return false;
			}
		}

		const pyGl = clamp(Math.floor((1 - ny) * this.canvas.height), 0, this.canvas.height - 1);
		try {
			this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
			this.gl.readPixels(pxTop, pyGl, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, this.hitPixel);
			return (this.hitPixel[3] ?? 0) > 14;
		} catch {
			return false;
		}
	}

	public setTransform(transform: Partial<Live2DTransform>): void {
		if (transform.scale !== undefined && Number.isFinite(transform.scale)) {
			this.transform.scale = clamp(transform.scale, 0.4, 2.5);
		}
		if (transform.offsetX !== undefined && Number.isFinite(transform.offsetX)) {
			this.transform.offsetX = clamp(transform.offsetX, -1, 1);
		}
		if (transform.offsetY !== undefined && Number.isFinite(transform.offsetY)) {
			this.transform.offsetY = clamp(transform.offsetY, -1, 1);
		}
		if (!this.disposed && (this.paused || this.rafId === null)) {
			this.renderCurrentFrame();
		}
	}

	public resize(cssWidth: number, cssHeight: number): void {
		if (this.disposed) return;
		const w = Math.max(1, Math.round(Number.isFinite(cssWidth) ? cssWidth : 280));
		const h = Math.max(1, Math.round(Number.isFinite(cssHeight) ? cssHeight : 360));
		const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
		const pixelW = Math.max(1, Math.round(w * dpr));
		const pixelH = Math.max(1, Math.round(h * dpr));

		if (this.canvas.width !== pixelW || this.canvas.height !== pixelH) {
			this.canvas.width = pixelW;
			this.canvas.height = pixelH;
		}
		this.gl.viewport(0, 0, pixelW, pixelH);

		if (this.paused || this.rafId === null) {
			this.renderCurrentFrame();
		}
	}

	/**
	 * Plays the bound motion & expression for `mood` (with directional `_L`/`_C`/`_R`
	 * sibling resolution) and layers a procedural micro-motion envelope when no
	 * motion file is bound so 0-motion VTS models stay expressive and alive.
	 */
	public playMood(
		mood: MoodId,
		bindings?: Partial<Record<MoodId, MoodBinding>>,
		facing?: FacingPreference,
		preferredSide?: FacingSide,
	): void {
		if (this.disposed) return;

		this.currentMood = mood;
		if (bindings !== undefined) this.currentBindings = bindings;
		const effectiveFacing = facing ?? this.facing;
		const effectiveSide = preferredSide ?? this.preferredSide;
		const binding = (bindings ?? this.currentBindings)?.[mood];
		const runtime = this.liveModel.runtime;

		// 1. Expression
		const expr = this.resolveExpression(binding?.expression);
		this.currentMoodHasExpression = Boolean(expr);
		if (expr) {
			runtime.playExpression(expr);
		} else if (mood === "idle") {
			runtime.clearExpression({ fadeOut: 0.25 });
		}

		// 2. Motion (with directional suffix resolution)
		let motionStarted = false;
		if (binding?.motion) {
			const resolvedKey = this.resolveDirectionalMotionKey(binding.motion, effectiveFacing, effectiveSide);
			const motionInfo = resolvedKey ? this.getOrCreateMotion(resolvedKey) : null;
			if (motionInfo) {
				runtime.playMotion(motionInfo.motion, {
					priority: mood === "idle" ? PRIORITY_IDLE : PRIORITY_NORMAL,
					loop: mood === "idle",
					fadeIn: motionInfo.fadeIn,
					fadeOut: motionInfo.fadeOut,
				});
				motionStarted = true;
				if (mood === "idle") {
					this.idleMotionKey = resolvedKey;
				}
			}
		} else if (mood === "idle" && this.idleMotionKey) {
			const resolvedIdle = this.resolveDirectionalMotionKey(this.idleMotionKey, effectiveFacing, effectiveSide);
			const motionInfo = resolvedIdle ? this.getOrCreateMotion(resolvedIdle) : null;
			if (motionInfo) {
				runtime.playMotion(motionInfo.motion, {
					priority: PRIORITY_IDLE,
					loop: true,
					fadeIn: motionInfo.fadeIn,
					fadeOut: motionInfo.fadeOut,
				});
				motionStarted = true;
			}
		}

		// 3. Procedural micro-motion envelope (always runs when no motion file is bound)
		if (!motionStarted) {
			this.procMoodActive = mood !== "idle";
			this.procMoodElapsed = 0;
			this.procMoodDuration = mood === "surprised" ? 1.5 : mood === "happy" ? 2.1 : 2.3;
		} else {
			this.procMoodActive = false;
		}
	}

	/**
	 * Captures a crisp 200x200 upper-face portrait data URL (`image/webp`, fallback `image/png`)
	 * for compact emphasis card avatars offscreen with zero live-canvas flicker.
	 */
	public captureMoodHeadshot(
		mood: MoodId,
		bindings?: Partial<Record<MoodId, MoodBinding>>,
		facing?: FacingPreference,
	): string | null {
		return this.captureMoodPortrait(mood, bindings, facing, "headshot");
	}

	/**
	 * Captures a large, high-resolution 360x360 square bust/upper-body portrait data URL
	 * (with peak bound motion pose + expression) offscreen with zero live-canvas flicker.
	 */
	public captureMoodIllustration(
		mood: MoodId,
		bindings?: Partial<Record<MoodId, MoodBinding>>,
		facing?: FacingPreference,
	): string | null {
		return this.captureMoodPortrait(mood, bindings, facing, "illustration");
	}

	private applyMotionPoseForPortrait(instance: ModelInstance, motion: Motion, mood: MoodId): void {
		const model = this.liveModel.runtime.model;
		const paramIds = model.parameters.ids;
		const paramDefaults = model.parameters.defaults;
		const paramMins = model.parameters.min;
		const paramMaxs = model.parameters.max;
		const partIds = model.parts.ids;
		const partDefaults = model.parts.initialOpacity;

		const paramIndexById = new Map<string, number>();
		for (let i = 0; i < paramIds.length; i++) {
			const id = paramIds[i];
			if (id && !paramIndexById.has(id)) paramIndexById.set(id, i);
		}
		const partIndexById = new Map<string, number>();
		for (let i = 0; i < partIds.length; i++) {
			const id = partIds[i];
			if (id && !partIndexById.has(id)) partIndexById.set(id, i);
		}

		const rawDur = motion.duration;
		const duration = rawDur > 0 && Number.isFinite(rawDur) ? rawDur : 1.5;

		const freeValues = new Map<string, number>();

		const evalAt = (sampleTime: number): void => {
			freeValues.clear();
			for (let i = 0; i < paramIds.length; i++) {
				instance.setParameter(i, paramDefaults[i] ?? 0);
			}
			for (let i = 0; i < partIds.length; i++) {
				instance.setPartOpacity(i, partDefaults[i] ?? 1);
			}
			for (const curve of motion.curves) {
				if (curve.target === "Parameter") {
					const val = evaluateCurve(curve, sampleTime, motion.restricted);
					const pIdx = paramIndexById.get(curve.id);
					if (pIdx !== undefined) {
						instance.setParameter(pIdx, val);
					} else {
						freeValues.set(curve.id, val);
					}
				} else if (curve.target === "PartOpacity") {
					const val = evaluateCurve(curve, sampleTime, motion.restricted);
					const partIdx = partIndexById.get(curve.id);
					if (partIdx !== undefined) {
						instance.setPartOpacity(partIdx, clamp(val, 0, 1));
					}
					freeValues.set(curve.id, val);
				}
			}
		};

		if (mood === "idle") {
			const idleT = clamp(duration * 0.35, 0.15, Math.max(0.15, duration - 0.05));
			evalAt(idleT);
		} else {
			// Sample 5 timestamps across the middle of the motion and pick the most expressive pose
			const fractions = [0.22, 0.35, 0.48, 0.6, 0.72];
			let bestTime = clamp(duration * 0.45, 0.15, Math.max(0.15, duration - 0.05));
			let bestScore = -1;

			for (const frac of fractions) {
				const t = clamp(duration * frac, 0.15, Math.max(0.15, duration - 0.05));
				evalAt(t);
				let score = 0;
				for (let i = 0; i < paramIds.length; i++) {
					const name = (paramIds[i] ?? "").toLowerCase();
					if (
						name.includes("eye") ||
						name.includes("blink") ||
						name.includes("mouth") ||
						name.includes("lip") ||
						name.includes("breath")
					) {
						continue;
					}
					const span = Math.max(0.01, (paramMaxs[i] ?? 1) - (paramMins[i] ?? 0));
					const delta = Math.abs((instance.parameterValues[i] ?? 0) - (paramDefaults[i] ?? 0)) / span;
					if (delta < 0.01) continue;
					const isBodyOrArm =
						name.includes("arm") ||
						name.includes("hand") ||
						name.includes("shoulder") ||
						name.includes("body") ||
						name.includes("angle") ||
						name.includes("pose");
					score += delta * (isBodyOrArm ? 2.5 : 1.0);
				}
				if (score > bestScore) {
					bestScore = score;
					bestTime = t;
				}
			}
			evalAt(bestTime);
		}

		// Snap mutually exclusive pose parts (e.g. swapped gesturing arms) cleanly
		const poseRig = this.liveModel.runtime.animator.pose;
		if (poseRig) {
			for (const group of poseRig.file.groups) {
				if (group.length === 0) continue;
				let visibleIdx = group.findIndex((entry) => {
					const pIdx = paramIndexById.get(entry.id);
					const val =
						pIdx !== undefined
							? (instance.parameterValues[pIdx] ?? 0)
							: (freeValues.get(entry.id) ?? 0);
					return val > 0.001;
				});
				if (visibleIdx < 0) visibleIdx = 0;
				group.forEach((entry, j) => {
					const op = j === visibleIdx ? 1 : 0;
					const partIdx = partIndexById.get(entry.id);
					if (partIdx !== undefined) instance.setPartOpacity(partIdx, op);
					for (const linkId of entry.links) {
						const linkIdx = partIndexById.get(linkId);
						if (linkIdx !== undefined) instance.setPartOpacity(linkIdx, op);
					}
				});
			}
		}

		// Keep eyes open before expression overlay so mid-motion blinks never ruin a portrait
		if (this.params.eyeLOpen) instance.setParameter(this.params.eyeLOpen.index, 1.0);
		if (this.params.eyeROpen) instance.setParameter(this.params.eyeROpen.index, 1.0);
	}

	private applyExpressionToInstance(instance: ModelInstance, expr: Expression): void {
		const paramIds = this.liveModel.runtime.model.parameters.ids;
		const indexById = new Map<string, number>();
		for (let i = 0; i < paramIds.length; i++) {
			const id = paramIds[i];
			if (id && !indexById.has(id)) indexById.set(id, i);
		}
		for (const p of expr.parameters) {
			const idx = indexById.get(p.id);
			if (idx === undefined) continue;
			const cur = instance.parameterValues[idx] ?? 0;
			if (p.blend === "Multiply") {
				instance.setParameter(idx, cur * p.value);
			} else if (p.blend === "Overwrite") {
				instance.setParameter(idx, p.value);
			} else {
				instance.setParameter(idx, cur + p.value);
			}
		}
	}

	private captureMoodPortrait(
		mood: MoodId,
		bindings: Partial<Record<MoodId, MoodBinding>> | undefined,
		facing: FacingPreference | undefined,
		kind: "headshot" | "illustration",
	): string | null {
		if (this.disposed) return null;
		const runtime = this.liveModel.runtime;
		const instance = this.liveModel.instance;
		const renderer = this.liveModel.renderer;
		const model = runtime.model;

		// 1. Snapshot evaluated instance state directly (zero disturbance to animator/physics/canvas!)
		const savedParams = Float32Array.from(instance.parameterValues);
		const savedPartOpacities = Float32Array.from(instance.partOpacities);
		const targetSide = kind === "illustration" ? 360 : 200;

		try {
			// 2. Reset instance to clean neutral default pose
			for (let i = 0; i < model.parameters.ids.length; i++) {
				instance.setParameter(i, model.parameters.defaults[i] ?? 0);
			}
			for (let i = 0; i < model.parts.ids.length; i++) {
				instance.setPartOpacity(i, model.parts.initialOpacity[i] ?? 1);
			}
			if (this.params.eyeLOpen) instance.setParameter(this.params.eyeLOpen.index, 1.0);
			if (this.params.eyeROpen) instance.setParameter(this.params.eyeROpen.index, 1.0);

			// 3. Apply bound motion at its peak expressive pose (or procedural head/body pose if 0-motion)
			const binding = (bindings ?? this.currentBindings)?.[mood];
			const effectiveFacing = facing ?? this.facing;
			const portraitFacing: FacingPreference = effectiveFacing === "auto" ? "C" : effectiveFacing;
			let appliedMotionPose = false;

			if (binding?.motion) {
				const resolvedKey = this.resolveDirectionalMotionKey(binding.motion, portraitFacing, "center");
				const motionInfo = resolvedKey ? this.getOrCreateMotion(resolvedKey) : null;
				if (motionInfo) {
					this.applyMotionPoseForPortrait(instance, motionInfo.motion, mood);
					appliedMotionPose = true;
				}
			}

			if (!appliedMotionPose && mood !== "idle") {
				const procPose = evaluateProceduralMoodPose(mood, 0.65, 2.0);
				this.applyPoseToInstance(instance, procPose, false);
			}

			// 4. Apply bound expression at full weight (or procedural facial cues if unbound)
			const expr = this.resolveExpression(binding?.expression);
			if (expr) {
				this.applyExpressionToInstance(instance, expr);
			} else {
				const cue = getStaticMoodFacialCue(mood);
				if (appliedMotionPose) {
					this.applyPoseToInstance(
						instance,
						{
							...ZERO_POSE,
							eyeSmile: cue.eyeSmile,
							eyeOpenBias: cue.eyeOpenBias,
							mouthForm: cue.mouthForm,
							mouthOpen: cue.mouthOpen,
							browY: cue.browY,
							cheek: cue.cheek,
						},
						true,
					);
				} else {
					this.applyPoseToInstance(instance, cue, true);
				}
			}

			// 5. Optional subtle directional head turn when user explicitly forced L/R without a motion
			if (!appliedMotionPose && (portraitFacing === "L" || portraitFacing === "R") && this.params.angleX) {
				const idx = this.params.angleX.index;
				instance.setParameter(idx, (instance.parameterValues[idx] ?? 0) + (portraitFacing === "L" ? -6 : 6));
			}

			instance.evaluate();
			renderer.update(instance);

			// 6. Compute strictly isotropic (1:1 aspect) portrait framing from visible drawables
			const posedBounds = computeVisibleModelBounds(instance);
			const baseBounds = this.neutralBounds ?? posedBounds;
			let portraitFraming: Framing;

			if (baseBounds) {
				const boxW = Math.max(0.05, baseBounds.maxX - baseBounds.minX);
				const boxH = Math.max(0.05, baseBounds.maxY - baseBounds.minY);
				const baseCenterX = (baseBounds.minX + baseBounds.maxX) * 0.5;
				const posedCenterX = posedBounds ? (posedBounds.minX + posedBounds.maxX) * 0.5 : baseCenterX;
				const centerX = baseCenterX * 0.65 + posedCenterX * 0.35;
				const topLimitY = Math.max(baseBounds.maxY, posedBounds ? posedBounds.maxY : baseBounds.maxY);
				const isBustOrCloseUp = boxW / boxH > 0.85;

				let centerY: number;
				let halfSpanY: number;
				if (kind === "illustration") {
					const topY = topLimitY + boxH * 0.015;
					halfSpanY = isBustOrCloseUp
						? Math.max(boxH * 0.36, boxW * 0.34, 0.2)
						: Math.max(boxH * 0.168, boxW * 0.21, 0.15);
					centerY = topY - halfSpanY;
				} else {
					const topY = topLimitY + boxH * 0.015;
					halfSpanY = isBustOrCloseUp
						? Math.max(boxH * 0.25, boxW * 0.23, 0.14)
						: Math.max(boxH * 0.128, boxW * 0.17, 0.115);
					centerY = topY - halfSpanY;
				}
				portraitFraming = {
					width: targetSide,
					height: targetSide,
					k: (targetSide * 0.5) / halfSpanY,
					centerX,
					centerY,
				};
			} else {
				const c = model.canvas;
				const ppu = c.pixelsPerUnit;
				const baseK = Math.min(targetSide / c.width, targetSide / c.height) * ppu;
				const zoom = kind === "illustration" ? 1.65 : 1.9;
				portraitFraming = {
					width: targetSide,
					height: targetSide,
					k: baseK * zoom,
					centerX: (c.width / 2 - c.originX) / ppu,
					centerY: (c.originY - c.height / 2) / ppu + (kind === "illustration" ? 0.35 : 0.45),
				};
			}

			// 7. Render offscreen into reusable square RenderTarget (zero live-canvas flicker!)
			if (!this.portraitTarget) {
				this.portraitTarget = new RenderTarget(this.gl, targetSide, targetSide, {
					stencil: false,
					label: "companion-portrait",
				});
			} else {
				this.portraitTarget.resize(targetSide, targetSide);
			}

			renderer.draw({
				framing: portraitFraming,
				target: this.portraitTarget.framebuffer,
				clear: true,
				background: [0, 0, 0, 0],
				tints: this.getActiveBrightnessTints(),
			});

			// 8. Read back straight-alpha pixels and encode data URL via 2D canvas
			const px = readbackRgba(this.gl, this.portraitTarget, {
				source: "premultiplied",
				output: "straight",
			});
			const out = document.createElement("canvas");
			out.width = targetSide;
			out.height = targetSide;
			const ctx = out.getContext("2d");
			if (!ctx) return null;
			const clamped = new Uint8ClampedArray(px.data.length);
			clamped.set(px.data);
			ctx.putImageData(new ImageData(clamped, targetSide, targetSide), 0, 0);

			let dataUrl = out.toDataURL("image/webp", 0.9);
			if (!dataUrl || !dataUrl.startsWith("data:image/")) {
				dataUrl = out.toDataURL("image/png");
			}
			return dataUrl && dataUrl.startsWith("data:image/") ? dataUrl : null;
		} catch (err) {
			this.onError?.(err instanceof Error ? err : new Error(String(err)));
			return null;
		} finally {
			// 9. Restore exact live instance state without touching the live framebuffer
			for (let i = 0; i < savedParams.length; i++) {
				instance.setParameter(i, savedParams[i] ?? 0);
			}
			for (let i = 0; i < savedPartOpacities.length; i++) {
				instance.setPartOpacity(i, savedPartOpacities[i] ?? 1);
			}
			instance.evaluate();
			renderer.update(instance);
		}
	}

	public dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.stopLoop();

		if (typeof document !== "undefined") {
			document.removeEventListener("visibilitychange", this.handleVisibilityChange);
		}

		this.motionCache.clear();
		this.expressions.clear();

		if (this.portraitTarget) {
			try {
				this.portraitTarget.dispose();
			} catch {
				// Ignore
			}
			this.portraitTarget = null;
		}

		try {
			this.liveModel.dispose();
		} catch {
			// Ignore
		}

		// Clear framebuffer transparently WITHOUT calling WEBGL_lose_context.loseContext(),
		// because losing the context permanently poisons the <canvas> element across model switches!
		try {
			if (!this.gl.isContextLost()) {
				this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
				this.gl.clearColor(0, 0, 0, 0);
				this.gl.clear(this.gl.COLOR_BUFFER_BIT);
			}
		} catch {
			// Ignore
		}
	}

	// ========================================================================
	// Internal Animation Loop & Rendering
	// ========================================================================

	private startLoop(): void {
		if (this.disposed || this.paused || this.rafId !== null) return;
		this.lastFrameTimeMs = performance.now();
		this.lastRenderTimeMs = 0;
		this.rafId = requestAnimationFrame(this.tick);
	}

	private stopLoop(): void {
		if (this.rafId !== null) {
			cancelAnimationFrame(this.rafId);
			this.rafId = null;
		}
	}

	private readonly tick = (nowMs: number): void => {
		if (this.disposed || this.paused) {
			this.rafId = null;
			return;
		}
		if (this.autoPauseHidden && typeof document !== "undefined" && document.visibilityState === "hidden") {
			this.rafId = null;
			return;
		}

		this.rafId = requestAnimationFrame(this.tick);

		const minIntervalMs = 1000 / this.maxFps;
		if (this.lastRenderTimeMs > 0 && nowMs - this.lastRenderTimeMs < minIntervalMs - 1.5) {
			return;
		}

		const dtSec = clamp((nowMs - this.lastFrameTimeMs) / 1000, 0.001, 0.1);
		this.lastFrameTimeMs = nowMs;
		this.lastRenderTimeMs = nowMs;

		try {
			this.stepAndRender(dtSec);
		} catch (err) {
			this.onError?.(err instanceof Error ? err : new Error(String(err)));
		}
	};

	private stepAndRender(dtSec: number): void {
		const runtime = this.liveModel.runtime;
		const animator = runtime.animator;
		const values = animator.values;
		this.elapsedTotalSec += dtSec;

		// 1. Restart directional idle motion if idle and motion queue is empty
		if (this.currentMood === "idle" && runtime.playingMotions.length === 0 && this.idleMotionKey) {
			const resolved = this.resolveDirectionalMotionKey(this.idleMotionKey, this.facing, this.preferredSide);
			const motionInfo = resolved ? this.getOrCreateMotion(resolved) : null;
			if (motionInfo) {
				runtime.playMotion(motionInfo.motion, {
					priority: PRIORITY_IDLE,
					loop: true,
					fadeIn: motionInfo.fadeIn,
					fadeOut: motionInfo.fadeOut,
				});
			}
		}

		// 2. Sync mouse gaze target (Mochi2D handles smooth damping + lookThroughPhysics!)
		if (this.mouseTracking) {
			runtime.lookAt(this.pointerTargetX, this.pointerTargetY);
		} else {
			runtime.releaseLook();
		}

		// 3. Advance Mochi2D animator (motions, native eyeBlink, expressions, look, breath, physics, pose)
		const frame = runtime.animate(dtSec);
		let overlayTouched = false;

		// 4. Procedural blink fallback (for models without an EyeBlink parameter group)
		if (
			!runtime.effectAvailable("eyeBlink") &&
			(!frame || !frame.motionUpdated) &&
			(this.params.eyeLOpen || this.params.eyeROpen)
		) {
			this.updateProceduralBlink(dtSec);
			overlayTouched = true;
		}

		// 5. Procedural micro-motion envelope (for moods without a bound motion file)
		if (this.procMoodActive) {
			this.procMoodElapsed += dtSec;
			if (this.procMoodElapsed >= this.procMoodDuration) {
				this.procMoodActive = false;
			} else {
				const pose = evaluateProceduralMoodPose(this.currentMood, this.procMoodElapsed, this.procMoodDuration);
				this.applyPoseToAnimationValues(pose, !this.currentMoodHasExpression);
				overlayTouched = true;
			}
		}

		// 6. Streaming simulated lip-sync
		const wantSpeak = this.speakingActive && this.streamingLipSync;
		const speakRate = wantSpeak ? 14 : 9;
		this.speakingWeight += ((wantSpeak ? 1 : 0) - this.speakingWeight) * (1 - Math.exp(-dtSec * speakRate));
		if (this.speakingWeight > 0.005) {
			this.speakingPhaseSec += dtSec;
			const t = this.speakingPhaseSec;
			const syllable =
				0.48 +
				0.32 * Math.sin(t * 14.5) +
				0.22 * Math.sin(t * 23.3 + 1.1) +
				0.14 * Math.sin(t * 7.7 + 2.4);
			const cadenceGate = clamp(Math.sin(t * 2.9) * 1.35 + 0.65, 0.15, 1.0);
			const mouthValue = clamp(syllable * cadenceGate, 0, 0.85) * this.speakingWeight;

			for (const id of this.lipSyncIds) {
				values.add(id, mouthValue, 0.85);
			}
			overlayTouched = true;
		}

		// 7. Commit model geometry & upload vertices to WebGL2 renderer
		if (overlayTouched) {
			animator.applyTo(this.liveModel.instance);
			this.liveModel.instance.evaluate();
			this.liveModel.renderer.update(this.liveModel.instance);
		} else {
			if (runtime.evaluate()) {
				this.liveModel.renderer.update(this.liveModel.instance);
			}
		}

		this.renderCurrentFrame();
	}

	private computeLiveFraming(width: number, height: number): Framing {
		const aspect = width / height;
		const bounds = this.neutralBounds;

		if (bounds) {
			const boxW = Math.max(0.05, bounds.maxX - bounds.minX);
			const boxH = Math.max(0.05, bounds.maxY - bounds.minY);
			const centerX = (bounds.minX + bounds.maxX) * 0.5;
			const isAlreadyBust = boxW / boxH > 0.82;

			let focusCenterY: number;
			let targetHalfH: number;
			if (this.framing === "bust") {
				focusCenterY = isAlreadyBust ? bounds.maxY - boxH * 0.34 : bounds.maxY - boxH * 0.18;
				targetHalfH = isAlreadyBust ? boxH * 0.38 : boxH * 0.21;
			} else if (this.framing === "half") {
				focusCenterY = isAlreadyBust ? bounds.maxY - boxH * 0.44 : bounds.maxY - boxH * 0.28;
				targetHalfH = isAlreadyBust ? boxH * 0.48 : boxH * 0.31;
			} else {
				focusCenterY = (bounds.minY + bounds.maxY) * 0.5;
				targetHalfH = boxH * 0.52;
			}

			const neededHalfW = this.framing === "full" ? boxW * 0.54 : boxW * 0.46;
			const halfHFromW = neededHalfW / Math.max(0.25, aspect);
			const effectiveHalfH = Math.max(targetHalfH, halfHFromW, 0.15);

			const k = (height * 0.5 * this.transform.scale) / effectiveHalfH;
			const framingCenterX = centerX - (this.transform.offsetX * (width * 0.5)) / k;
			const framingCenterY = focusCenterY - (this.transform.offsetY * (height * 0.5)) / k;
			return { width, height, k, centerX: framingCenterX, centerY: framingCenterY };
		}

		const c = this.liveModel.runtime.model.canvas;
		const ppu = c.pixelsPerUnit;
		const fitScale = aspect < 0.72 ? aspect / 0.72 : 1.0;
		const framingZoom = this.framing === "bust" ? 1.85 : this.framing === "half" ? 1.4 : 1.0;
		const framingShiftY = this.framing === "bust" ? -0.58 : this.framing === "half" ? -0.35 : 0;
		const baseK = Math.min(width / c.width, height / c.height) * ppu;
		const k = baseK * fitScale * framingZoom * this.transform.scale;
		const cx = (c.width / 2 - c.originX) / ppu - (this.transform.offsetX * (width * 0.5)) / k;
		const cy = (c.originY - c.height / 2) / ppu - ((this.transform.offsetY + framingShiftY) * (height * 0.5)) / k;
		return { width, height, k, centerX: cx, centerY: cy };
	}

	private renderCurrentFrame(): void {
		const width = this.canvas.width;
		const height = this.canvas.height;
		if (width <= 0 || height <= 0 || this.gl.isContextLost()) return;

		const framing = this.computeLiveFraming(width, height);
		this.lastFraming = framing;

		this.liveModel.renderer.draw({
			framing,
			target: null,
			clear: true,
			background: [0, 0, 0, 0],
			tints: this.getActiveBrightnessTints(),
		});
	}

	private refreshBrightnessTints(): void {
		const b = this.brightness;
		const t = this.brightnessTints;
		for (let i = 0; i < t.length; i += 4) {
			t[i] = b;
			t[i + 1] = b;
			t[i + 2] = b;
			t[i + 3] = 1.0;
		}
	}

	private getActiveBrightnessTints(): Float32Array | null {
		return Math.abs(this.brightness - 1.0) < 0.001 ? null : this.brightnessTints;
	}

	private updateProceduralBlink(dtSec: number): void {
		const CLOSE_TIME = 0.085;
		const CLOSED_TIME = 0.045;
		const OPEN_TIME = 0.14;

		this.procBlinkTimer -= dtSec;
		let openValue = 1.0;

		switch (this.procBlinkPhase) {
			case "open":
				openValue = 1.0;
				if (this.procBlinkTimer <= 0) {
					this.procBlinkPhase = "closing";
					this.procBlinkTimer = CLOSE_TIME;
				}
				break;
			case "closing": {
				const t = clamp(1 - this.procBlinkTimer / CLOSE_TIME, 0, 1);
				openValue = 1 - t * t;
				if (this.procBlinkTimer <= 0) {
					this.procBlinkPhase = "closed";
					this.procBlinkTimer = CLOSED_TIME;
				}
				break;
			}
			case "closed":
				openValue = 0.0;
				if (this.procBlinkTimer <= 0) {
					this.procBlinkPhase = "opening";
					this.procBlinkTimer = OPEN_TIME;
				}
				break;
			case "opening": {
				const t = clamp(1 - this.procBlinkTimer / OPEN_TIME, 0, 1);
				openValue = 1 - (1 - t) * (1 - t);
				if (this.procBlinkTimer <= 0) {
					this.procBlinkPhase = "open";
					this.procBlinkTimer = 2.4 + Math.random() * 3.2;
				}
				break;
			}
		}

		const values = this.liveModel.runtime.animator.values;
		if (this.params.eyeLOpen) values.setAt(this.params.eyeLOpen.index, openValue);
		if (this.params.eyeROpen) values.setAt(this.params.eyeROpen.index, openValue);
	}

	private applyPoseToAnimationValues(pose: ProceduralPose, includeFacial: boolean): void {
		const values = this.liveModel.runtime.animator.values;
		const add = (entry: ParamEntry | null, delta: number) => {
			if (entry && delta !== 0) values.addAt(entry.index, delta);
		};
		add(this.params.angleX, pose.angleX);
		add(this.params.angleY, pose.angleY);
		add(this.params.angleZ, pose.angleZ);
		add(this.params.bodyAngleX, pose.bodyAngleX);
		add(this.params.bodyAngleZ, pose.bodyAngleZ);
		add(this.params.eyeBallX, pose.eyeBallX);
		add(this.params.eyeBallY, pose.eyeBallY);

		if (!includeFacial) return;

		add(this.params.eyeLSmile, pose.eyeSmile);
		add(this.params.eyeRSmile, pose.eyeSmile);
		add(this.params.eyeLOpen, pose.eyeOpenBias);
		add(this.params.eyeROpen, pose.eyeOpenBias);
		add(this.params.mouthForm, pose.mouthForm);
		add(this.params.mouthOpenY, pose.mouthOpen);
		add(this.params.browLY, pose.browY);
		add(this.params.browRY, pose.browY);
		add(this.params.cheek, pose.cheek);
	}

	private applyPoseToInstance(instance: ModelInstance, pose: ProceduralPose, includeFacial: boolean): void {
		const add = (entry: ParamEntry | null, delta: number) => {
			if (!entry || delta === 0) return;
			const cur = instance.parameterValues[entry.index] ?? entry.def;
			instance.setParameter(entry.index, clamp(cur + delta, entry.min, entry.max));
		};
		add(this.params.angleX, pose.angleX);
		add(this.params.angleY, pose.angleY);
		add(this.params.angleZ, pose.angleZ);
		add(this.params.bodyAngleX, pose.bodyAngleX);
		add(this.params.bodyAngleZ, pose.bodyAngleZ);
		add(this.params.eyeBallX, pose.eyeBallX);
		add(this.params.eyeBallY, pose.eyeBallY);

		if (!includeFacial) return;

		add(this.params.eyeLSmile, pose.eyeSmile);
		add(this.params.eyeRSmile, pose.eyeSmile);
		add(this.params.eyeLOpen, pose.eyeOpenBias);
		add(this.params.eyeROpen, pose.eyeOpenBias);
		add(this.params.mouthForm, pose.mouthForm);
		add(this.params.mouthOpenY, pose.mouthOpen);
		add(this.params.browLY, pose.browY);
		add(this.params.browRY, pose.browY);
		add(this.params.cheek, pose.cheek);
	}

	// ========================================================================
	// Expression & Motion Resolution Helpers
	// ========================================================================

	private resolveExpression(name?: string): Expression | null {
		if (!name) return null;
		return (
			this.expressions.get(name) ??
			this.expressions.get(name.toLowerCase()) ??
			this.expressions.get(normalizeRelPath(name)) ??
			this.expressions.get(stripExt(basenamePosix(name), ".exp3.json").toLowerCase()) ??
			null
		);
	}

	private resolveFacingCode(facing: FacingPreference, preferredSide: FacingSide): "L" | "C" | "R" {
		if (facing === "L" || facing === "C" || facing === "R") return facing;
		if (preferredSide === "right") return "L";
		if (preferredSide === "left") return "R";
		return "C";
	}

	private resolveDirectionalMotionKey(
		motionKey: string,
		facing: FacingPreference,
		preferredSide: FacingSide,
	): string | null {
		const norm = normalizeRelPath(motionKey);
		const dir = this.resolveFacingCode(facing, preferredSide);
		const fallbacks: Array<"L" | "C" | "R"> = dir === "C" ? ["C", "L", "R"] : [dir, "C"];

		const baseWithoutExt = stripExt(norm, ".motion3.json");
		const hasExt = norm.endsWith(".motion3.json");
		const dirMatch = baseWithoutExt.match(/^(.*?)([_-])([lcr])$/i);

		if (dirMatch) {
			const prefix = dirMatch[1] ?? "";
			const sep = dirMatch[2] ?? "_";
			for (const candidateDir of fallbacks) {
				const candLower = `${prefix}${sep}${candidateDir.toLowerCase()}${hasExt ? ".motion3.json" : ""}`;
				if (this.motionSourceMap.has(candLower)) return candLower;
				const candWithExt = `${prefix}${sep}${candidateDir.toLowerCase()}.motion3.json`;
				if (this.motionSourceMap.has(candWithExt)) return candWithExt;
			}
		} else {
			for (const candidateDir of fallbacks) {
				const candWithExt = `${baseWithoutExt}_${candidateDir.toLowerCase()}.motion3.json`;
				if (this.motionSourceMap.has(candWithExt)) return candWithExt;
				const candStem = `${baseWithoutExt}_${candidateDir.toLowerCase()}`;
				if (this.motionSourceMap.has(candStem)) return candStem;
			}
		}

		if (this.motionSourceMap.has(motionKey)) return motionKey;
		if (this.motionSourceMap.has(norm)) return norm;

		const stem = stripExt(basenamePosix(norm), ".motion3.json");
		if (this.motionSourceMap.has(stem)) return stem;

		return null;
	}

	private getOrCreateMotion(key: string): { motion: Motion; fadeIn?: number; fadeOut?: number } | null {
		const record = this.motionSourceMap.get(key) ?? this.motionSourceMap.get(normalizeRelPath(key));
		if (!record) return null;

		const cacheKey = record.entry.normalizedPath;
		const cached = this.motionCache.get(cacheKey);
		if (cached) {
			return { motion: cached, fadeIn: record.fadeIn, fadeOut: record.fadeOut };
		}

		try {
			const motion = parseMotion(record.entry.bytes, record.entry.originalPath);
			this.motionCache.set(cacheKey, motion);
			return { motion, fadeIn: record.fadeIn, fadeOut: record.fadeOut };
		} catch {
			return null;
		}
	}

	private findDefaultIdleMotionKey(): string | null {
		if (this.motionSourceMap.has("idle:0")) return "idle:0";
		for (const key of this.motionKeys) {
			const base = basenamePosix(key);
			if (/(^|[_\-/])idle([_\-.]|$)/i.test(base)) {
				return key;
			}
		}
		return null;
	}
}

// ============================================================================
// Model Parameter & Bounds Helpers
// ============================================================================

function resolveModelParameters(model: LiveModel["runtime"]["model"]): ResolvedParams {
	const exactMap = new Map<string, ParamEntry>();
	const lowerMap = new Map<string, ParamEntry>();
	const { ids, min, max, defaults } = model.parameters;

	for (let i = 0; i < ids.length; i++) {
		const rawName = ids[i];
		if (!rawName) continue;
		const entry: ParamEntry = {
			index: i,
			id: rawName,
			min: min[i] ?? -1,
			max: max[i] ?? 1,
			def: defaults[i] ?? 0,
		};
		exactMap.set(rawName, entry);
		lowerMap.set(rawName.toLowerCase(), entry);
	}

	const find = (...candidates: string[]): ParamEntry | null => {
		for (const c of candidates) {
			const hit = exactMap.get(c) ?? lowerMap.get(c.toLowerCase());
			if (hit) return hit;
		}
		return null;
	};

	return {
		angleX: find("ParamAngleX", "PARAM_ANGLE_X"),
		angleY: find("ParamAngleY", "PARAM_ANGLE_Y"),
		angleZ: find("ParamAngleZ", "PARAM_ANGLE_Z"),
		eyeBallX: find("ParamEyeBallX", "PARAM_EYE_BALL_X"),
		eyeBallY: find("ParamEyeBallY", "PARAM_EYE_BALL_Y"),
		eyeLOpen: find("ParamEyeLOpen", "PARAM_EYE_L_OPEN"),
		eyeROpen: find("ParamEyeROpen", "PARAM_EYE_R_OPEN"),
		eyeLSmile: find("ParamEyeLSmile", "PARAM_EYE_L_SMILE"),
		eyeRSmile: find("ParamEyeRSmile", "PARAM_EYE_R_SMILE"),
		mouthOpenY: find("ParamMouthOpenY", "PARAM_MOUTH_OPEN_Y"),
		mouthForm: find("ParamMouthForm", "PARAM_MOUTH_FORM"),
		browLY: find("ParamBrowLY", "PARAM_BROW_L_Y"),
		browRY: find("ParamBrowRY", "PARAM_BROW_R_Y"),
		cheek: find("ParamCheek", "PARAM_CHEEK"),
		breath: find("ParamBreath", "PARAM_BREATH"),
		bodyAngleX: find("ParamBodyAngleX", "PARAM_BODY_ANGLE_X"),
		bodyAngleY: find("ParamBodyAngleY", "PARAM_BODY_ANGLE_Y"),
		bodyAngleZ: find("ParamBodyAngleZ", "PARAM_BODY_ANGLE_Z"),
	};
}

function patchLegacyLookEntries(
	entries: readonly LookEntry[],
	params: ResolvedParams,
	allIds: readonly string[],
): LookEntry[] {
	const idSet = new Set(allIds);
	const fallbackByStandard: Record<string, string | undefined> = {
		ParamAngleX: params.angleX?.id,
		ParamAngleY: params.angleY?.id,
		ParamAngleZ: params.angleZ?.id,
		ParamBodyAngleX: params.bodyAngleX?.id,
		ParamEyeBallX: params.eyeBallX?.id,
		ParamEyeBallY: params.eyeBallY?.id,
	};
	return entries.map((entry) => {
		if (!idSet.has(entry.id)) {
			const alt = fallbackByStandard[entry.id];
			if (alt && idSet.has(alt)) {
				return { ...entry, id: alt };
			}
		}
		return entry;
	});
}

function computeVisibleModelBounds(
	instance: ModelInstance,
): { minX: number; maxX: number; minY: number; maxY: number } | null {
	const count = instance.drawableVertices.length;
	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;

	for (let i = 0; i < count; i++) {
		if (!instance.drawableVisible[i]) continue;
		if ((instance.drawableOpacity[i] ?? 0) <= 0.05) continue;

		const verts = instance.drawableVertices[i];
		if (!verts) continue;
		for (let j = 0; j < verts.length; j += 2) {
			const x = verts[j];
			const y = verts[j + 1];
			if (x === undefined || y === undefined) continue;
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
		}
	}

	if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)) {
		return null;
	}
	return { minX, maxX, minY, maxY };
}

// ============================================================================
// Factory Export
// ============================================================================

export function createLive2DController(
	canvas: HTMLCanvasElement,
	options: Live2DStageOptions,
): Promise<Live2DController> {
	return Live2DController.create(canvas, options);
}
