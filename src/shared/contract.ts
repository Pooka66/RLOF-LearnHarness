/**
 * Shared contract between Live2D Companion backend (Node CJS) and frontend (Browser ESM).
 * Pure types, defaults, presets, and sanitizers — zero runtime Node or DOM imports.
 */

export const MOOD_IDS = [
	"idle",
	"thinking",
	"question",
	"happy",
	"encourage",
	"surprised",
	"check",
	"serious",
] as const;

export type MoodId = (typeof MOOD_IDS)[number];

export const MOOD_LABELS: Readonly<Record<MoodId, string>> = {
	idle: "待机",
	thinking: "思考",
	question: "提问 / 疑惑",
	happy: "开心 / 夸夸",
	encourage: "鼓励 / 安慰",
	surprised: "惊讶 / 提醒",
	check: "查资料 / 整理笔记",
	serious: "认真授课 / 急眼转折",
};

export type UiLanguageSetting = "auto" | "zh-CN" | "en";
export type DisplayMode = "pet" | "panel" | "hidden";
export type FramingMode = "full" | "half" | "bust";
export type MaxFps = 24 | 30 | 60;
export type FocusReminderMinutes = 0 | 25 | 45 | 60;
export type CardDensity = "compact" | "normal" | "spacious";
export type CardDisplayStyle = "illustration" | "card";
export type CardProgressSource = "plan" | "accuracy" | "none";
export type CardAvatarPriority = "custom-first" | "live2d-only";
export type FacingPreference = "auto" | "L" | "C" | "R";
export type BubblePresetId = "default" | "energetic" | "posttrain" | "strict";

export interface BubbleEventToggles {
	combo: boolean;
	calibration: boolean;
	graph: boolean;
	jobs: boolean;
	focus: boolean;
	idle: boolean;
}

export interface GlobalSettings {
	version: number;
	uiLanguage: UiLanguageSetting;
	activeModelId: string | null;
	displayMode: DisplayMode;
	autoPauseHidden: boolean;
	maxFps: MaxFps;
	modelBrightness: number;
	dropShadow: boolean;
	mouseTracking: boolean;
	clickInteraction: boolean;
	streamingLipSync: boolean;
	eventReactions: boolean;
	bubblesEnabled: boolean;
	bubbleDurationSec: number;
	focusReminderMinutes: FocusReminderMinutes;
	bubbleEvents: BubbleEventToggles;
	cardsEnabled: boolean;
	cardDisplayStyle: CardDisplayStyle;
	illustrationSize: number;
	cardAvatarSize: number;
	cardDensity: CardDensity;
	cardProgressSource: CardProgressSource;
	cardAvatarPriority: CardAvatarPriority;
}

export interface PetLayout {
	scale: number;
	offsetX: number;
	offsetY: number;
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface PanelLayout {
	scale: number;
	offsetX: number;
	offsetY: number;
}

export interface MoodBinding {
	motion?: string;
	expression?: string;
}

export interface BubbleTemplates {
	combo: string;
	overconfident: string;
	underconfident: string;
	dontKnow: string;
	graphGrowth: string;
	jobDone: string;
	focusReminder: string;
	idleReminder: string;
	tapLines: string;
}

export interface ModelProfile {
	version: number;
	displayName: string;
	petLayout: PetLayout;
	panelLayout: PanelLayout;
	framing: FramingMode;
	facing: FacingPreference;
	personaEnabled: boolean;
	moodToolEnabled: boolean;
	personaPrompt: string;
	bubblePreset: BubblePresetId;
	bubbleTemplates: BubbleTemplates;
	moodBindings: Partial<Record<MoodId, MoodBinding>>;
}

export interface ModelCapabilities {
	modelId: string;
	modelFile: string;
	mocVersion: number | null;
	textureCount: number;
	hasPhysics: boolean;
	hasPose: boolean;
	hasEyeBlink: boolean;
	hasLipSync: boolean;
	motionCount: number;
	expressionCount: number;
	motions: string[];
	expressions: string[];
	hasDirectionalMotions: boolean;
	customAvatars: Record<string, string>;
}

export interface ModelSummary {
	id: string;
	displayName: string;
	capabilities: ModelCapabilities;
	profile: ModelProfile;
}

export interface LearningMetrics {
	sessionId: string | null;
	combo: number;
	sessionCorrect: number;
	sessionTotal: number;
	sessionAccuracy: number | null;
	overallAccuracy: number | null;
	todayQuestions: number;
	planVisited: number;
	planTotal: number;
	graphNodes: number;
	graphChains: number;
	lastAnswer?: {
		id: string;
		correct?: boolean;
		confidence?: number;
		dontKnow: boolean;
		dismissed?: boolean;
		answeredAt: string;
	};
	lastExtraction?: {
		startedAt: number;
		nodes: number;
		chains: number;
	};
}

export interface CompanionBundleFile {
	path: string;
	mime: string;
	base64: string;
	/** Optional decoded binary buffer populated by chunked frontend fetch (avoids giant base64 strings). */
	buffer?: ArrayBuffer;
}

export interface CompanionManifestFile {
	path: string;
	mime: string;
	size: number;
	base64?: string;
}

export interface CompanionModelManifest {
	id: string;
	modelFile: string;
	modelJson: unknown;
	files: CompanionManifestFile[];
	customAvatars: Record<string, string>;
	capabilities: ModelCapabilities;
}

export interface ModelFileChunkResponse {
	base64: string;
	offset: number;
	length: number;
	totalSize: number;
	eof: boolean;
}

export interface CompanionModelBundle {
	id: string;
	modelFile: string;
	modelJson: unknown;
	files: CompanionBundleFile[];
	customAvatars: Record<string, string>;
	capabilities: ModelCapabilities;
}

export interface MoodEventPayload {
	mood: MoodId;
	reason?: string;
	bubble?: string;
	source: "tool" | "event" | "manual";
}

export const BUBBLE_PRESETS: Readonly<Record<BubblePresetId, { label: string; templates: BubbleTemplates }>> = {
	default: {
		label: "默认简洁",
		templates: {
			combo: "🔥 {combo} 连对！（正确率 {rate}%）",
			overconfident: "⚡ {confidence}% 自信踩坑了，正好捉到一个盲区。",
			underconfident: "✨ 填了 {confidence}% 居然对了，比你以为的稳。",
			dontKnow: "没关系，先暴露出来，我们慢慢拆开。",
			graphGrowth: "🧠 图谱新增 +{nodes} 个知识点！",
			jobDone: "📑 后台资料整理好了，来看看吧。",
			focusReminder: "⏱️ 已连续专注 {minutes} 分钟，起来喝口水吧。",
			idleReminder: "还在思考吗？需要提示的话可以直接说。",
			tapLines: "我在旁边看着呢，继续加油。\n有卡壳的地方随时可以追问。\n保持节奏，一步一步推导！",
		},
	},
	energetic: {
		label: "元气陪伴",
		templates: {
			combo: "🌟 哇！{combo} 连对啦！正确率冲到 {rate}%！",
			overconfident: "诶？！{confidence}% 居然翻车了！快记下来别再掉坑啦～",
			underconfident: "嘿嘿，才填 {confidence}% 就答对了，你其实超懂的嘛！",
			dontKnow: "不会也很正常呀，我们一起把它拿下！",
			graphGrowth: "✨ 叮咚！知识库又多收录了 {nodes} 个新节点～",
			jobDone: "资料查完啦，快看看我帮你整理的内容！",
			focusReminder: "已经认真学了 {minutes} 分钟啦！伸个懒腰喝口水吧～",
			idleReminder: "喂——走神了吗？我可一直在旁边盯着你哦！",
			tapLines: "戳我干嘛，快认真看题啦！\n干得漂亮，今天状态很好哦！\n加油加油，这个概念你马上就能吃透！\n嘿嘿，有我在旁边陪你学不会无聊吧？",
		},
	},
	posttrain: {
		label: "后训练玩梗风",
		templates: {
			combo: "📈 Loss 下降！碳基小模型已达成 {combo} 连对（Acc {rate}%）",
			overconfident: "💥 检测到高置信度幻觉（{confidence}%），正在执行 RLHF 纠偏！",
			underconfident: "🎯 低温采样命中！置信度 {confidence}% 但推理正确。",
			dontKnow: "🧪 触发拒答校准，拒绝瞎蒙是好模型的品格。",
			graphGrowth: "💾 权重已持久化：+{nodes} 个命题写入长期图谱。",
			jobDone: "🔍 RAG 检索完成，上下文已注入。",
			focusReminder: "🧊 碳基算力已持续运行 {minutes} 分钟，建议散热补水。",
			idleReminder: "⏳ 检测到碳基节点心跳变慢，正在唤醒训练循环…",
			tapLines: "别戳梯度了，快继续下一轮反向传播！\n当前碳基小模型表现稳定，建议加大 batch。\n检测到你在摸鱼，准备调高学习率警告！",
		},
	},
	strict: {
		label: "严师极简",
		templates: {
			combo: "{combo} 连对 · 正确率 {rate}%",
			overconfident: "置信度 {confidence}% 校准偏差：已定位盲区。",
			underconfident: "置信度 {confidence}% 偏低但结论正确，可加强把握。",
			dontKnow: "已标记未知项，进入拆解。",
			graphGrowth: "图谱已更新：+{nodes} 节点。",
			jobDone: "后台检索任务已完成。",
			focusReminder: "已专注 {minutes} 分钟，建议短暂休息。",
			idleReminder: "当前停留时间较长，需要提示可直接提出。",
			tapLines: "继续推进当前节点。\n把推理过程写出来，不要只凭直觉。",
		},
	},
};

export const NON_CONFLICT_VOICE_TEMPLATE = `## Voice (Live2D Companion Compatible)

- Keep every pedagogical, accuracy, and verification standard intact.
- Be honest about mistakes: name misconceptions and wrong answers plainly, never agree with a wrong claim just to be polite.
- Never fabricate facts or pretend certainty when unsure.
- Tone, persona, encouragement, and addressing style are delegated to the active companion persona instructions (if enabled).`;

export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = {
	version: 1,
	uiLanguage: "auto",
	activeModelId: null,
	displayMode: "pet",
	autoPauseHidden: true,
	maxFps: 30,
	modelBrightness: 0.9,
	dropShadow: true,
	mouseTracking: true,
	clickInteraction: true,
	streamingLipSync: true,
	eventReactions: true,
	bubblesEnabled: true,
	bubbleDurationSec: 4,
	focusReminderMinutes: 25,
	bubbleEvents: {
		combo: true,
		calibration: true,
		graph: true,
		jobs: true,
		focus: true,
		idle: true,
	},
	cardsEnabled: true,
	cardDisplayStyle: "illustration",
	illustrationSize: 200,
	cardAvatarSize: 84,
	cardDensity: "normal",
	cardProgressSource: "plan",
	cardAvatarPriority: "custom-first",
};

export function createDefaultProfile(displayName: string, moodBindings: Partial<Record<MoodId, MoodBinding>> = {}): ModelProfile {
	return {
		version: 1,
		displayName,
		petLayout: {
			scale: 1,
			offsetX: 0,
			offsetY: 0,
			x: -1,
			y: -1,
			width: 280,
			height: 360,
		},
		panelLayout: {
			scale: 1,
			offsetX: 0,
			offsetY: 0,
		},
		framing: "half",
		facing: "C",
		personaEnabled: false,
		moodToolEnabled: true,
		personaPrompt: "",
		bubblePreset: "default",
		bubbleTemplates: { ...BUBBLE_PRESETS.default.templates },
		moodBindings: { ...moodBindings },
	};
}

function clamp(n: number, min: number, max: number, fallback: number): number {
	return typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
	return typeof v === "boolean" ? v : fallback;
}

function str(v: unknown, fallback: string): string {
	return typeof v === "string" ? v : fallback;
}

export function sanitizeGlobalSettings(raw: unknown): GlobalSettings {
	const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
	const uiLanguage: UiLanguageSetting = r.uiLanguage === "zh-CN" || r.uiLanguage === "en" ? r.uiLanguage : "auto";
	const displayMode: DisplayMode = r.displayMode === "panel" || r.displayMode === "hidden" ? r.displayMode : "pet";
	const maxFps: MaxFps = r.maxFps === 24 || r.maxFps === 60 ? r.maxFps : 30;
	const focusReminderMinutes: FocusReminderMinutes =
		r.focusReminderMinutes === 0 || r.focusReminderMinutes === 25 || r.focusReminderMinutes === 45 || r.focusReminderMinutes === 60
			? r.focusReminderMinutes
			: 25;
	const cardDensity: CardDensity = r.cardDensity === "compact" || r.cardDensity === "spacious" ? r.cardDensity : "normal";
	const cardDisplayStyle: CardDisplayStyle = r.cardDisplayStyle === "card" ? "card" : "illustration";
	const cardProgressSource: CardProgressSource =
		r.cardProgressSource === "accuracy" || r.cardProgressSource === "none" ? r.cardProgressSource : "plan";
	const cardAvatarPriority: CardAvatarPriority = r.cardAvatarPriority === "live2d-only" ? "live2d-only" : "custom-first";
	const be = r.bubbleEvents && typeof r.bubbleEvents === "object" ? (r.bubbleEvents as Record<string, unknown>) : {};

	return {
		version: 1,
		uiLanguage,
		activeModelId: typeof r.activeModelId === "string" && r.activeModelId.trim() ? r.activeModelId.trim() : null,
		displayMode,
		autoPauseHidden: bool(r.autoPauseHidden, true),
		maxFps,
		modelBrightness: Math.round(clamp(Number(r.modelBrightness), 0.6, 1.1, 0.9) * 100) / 100,
		dropShadow: bool(r.dropShadow, true),
		mouseTracking: bool(r.mouseTracking, true),
		clickInteraction: bool(r.clickInteraction, true),
		streamingLipSync: bool(r.streamingLipSync, true),
		eventReactions: bool(r.eventReactions, true),
		bubblesEnabled: bool(r.bubblesEnabled, true),
		bubbleDurationSec: Math.round(clamp(Number(r.bubbleDurationSec), 2, 10, 4)),
		focusReminderMinutes,
		bubbleEvents: {
			combo: bool(be.combo, true),
			calibration: bool(be.calibration, true),
			graph: bool(be.graph, true),
			jobs: bool(be.jobs, true),
			focus: bool(be.focus, true),
			idle: bool(be.idle, true),
		},
		cardsEnabled: bool(r.cardsEnabled, true),
		cardDisplayStyle,
		illustrationSize: Math.round(clamp(Number(r.illustrationSize), 100, 340, 200)),
		cardAvatarSize: Math.round(clamp(Number(r.cardAvatarSize), 48, 140, 84)),
		cardDensity,
		cardProgressSource,
		cardAvatarPriority,
	};
}

export function sanitizeModelProfile(raw: unknown, fallbackName: string, autoBindings: Partial<Record<MoodId, MoodBinding>> = {}): ModelProfile {
	const base = createDefaultProfile(fallbackName, autoBindings);
	const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
	const pl = r.petLayout && typeof r.petLayout === "object" ? (r.petLayout as Record<string, unknown>) : {};
	const pnl = r.panelLayout && typeof r.panelLayout === "object" ? (r.panelLayout as Record<string, unknown>) : {};
	const bt = r.bubbleTemplates && typeof r.bubbleTemplates === "object" ? (r.bubbleTemplates as Record<string, unknown>) : {};
	const mb = r.moodBindings && typeof r.moodBindings === "object" ? (r.moodBindings as Record<string, unknown>) : {};

	const preset: BubblePresetId =
		r.bubblePreset === "energetic" || r.bubblePreset === "posttrain" || r.bubblePreset === "strict" ? r.bubblePreset : "default";
	const framing: FramingMode = r.framing === "full" || r.framing === "bust" ? r.framing : "half";
	const facing: FacingPreference = r.facing === "L" || r.facing === "auto" || r.facing === "R" ? r.facing : "C";

	const moodBindings: Partial<Record<MoodId, MoodBinding>> = {};
	for (const mood of MOOD_IDS) {
		const entry = mb[mood];
		if (entry && typeof entry === "object") {
			const rec = entry as Record<string, unknown>;
			moodBindings[mood] = {
				motion: typeof rec.motion === "string" && rec.motion ? rec.motion : undefined,
				expression: typeof rec.expression === "string" && rec.expression ? rec.expression : undefined,
			};
		} else if (autoBindings[mood]) {
			moodBindings[mood] = { ...autoBindings[mood] };
		}
	}

	return {
		version: 1,
		displayName: str(r.displayName, fallbackName).trim() || fallbackName,
		petLayout: {
			scale: clamp(Number(pl.scale), 0.4, 2.5, base.petLayout.scale),
			offsetX: clamp(Number(pl.offsetX), -1, 1, base.petLayout.offsetX),
			offsetY: clamp(Number(pl.offsetY), -1, 1, base.petLayout.offsetY),
			x: typeof pl.x === "number" && Number.isFinite(pl.x) ? pl.x : -1,
			y: typeof pl.y === "number" && Number.isFinite(pl.y) ? pl.y : -1,
			width: Math.round(clamp(Number(pl.width), 160, 640, base.petLayout.width)),
			height: Math.round(clamp(Number(pl.height), 200, 820, base.petLayout.height)),
		},
		panelLayout: {
			scale: clamp(Number(pnl.scale), 0.4, 2.5, base.panelLayout.scale),
			offsetX: clamp(Number(pnl.offsetX), -1, 1, base.panelLayout.offsetX),
			offsetY: clamp(Number(pnl.offsetY), -1, 1, base.panelLayout.offsetY),
		},
		framing,
		facing,
		personaEnabled: bool(r.personaEnabled, false),
		moodToolEnabled: bool(r.moodToolEnabled, true),
		personaPrompt: str(r.personaPrompt, ""),
		bubblePreset: preset,
		bubbleTemplates: {
			combo: str(bt.combo, base.bubbleTemplates.combo),
			overconfident: str(bt.overconfident, base.bubbleTemplates.overconfident),
			underconfident: str(bt.underconfident, base.bubbleTemplates.underconfident),
			dontKnow: str(bt.dontKnow, base.bubbleTemplates.dontKnow),
			graphGrowth: str(bt.graphGrowth, base.bubbleTemplates.graphGrowth),
			jobDone: str(bt.jobDone, base.bubbleTemplates.jobDone),
			focusReminder: str(bt.focusReminder, base.bubbleTemplates.focusReminder),
			idleReminder: str(bt.idleReminder, base.bubbleTemplates.idleReminder),
			tapLines: str(bt.tapLines, base.bubbleTemplates.tapLines),
		},
		moodBindings,
	};
}

/** Replace {key} placeholders safely without regex surprises. */
export function formatBubbleTemplate(template: string, vars: Record<string, string | number>): string {
	const trimmed = template.trim();
	if (!trimmed) return "";
	let out = trimmed;
	for (const [k, v] of Object.entries(vars)) {
		out = out.split(`{${k}}`).join(String(v));
	}
	return out;
}

/** Parse a `companion` code block body into mood + text + optional speaker + optional style. */
export function parseCompanionBlock(source: string): {
	mood: MoodId;
	text: string;
	speaker?: string;
	style?: CardDisplayStyle;
} {
	const lines = source.replace(/\r\n/g, "\n").split("\n");
	let mood: MoodId = "idle";
	let speaker: string | undefined;
	let style: CardDisplayStyle | undefined;
	const textLines: string[] = [];
	let inText = false;

	const moodAlias: Record<string, MoodId> = {
		idle: "idle",
		thinking: "thinking",
		think: "thinking",
		question: "question",
		ask: "question",
		confused: "question",
		happy: "happy",
		smile: "happy",
		proud: "happy",
		praise: "happy",
		encourage: "encourage",
		sad: "encourage",
		comfort: "encourage",
		shy: "encourage",
		surprised: "surprised",
		shock: "surprised",
		warn: "surprised",
		warning: "surprised",
		check: "check",
		notes: "check",
		search: "check",
		serious: "serious",
		angry: "serious",
		strict: "serious",
		twist: "serious",
	};

	for (const line of lines) {
		if (!inText) {
			const mMood = line.match(/^\s*mood\s*:\s*([a-zA-Z_-]+)\s*$/i);
			if (mMood) {
				const mapped = moodAlias[mMood[1]!.toLowerCase()];
				if (mapped) mood = mapped;
				continue;
			}
			const mSpeaker = line.match(/^\s*(?:speaker|name)\s*:\s*(.+?)\s*$/i);
			if (mSpeaker) {
				speaker = mSpeaker[1]!.trim();
				continue;
			}
			const mStyle = line.match(/^\s*style\s*:\s*([a-zA-Z_-]+)\s*$/i);
			if (mStyle) {
				const rawStyle = mStyle[1]!.toLowerCase();
				if (rawStyle === "illustration" || rawStyle === "image" || rawStyle === "portrait") {
					style = "illustration";
				} else if (rawStyle === "card" || rawStyle === "callout" || rawStyle === "box") {
					style = "card";
				}
				continue;
			}
			const mText = line.match(/^\s*text\s*:\s*(.*)$/i);
			if (mText) {
				inText = true;
				if (mText[1]) textLines.push(mText[1]);
				continue;
			}
			if (line.trim() === "") continue;
			inText = true;
			textLines.push(line);
		} else {
			textLines.push(line);
		}
	}

	return {
		mood,
		speaker,
		style,
		text: textLines.join("\n").trim(),
	};
}
