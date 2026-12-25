import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { unzipSync } from "fflate";
import {
	MOOD_IDS,
	sanitizeModelProfile,
	type CompanionBundleFile,
	type CompanionManifestFile,
	type CompanionModelBundle,
	type CompanionModelManifest,
	type ModelCapabilities,
	type ModelFileChunkResponse,
	type ModelProfile,
	type ModelSummary,
	type MoodBinding,
	type MoodId,
} from "../shared/contract.ts";

const PROFILE_FILE = "companion.profile.json";
// Allow ASCII & Unicode folder names (e.g. "DeepSeek-chan-main", "大肥鱼") while forbidding path/control chars
const MODEL_ID_FORBIDDEN_RE = /[<>:"/\\|?*\x00-\x1F]/;
const AVATAR_EXTS = new Set([".png", ".webp", ".jpg", ".jpeg"]);
const MAX_ZIP_BYTES = 256 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;
const INLINE_MANIFEST_FILE_LIMIT = 512 * 1024; // 512 KB inline; larger assets stream in chunks
const MAX_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB raw (~5.3 MB base64) per RPC chunk

function isValidModelId(value: unknown): value is string {
	if (typeof value !== "string") return false;
	const s = value.trim();
	if (!s || s !== value || s.length > 128) return false;
	if (s === "." || s === ".." || s.startsWith(".") || s.includes("..")) return false;
	return !MODEL_ID_FORBIDDEN_RE.test(s);
}

interface KeywordRule {
	pattern: string;
	weight: number;
}

const MOOD_KEYWORDS: Readonly<Record<MoodId, readonly KeywordRule[]>> = {
	idle: [
		{ pattern: "idle", weight: 100 },
		{ pattern: "default", weight: 85 },
		{ pattern: "normal", weight: 80 },
		{ pattern: "stand", weight: 70 },
		{ pattern: "wait", weight: 65 },
		{ pattern: "neutral", weight: 60 },
		{ pattern: "nf", weight: 45 },
		{ pattern: "待机", weight: 100 },
		{ pattern: "默认", weight: 90 },
		{ pattern: "正常", weight: 85 },
		{ pattern: "普通", weight: 80 },
		{ pattern: "常态", weight: 75 },
		{ pattern: "初始", weight: 70 },
	],
	thinking: [
		{ pattern: "thinking", weight: 100 },
		{ pattern: "think", weight: 95 },
		{ pattern: "ponder", weight: 85 },
		{ pattern: "hmm", weight: 75 },
		{ pattern: "chin", weight: 65 },
		{ pattern: "muse", weight: 60 },
		{ pattern: "思考", weight: 100 },
		{ pattern: "思索", weight: 95 },
		{ pattern: "沉思", weight: 90 },
		{ pattern: "加载", weight: 88 },
		{ pattern: "托腮", weight: 80 },
		{ pattern: "考虑", weight: 75 },
		{ pattern: "动脑", weight: 70 },
		{ pattern: "竖手指", weight: 65 },
		{ pattern: "发呆", weight: 55 },
	],
	question: [
		{ pattern: "question", weight: 100 },
		{ pattern: "confused", weight: 95 },
		{ pattern: "puzzled", weight: 90 },
		{ pattern: "wonder", weight: 85 },
		{ pattern: "curious", weight: 80 },
		{ pattern: "hatena", weight: 85 },
		{ pattern: "gimon", weight: 85 },
		{ pattern: "tilt", weight: 75 },
		{ pattern: "ask", weight: 70 },
		{ pattern: "what", weight: 65 },
		{ pattern: "huh", weight: 65 },
		{ pattern: "疑惑", weight: 100 },
		{ pattern: "疑问", weight: 95 },
		{ pattern: "困惑", weight: 90 },
		{ pattern: "问号", weight: 90 },
		{ pattern: "歪头", weight: 85 },
		{ pattern: "提问", weight: 85 },
		{ pattern: "圈圈眼", weight: 82 },
		{ pattern: "不解", weight: 80 },
		{ pattern: "迷茫", weight: 75 },
		{ pattern: "屑屑眼", weight: 72 },
		{ pattern: "好奇", weight: 70 },
	],
	happy: [
		{ pattern: "bsmile", weight: 100 },
		{ pattern: "smile", weight: 95 },
		{ pattern: "happy", weight: 100 },
		{ pattern: "kime", weight: 90 },
		{ pattern: "wink", weight: 88 },
		{ pattern: "joy", weight: 90 },
		{ pattern: "laugh", weight: 85 },
		{ pattern: "cheer", weight: 82 },
		{ pattern: "glad", weight: 80 },
		{ pattern: "excited", weight: 78 },
		{ pattern: "delight", weight: 78 },
		{ pattern: "proud", weight: 75 },
		{ pattern: "sparkle", weight: 72 },
		{ pattern: "star", weight: 65 },
		{ pattern: "heart", weight: 65 },
		{ pattern: "peace", weight: 65 },
		{ pattern: "yay", weight: 70 },
		{ pattern: "开心", weight: 100 },
		{ pattern: "微笑", weight: 98 },
		{ pattern: "爱心眼", weight: 92 },
		{ pattern: "星星眼", weight: 90 },
		{ pattern: "举手", weight: 82 },
		{ pattern: "高兴", weight: 95 },
		{ pattern: "喜悦", weight: 90 },
		{ pattern: "大笑", weight: 88 },
		{ pattern: "得意", weight: 82 },
		{ pattern: "星星眼", weight: 82 },
		{ pattern: "比心", weight: 80 },
		{ pattern: "爱心", weight: 78 },
		{ pattern: "眨眼", weight: 80 },
		{ pattern: "欢呼", weight: 78 },
		{ pattern: "兴奋", weight: 75 },
		{ pattern: "夸", weight: 75 },
		{ pattern: "愉快", weight: 75 },
		{ pattern: "笑", weight: 70 },
	],
	encourage: [
		{ pattern: "encourage", weight: 100 },
		{ pattern: "comfort", weight: 95 },
		{ pattern: "nod", weight: 92 },
		{ pattern: "shy", weight: 86 },
		{ pattern: "sad", weight: 82 },
		{ pattern: "cry", weight: 80 },
		{ pattern: "worry", weight: 78 },
		{ pattern: "sorry", weight: 75 },
		{ pattern: "gentle", weight: 75 },
		{ pattern: "warm", weight: 72 },
		{ pattern: "tere", weight: 78 },
		{ pattern: "ganbare", weight: 90 },
		{ pattern: "wave", weight: 68 },
		{ pattern: "bye", weight: 60 },
		{ pattern: "blush", weight: 72 },
		{ pattern: "鼓励", weight: 100 },
		{ pattern: "安慰", weight: 98 },
		{ pattern: "点头", weight: 92 },
		{ pattern: "加油", weight: 92 },
		{ pattern: "害羞", weight: 86 },
		{ pattern: "哭", weight: 82 },
		{ pattern: "难过", weight: 80 },
		{ pattern: "伤心", weight: 80 },
		{ pattern: "委屈", weight: 78 },
		{ pattern: "脸红", weight: 76 },
		{ pattern: "温柔", weight: 75 },
		{ pattern: "流泪", weight: 75 },
		{ pattern: "抱抱", weight: 75 },
		{ pattern: "担心", weight: 72 },
	],
	surprised: [
		{ pattern: "surprised", weight: 100 },
		{ pattern: "surprise", weight: 98 },
		{ pattern: "shock", weight: 95 },
		{ pattern: "bikkuri", weight: 92 },
		{ pattern: "odoroki", weight: 92 },
		{ pattern: "gasp", weight: 88 },
		{ pattern: "startle", weight: 85 },
		{ pattern: "panic", weight: 82 },
		{ pattern: "amaze", weight: 80 },
		{ pattern: "wow", weight: 78 },
		{ pattern: "alert", weight: 75 },
		{ pattern: "kandou", weight: 72 },
		{ pattern: "惊讶", weight: 100 },
		{ pattern: "震惊", weight: 95 },
		{ pattern: "吃惊", weight: 95 },
		{ pattern: "惊吓", weight: 90 },
		{ pattern: "惊呆", weight: 88 },
		{ pattern: "流冷汗", weight: 86 },
		{ pattern: "冷汗", weight: 84 },
		{ pattern: "＞＜", weight: 82 },
		{ pattern: "><", weight: 82 },
		{ pattern: "提醒", weight: 80 },
		{ pattern: "惊", weight: 72 },
		{ pattern: "吓", weight: 70 },
	],
	check: [
		{ pattern: "check", weight: 100 },
		{ pattern: "search", weight: 92 },
		{ pattern: "inspect", weight: 90 },
		{ pattern: "study", weight: 88 },
		{ pattern: "read", weight: 85 },
		{ pattern: "book", weight: 85 },
		{ pattern: "note", weight: 85 },
		{ pattern: "memo", weight: 85 },
		{ pattern: "write", weight: 82 },
		{ pattern: "glasses", weight: 80 },
		{ pattern: "tablet", weight: 75 },
		{ pattern: "phone", weight: 72 },
		{ pattern: "look", weight: 65 },
		{ pattern: "查资料", weight: 100 },
		{ pattern: "笔记", weight: 95 },
		{ pattern: "看书", weight: 92 },
		{ pattern: "阅读", weight: 90 },
		{ pattern: "写字", weight: 88 },
		{ pattern: "记录", weight: 85 },
		{ pattern: "整理", weight: 85 },
		{ pattern: "单片眼镜", weight: 86 },
		{ pattern: "黑框眼镜", weight: 84 },
		{ pattern: "眼镜", weight: 82 },
		{ pattern: "竖食指", weight: 80 },
		{ pattern: "学习", weight: 80 },
		{ pattern: "研究", weight: 78 },
		{ pattern: "检查", weight: 78 },
		{ pattern: "观察", weight: 75 },
		{ pattern: "查", weight: 70 },
	],
	serious: [
		{ pattern: "serious", weight: 100 },
		{ pattern: "angry", weight: 95 },
		{ pattern: "denial", weight: 92 },
		{ pattern: "strict", weight: 90 },
		{ pattern: "stern", weight: 88 },
		{ pattern: "frown", weight: 85 },
		{ pattern: "glare", weight: 85 },
		{ pattern: "mad", weight: 84 },
		{ pattern: "ikari", weight: 88 },
		{ pattern: "okoru", weight: 88 },
		{ pattern: "shinken", weight: 90 },
		{ pattern: "majime", weight: 90 },
		{ pattern: "focus", weight: 80 },
		{ pattern: "determined", weight: 80 },
		{ pattern: "pout", weight: 72 },
		{ pattern: "komaru", weight: 65 },
		{ pattern: "认真", weight: 100 },
		{ pattern: "严肃", weight: 98 },
		{ pattern: "生气", weight: 95 },
		{ pattern: "愤怒", weight: 92 },
		{ pattern: "严厉", weight: 90 },
		{ pattern: "皱眉", weight: 86 },
		{ pattern: "黑脸", weight: 88 },
		{ pattern: "钢盆", weight: 82 },
		{ pattern: "前倾", weight: 76 },
		{ pattern: "否认", weight: 84 },
		{ pattern: "拒绝", weight: 82 },
		{ pattern: "摇头", weight: 80 },
		{ pattern: "坚定", weight: 80 },
		{ pattern: "专注", weight: 78 },
		{ pattern: "怒", weight: 78 },
		{ pattern: "鼓嘴", weight: 70 },
	],
};

export function ensureModelsDir(dataDir: string): string {
	const dir = path.join(dataDir, "models");
	fs.mkdirSync(dir, { recursive: true });
	return dir;
}

export function assertValidModelId(modelId: string): string {
	if (!isValidModelId(modelId)) {
		throw new Error(`Invalid modelId: ${String(modelId)}`);
	}
	return modelId;
}

function toPosixPath(p: string): string {
	return p.split(path.sep).join("/");
}

function normalizeRefPath(ref: string): string {
	return ref.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

function isUnsafeRelativePath(relPath: string): boolean {
	if (!relPath || relPath.includes("\0")) return true;
	const norm = relPath.replace(/\\/g, "/");
	if (norm.startsWith("/") || /^[a-zA-Z]:/.test(norm)) return true;
	const parts = norm.split("/");
	return parts.some((seg) => seg === "..");
}

function resolveConfined(rootDir: string, relPath: string): string | null {
	if (isUnsafeRelativePath(relPath)) return null;
	const root = path.resolve(rootDir);
	const target = path.resolve(root, relPath);
	const rel = path.relative(root, target);
	if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
	return target;
}

function resolveFromBaseConfined(rootDir: string, baseDir: string, relRef: string): string | null {
	if (isUnsafeRelativePath(relRef)) return null;
	const root = path.resolve(rootDir);
	const target = path.resolve(baseDir, relRef);
	const rel = path.relative(root, target);
	if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
	return target;
}

function mimeForPath(filePath: string): string {
	const lower = filePath.toLowerCase();
	if (lower.endsWith(".png")) return "image/png";
	if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
	if (lower.endsWith(".webp")) return "image/webp";
	if (lower.endsWith(".gif")) return "image/gif";
	if (lower.endsWith(".json")) return "application/json";
	return "application/octet-stream";
}

function atomicWriteJson(filePath: string, value: unknown): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
	try {
		fs.writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
		fs.renameSync(tmpPath, filePath);
	} catch (err) {
		try {
			fs.unlinkSync(tmpPath);
		} catch {
			// ignore cleanup error
		}
		throw err;
	}
}

function findModel3Json(modelDir: string, maxDepth = 2): string | null {
	const queue: Array<{ dir: string; depth: number }> = [{ dir: modelDir, depth: 0 }];
	while (queue.length > 0) {
		const current = queue.shift()!;
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(current.dir, { withFileTypes: true });
		} catch {
			continue;
		}
		entries.sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of entries) {
			if (entry.isFile() && entry.name.toLowerCase().endsWith(".model3.json")) {
				return path.join(current.dir, entry.name);
			}
		}
		if (current.depth < maxDepth) {
			for (const entry of entries) {
				if (!entry.isDirectory()) continue;
				if (entry.name.startsWith(".") || entry.name === "__MACOSX" || entry.name.toLowerCase() === "avatars") {
					continue;
				}
				queue.push({ dir: path.join(current.dir, entry.name), depth: current.depth + 1 });
			}
		}
	}
	return null;
}

function readMocVersion(mocPath: string): number | null {
	let fd: number | null = null;
	try {
		fd = fs.openSync(mocPath, "r");
		const buf = Buffer.alloc(8);
		const bytesRead = fs.readSync(fd, buf, 0, 8, 0);
		if (bytesRead < 5) return null;
		if (buf.subarray(0, 4).toString("ascii") !== "MOC3") return null;
		const version = buf[4];
		if (typeof version === "number" && version >= 1 && version <= 20) {
			return version;
		}
		return null;
	} catch {
		return null;
	} finally {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch {
				// ignore
			}
		}
	}
}

function scanCustomAvatars(modelDir: string, modelJsonDir: string): Record<string, string> {
	const out: Record<string, string> = {};
	const candidateDirs = [path.join(modelDir, "avatars")];
	if (path.resolve(modelJsonDir) !== path.resolve(modelDir)) {
		candidateDirs.push(path.join(modelJsonDir, "avatars"));
	}

	for (const dir of candidateDirs) {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		entries.sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of entries) {
			if (!entry.isFile()) continue;
			const ext = path.extname(entry.name).toLowerCase();
			if (!AVATAR_EXTS.has(ext)) continue;
			const rawStem = entry.name.slice(0, -ext.length);
			const normalizedStem = rawStem.trim().toLowerCase().replace(/[\s-]+/g, "_");
			if (!normalizedStem || out[normalizedStem]) continue;
			const relPath = toPosixPath(path.relative(modelDir, path.join(dir, entry.name)));
			out[normalizedStem] = relPath;
		}
		if (Object.keys(out).length > 0) break;
	}

	return out;
}

function stripExpressionStem(fileRef: string): string {
	const base = path.posix.basename(normalizeRefPath(fileRef));
	return base.replace(/\.exp3\.json$/i, "").replace(/\.json$/i, "").trim();
}

function stripMotionStem(fileRef: string): string {
	const base = path.posix.basename(normalizeRefPath(fileRef));
	return base.replace(/\.motion3\.json$/i, "").replace(/\.json$/i, "").trim();
}

function scanLooseLive2DFiles(baseDir: string, maxDepth = 3): { expressions: string[]; motions: string[] } {
	const expressions: string[] = [];
	const motions: string[] = [];
	const queue: Array<{ dir: string; depth: number }> = [{ dir: baseDir, depth: 0 }];
	while (queue.length > 0) {
		const current = queue.shift()!;
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(current.dir, { withFileTypes: true });
		} catch {
			continue;
		}
		entries.sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of entries) {
			if (entry.isFile()) {
				const lower = entry.name.toLowerCase();
				if (lower.endsWith(".exp3.json")) {
					expressions.push(path.join(current.dir, entry.name));
				} else if (lower.endsWith(".motion3.json")) {
					motions.push(path.join(current.dir, entry.name));
				}
			} else if (entry.isDirectory() && current.depth < maxDepth) {
				if (entry.name.startsWith(".") || entry.name === "__MACOSX" || entry.name.toLowerCase() === "avatars") {
					continue;
				}
				queue.push({ dir: path.join(current.dir, entry.name), depth: current.depth + 1 });
			}
		}
	}
	return { expressions, motions };
}

export function probeModelDir(modelId: string, modelDir: string): ModelCapabilities | null {
	const modelJsonAbs = findModel3Json(modelDir, 2);
	if (!modelJsonAbs) return null;

	let rawJson: unknown;
	try {
		rawJson = JSON.parse(fs.readFileSync(modelJsonAbs, "utf8"));
	} catch {
		return null;
	}
	if (!rawJson || typeof rawJson !== "object" || Array.isArray(rawJson)) return null;

	const obj = rawJson as Record<string, unknown>;
	const refs =
		obj.FileReferences && typeof obj.FileReferences === "object" && !Array.isArray(obj.FileReferences)
			? (obj.FileReferences as Record<string, unknown>)
			: {};
	const modelJsonDir = path.dirname(modelJsonAbs);
	const modelFile = toPosixPath(path.relative(modelDir, modelJsonAbs));

	let mocVersion: number | null = null;
	if (typeof refs.Moc === "string" && refs.Moc.trim()) {
		const mocAbs = resolveFromBaseConfined(modelDir, modelJsonDir, normalizeRefPath(refs.Moc));
		if (mocAbs) {
			mocVersion = readMocVersion(mocAbs);
		}
	}

	const textures = Array.isArray(refs.Textures)
		? refs.Textures.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
		: [];

	const hasPhysics = typeof refs.Physics === "string" && refs.Physics.trim().length > 0;
	const hasPose = typeof refs.Pose === "string" && refs.Pose.trim().length > 0;

	let hasEyeBlink = false;
	let hasLipSync = false;
	if (Array.isArray(obj.Groups)) {
		for (const item of obj.Groups) {
			if (!item || typeof item !== "object" || Array.isArray(item)) continue;
			const group = item as Record<string, unknown>;
			const name = typeof group.Name === "string" ? group.Name.trim().toLowerCase() : "";
			const ids = Array.isArray(group.Ids)
				? group.Ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
				: [];
			if (name === "eyeblink" && ids.length > 0) hasEyeBlink = true;
			if (name === "lipsync" && ids.length > 0) hasLipSync = true;
		}
	}

	const motions: string[] = [];
	const seenMotions = new Set<string>();
	const seenMotionFiles = new Set<string>();
	if (refs.Motions && typeof refs.Motions === "object" && !Array.isArray(refs.Motions)) {
		for (const [key, list] of Object.entries(refs.Motions as Record<string, unknown>)) {
			const trimmedKey = key.trim();
			if (!trimmedKey) continue;
			if (Array.isArray(list) && list.length > 0) {
				if (!seenMotions.has(trimmedKey)) {
					seenMotions.add(trimmedKey);
					motions.push(trimmedKey);
				}
				for (const item of list) {
					if (item && typeof item === "object" && !Array.isArray(item)) {
						const f = (item as Record<string, unknown>).File;
						if (typeof f === "string" && f.trim()) {
							const abs = resolveFromBaseConfined(modelDir, modelJsonDir, normalizeRefPath(f));
							if (abs) seenMotionFiles.add(path.resolve(abs).toLowerCase());
						}
					}
				}
			}
		}
	}

	const expressions: string[] = [];
	const seenExpressions = new Set<string>();
	const seenExprFiles = new Set<string>();
	if (Array.isArray(refs.Expressions)) {
		for (const item of refs.Expressions) {
			if (!item || typeof item !== "object" || Array.isArray(item)) continue;
			const exp = item as Record<string, unknown>;
			let name = typeof exp.Name === "string" ? exp.Name.trim() : "";
			if (typeof exp.File === "string" && exp.File.trim()) {
				const abs = resolveFromBaseConfined(modelDir, modelJsonDir, normalizeRefPath(exp.File));
				if (abs) seenExprFiles.add(path.resolve(abs).toLowerCase());
				if (!name) name = stripExpressionStem(exp.File);
			}
			if (name && !seenExpressions.has(name)) {
				seenExpressions.add(name);
				expressions.push(name);
			}
		}
	}

	// Also discover loose VTube Studio *.exp3.json / *.motion3.json files not listed in model3.json
	const loose = scanLooseLive2DFiles(modelJsonDir, 3);
	for (const absMotion of loose.motions) {
		if (seenMotionFiles.has(path.resolve(absMotion).toLowerCase())) continue;
		const rel = toPosixPath(path.relative(modelJsonDir, absMotion));
		const stem = stripMotionStem(rel);
		if (stem && !seenMotions.has(stem)) {
			seenMotions.add(stem);
			motions.push(stem);
		}
	}
	for (const absExpr of loose.expressions) {
		if (seenExprFiles.has(path.resolve(absExpr).toLowerCase())) continue;
		const rel = toPosixPath(path.relative(modelJsonDir, absExpr));
		const stem = stripExpressionStem(rel);
		if (stem && !seenExpressions.has(stem)) {
			seenExpressions.add(stem);
			expressions.push(stem);
		}
	}

	const hasDirectionalMotions = motions.some((m) => /_[LCR]$/.test(m));
	const customAvatars = scanCustomAvatars(modelDir, modelJsonDir);

	return {
		modelId,
		modelFile,
		mocVersion,
		textureCount: textures.length,
		hasPhysics,
		hasPose,
		hasEyeBlink,
		hasLipSync,
		motionCount: motions.length,
		expressionCount: expressions.length,
		motions,
		expressions,
		hasDirectionalMotions,
		customAvatars,
	};
}

function isAscii(s: string): boolean {
	return /^[\x00-\x7F]+$/.test(s);
}

function tokenizeName(base: string): string[] {
	const splitCamel = base.replace(/([a-z])([A-Z])/g, "$1_$2");
	const lower = splitCamel.toLowerCase();
	const rawParts = lower.split(/[^a-z0-9\u4e00-\u9fff]+/).filter(Boolean);
	const tokens: string[] = [];
	for (const part of rawParts) {
		tokens.push(part);
		const alphaOnly = part.replace(/\d+$/g, "");
		if (alphaOnly && alphaOnly !== part) {
			tokens.push(alphaOnly);
		}
		const alphaChunks = part.match(/[a-z]+/g);
		if (alphaChunks) {
			for (const chunk of alphaChunks) {
				if (chunk !== part) tokens.push(chunk);
			}
		}
	}
	return tokens;
}

function directionalBonus(name: string): number {
	if (name.endsWith("_C")) return 3;
	if (!/_[LCR]$/.test(name)) return 2;
	if (name.endsWith("_L")) return 1;
	return 0;
}

function scoreCandidate(candidate: string, rules: readonly KeywordRule[]): number {
	const dirStripped = candidate.replace(/_[LCR]$/, "");
	const norm = dirStripped.toLowerCase();
	const normNoDigits = norm.replace(/\d+$/g, "");
	const tokens = tokenizeName(dirStripped);

	let best = 0;
	for (const rule of rules) {
		const p = rule.pattern.toLowerCase();
		let score = 0;
		if (norm === p || normNoDigits === p) {
			score = rule.weight + 40;
		} else if (!isAscii(p)) {
			if (norm.includes(p)) {
				score = rule.weight + (norm === p ? 40 : 25);
			}
		} else if (tokens.includes(p)) {
			score = rule.weight + 25;
		} else if (p.length >= 4 && norm.includes(p)) {
			score = rule.weight + 10;
		}
		if (score > best) best = score;
	}

	if (best <= 0) return 0;
	return best * 10 + directionalBonus(candidate);
}

function pickBestCandidate(
	candidates: readonly string[],
	rules: readonly KeywordRule[],
	used: Set<string>,
): string | undefined {
	let bestName: string | undefined;
	let bestScore = 0;
	for (const candidate of candidates) {
		let score = scoreCandidate(candidate, rules);
		if (score <= 0) continue;
		if (used.has(candidate)) {
			score -= 60;
		}
		if (score > bestScore) {
			bestScore = score;
			bestName = candidate;
		}
	}
	if (bestName) {
		used.add(bestName);
	}
	return bestName;
}

export function autoMapMoodBindings(caps: ModelCapabilities): Partial<Record<MoodId, MoodBinding>> {
	const bindings: Partial<Record<MoodId, MoodBinding>> = {};
	const usedMotions = new Set<string>();
	const usedExpressions = new Set<string>();

	for (const mood of MOOD_IDS) {
		const rules = MOOD_KEYWORDS[mood];
		const motion = pickBestCandidate(caps.motions, rules, usedMotions);
		const expression = pickBestCandidate(caps.expressions, rules, usedExpressions);
		if (motion || expression) {
			bindings[mood] = {
				...(motion ? { motion } : {}),
				...(expression ? { expression } : {}),
			};
		}
	}

	return bindings;
}

export function loadModelProfile(dataDir: string, modelId: string, caps: ModelCapabilities): ModelProfile {
	const safeId = assertValidModelId(modelId);
	const modelsDir = ensureModelsDir(dataDir);
	const modelDir = resolveConfined(modelsDir, safeId);
	if (!modelDir) {
		throw new Error(`Invalid model directory for: ${safeId}`);
	}
	const profilePath = path.join(modelDir, PROFILE_FILE);
	const autoBindings = autoMapMoodBindings(caps);

	if (fs.existsSync(profilePath)) {
		try {
			const parsed: unknown = JSON.parse(fs.readFileSync(profilePath, "utf8"));
			const sanitized = sanitizeModelProfile(parsed, safeId, autoBindings);
			// If an earlier scan left moodBindings empty (e.g. VTS loose Exp3/Animation files), upgrade once
			const hasAnyBinding = Object.values(sanitized.moodBindings).some((b) => Boolean(b?.motion || b?.expression));
			const hasAutoBinding = Object.values(autoBindings).some((b) => Boolean(b?.motion || b?.expression));
			if (!hasAnyBinding && hasAutoBinding) {
				const upgraded: ModelProfile = { ...sanitized, moodBindings: autoBindings };
				try {
					atomicWriteJson(profilePath, upgraded);
				} catch {
					// ignore
				}
				return upgraded;
			}
			return sanitized;
		} catch {
			// Fall through to regenerate clean profile
		}
	}

	const created = sanitizeModelProfile(null, safeId, autoBindings);
	try {
		atomicWriteJson(profilePath, created);
	} catch {
		// Non-fatal if read-only; return sanitized profile
	}
	return created;
}

export function saveModelProfile(dataDir: string, modelId: string, profile: ModelProfile): void {
	const safeId = assertValidModelId(modelId);
	const modelsDir = ensureModelsDir(dataDir);
	const modelDir = resolveConfined(modelsDir, safeId);
	if (!modelDir) {
		throw new Error(`Invalid model directory for: ${safeId}`);
	}
	fs.mkdirSync(modelDir, { recursive: true });
	atomicWriteJson(path.join(modelDir, PROFILE_FILE), profile);
}

export function scanModels(dataDir: string): ModelSummary[] {
	const modelsDir = ensureModelsDir(dataDir);
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(modelsDir, { withFileTypes: true });
	} catch {
		return [];
	}

	const results: ModelSummary[] = [];
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		if (!isValidModelId(entry.name)) continue;
		const modelDir = resolveConfined(modelsDir, entry.name);
		if (!modelDir) continue;
		const capabilities = probeModelDir(entry.name, modelDir);
		if (!capabilities) continue;
		const profile = loadModelProfile(dataDir, entry.name, capabilities);
		results.push({
			id: entry.name,
			displayName: profile.displayName,
			capabilities,
			profile,
		});
	}

	results.sort((a, b) => {
		const byName = a.displayName.localeCompare(b.displayName);
		return byName !== 0 ? byName : a.id.localeCompare(b.id);
	});
	return results;
}

function collectModelFileEntries(
	dataDir: string,
	modelId: string,
): {
	safeId: string;
	modelDir: string;
	modelJsonDir: string;
	capabilities: ModelCapabilities;
	modelJson: unknown;
	entries: Array<{ bundlePath: string; absPath: string; mime: string; size: number }>;
	customAvatars: Record<string, string>;
} {
	const safeId = assertValidModelId(modelId);
	const modelsDir = ensureModelsDir(dataDir);
	const modelDir = resolveConfined(modelsDir, safeId);
	if (!modelDir || !fs.existsSync(modelDir) || !fs.statSync(modelDir).isDirectory()) {
		throw new Error(`Model not found: ${safeId}`);
	}

	const capabilities = probeModelDir(safeId, modelDir);
	if (!capabilities) {
		throw new Error(`Model directory contains no valid *.model3.json: ${safeId}`);
	}

	const modelJsonAbs = resolveConfined(modelDir, capabilities.modelFile);
	if (!modelJsonAbs) {
		throw new Error(`Model definition escapes model directory: ${safeId}`);
	}

	const modelJson: unknown = JSON.parse(fs.readFileSync(modelJsonAbs, "utf8"));
	const modelJsonDir = path.dirname(modelJsonAbs);
	const entries: Array<{ bundlePath: string; absPath: string; mime: string; size: number }> = [];
	const seenPaths = new Set<string>();

	const registerEntry = (bundlePath: string, absPath: string): { mime: string; size: number } | null => {
		try {
			const stat = fs.statSync(absPath);
			if (!stat.isFile()) return null;
			const mime = mimeForPath(absPath);
			if (!seenPaths.has(bundlePath)) {
				seenPaths.add(bundlePath);
				entries.push({ bundlePath, absPath, mime, size: stat.size });
			}
			return { mime, size: stat.size };
		} catch {
			return null;
		}
	};

	const addModelRef = (rawRef: unknown): void => {
		if (typeof rawRef !== "string" || !rawRef.trim()) return;
		const normRef = normalizeRefPath(rawRef);
		const absPath = resolveFromBaseConfined(modelDir, modelJsonDir, normRef);
		if (!absPath) return;
		registerEntry(normRef, absPath);
	};

	if (modelJson && typeof modelJson === "object" && !Array.isArray(modelJson)) {
		const obj = modelJson as Record<string, unknown>;
		const refs =
			obj.FileReferences && typeof obj.FileReferences === "object" && !Array.isArray(obj.FileReferences)
				? (obj.FileReferences as Record<string, unknown>)
				: {};

		addModelRef(refs.Moc);
		if (Array.isArray(refs.Textures)) {
			for (const tex of refs.Textures) addModelRef(tex);
		}
		addModelRef(refs.Physics);
		addModelRef(refs.Pose);
		addModelRef(refs.DisplayInfo);
		addModelRef(refs.UserData);

		if (refs.Motions && typeof refs.Motions === "object" && !Array.isArray(refs.Motions)) {
			for (const group of Object.values(refs.Motions as Record<string, unknown>)) {
				if (!Array.isArray(group)) continue;
				for (const item of group) {
					if (item && typeof item === "object" && !Array.isArray(item)) {
						addModelRef((item as Record<string, unknown>).File);
					}
				}
			}
		}

		if (Array.isArray(refs.Expressions)) {
			for (const item of refs.Expressions) {
				if (item && typeof item === "object" && !Array.isArray(item)) {
					addModelRef((item as Record<string, unknown>).File);
				}
			}
		}
	}

	// Include loose VTS *.exp3.json and *.motion3.json files so expressions/motions work out of the box
	const loose = scanLooseLive2DFiles(modelJsonDir, 3);
	for (const absPath of [...loose.expressions, ...loose.motions]) {
		const rel = toPosixPath(path.relative(modelJsonDir, absPath));
		registerEntry(normalizeRefPath(rel), absPath);
	}

	const customAvatars: Record<string, string> = {};
	for (const [stem, relPath] of Object.entries(capabilities.customAvatars)) {
		const absPath = resolveConfined(modelDir, relPath);
		if (!absPath) continue;
		const registered = registerEntry(relPath, absPath);
		if (registered) {
			try {
				const buf = fs.readFileSync(absPath);
				customAvatars[stem] = `data:${registered.mime};base64,${buf.toString("base64")}`;
			} catch {
				// ignore
			}
		}
	}

	return { safeId, modelDir, modelJsonDir, capabilities, modelJson, entries, customAvatars };
}

export function loadModelBundle(dataDir: string, modelId: string): CompanionModelBundle {
	const collected = collectModelFileEntries(dataDir, modelId);
	const files: CompanionBundleFile[] = [];
	for (const entry of collected.entries) {
		try {
			const buf = fs.readFileSync(entry.absPath);
			files.push({
				path: entry.bundlePath,
				mime: entry.mime,
				base64: buf.toString("base64"),
			});
		} catch {
			// skip unreadable file
		}
	}

	return {
		id: collected.safeId,
		modelFile: collected.capabilities.modelFile,
		modelJson: collected.modelJson,
		files,
		customAvatars: collected.customAvatars,
		capabilities: collected.capabilities,
	};
}

export function loadModelManifest(dataDir: string, modelId: string): CompanionModelManifest {
	const collected = collectModelFileEntries(dataDir, modelId);
	const files: CompanionManifestFile[] = [];
	for (const entry of collected.entries) {
		const inline = entry.size <= INLINE_MANIFEST_FILE_LIMIT;
		let base64: string | undefined;
		if (inline) {
			try {
				base64 = fs.readFileSync(entry.absPath).toString("base64");
			} catch {
				continue;
			}
		}
		files.push({
			path: entry.bundlePath,
			mime: entry.mime,
			size: entry.size,
			...(base64 !== undefined ? { base64 } : {}),
		});
	}

	return {
		id: collected.safeId,
		modelFile: collected.capabilities.modelFile,
		modelJson: collected.modelJson,
		files,
		customAvatars: collected.customAvatars,
		capabilities: collected.capabilities,
	};
}

export function loadModelFileChunk(
	dataDir: string,
	modelId: string,
	relPath: string,
	offset = 0,
	length = MAX_CHUNK_BYTES,
): ModelFileChunkResponse {
	const safeId = assertValidModelId(modelId);
	const modelsDir = ensureModelsDir(dataDir);
	const modelDir = resolveConfined(modelsDir, safeId);
	if (!modelDir || !fs.existsSync(modelDir) || !fs.statSync(modelDir).isDirectory()) {
		throw new Error(`Model not found: ${safeId}`);
	}
	const capabilities = probeModelDir(safeId, modelDir);
	if (!capabilities) {
		throw new Error(`Model directory contains no valid *.model3.json: ${safeId}`);
	}
	const modelJsonAbs = resolveConfined(modelDir, capabilities.modelFile);
	if (!modelJsonAbs) {
		throw new Error(`Model definition escapes model directory: ${safeId}`);
	}
	const modelJsonDir = path.dirname(modelJsonAbs);
	const norm = normalizeRefPath(relPath);
	const absPath =
		resolveFromBaseConfined(modelDir, modelJsonDir, norm) ?? resolveConfined(modelDir, norm);
	if (!absPath || !fs.existsSync(absPath)) {
		throw new Error(`Model file not found: ${relPath}`);
	}

	const stat = fs.statSync(absPath);
	if (!stat.isFile()) {
		throw new Error(`Not a file: ${relPath}`);
	}

	const totalSize = stat.size;
	const safeOffset = Math.max(0, Math.min(totalSize, Math.floor(Number.isFinite(offset) ? offset : 0)));
	const safeLen = Math.max(1, Math.min(MAX_CHUNK_BYTES, Math.floor(Number.isFinite(length) ? length : MAX_CHUNK_BYTES)));
	const toRead = Math.min(safeLen, Math.max(0, totalSize - safeOffset));

	const buf = Buffer.alloc(toRead);
	let bytesRead = 0;
	if (toRead > 0) {
		const fd = fs.openSync(absPath, "r");
		try {
			bytesRead = fs.readSync(fd, buf, 0, toRead, safeOffset);
		} finally {
			fs.closeSync(fd);
		}
	}

	return {
		base64: buf.subarray(0, bytesRead).toString("base64"),
		offset: safeOffset,
		length: bytesRead,
		totalSize,
		eof: safeOffset + bytesRead >= totalSize,
	};
}

function sanitizeZipModelId(rawName: string): string {
	const withoutExt = rawName.replace(/\.zip$/i, "").replace(/\.model3\.json$/i, "");
	const cleaned = withoutExt
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 64);
	return cleaned || "model";
}

function pickUniqueModelId(modelsDir: string, baseId: string): string {
	let candidate = baseId;
	let suffix = 2;
	while (fs.existsSync(path.join(modelsDir, candidate))) {
		candidate = `${baseId}-${suffix}`;
		suffix += 1;
	}
	return candidate;
}

export function importModelZipFromBuffer(
	dataDir: string,
	fileName: string,
	zipBuf: Buffer,
): { modelId: string; summary: ModelSummary } {
	if (zipBuf.length === 0) {
		throw new Error("ZIP payload decoded to empty buffer.");
	}
	if (zipBuf.length > MAX_ZIP_BYTES) {
		throw new Error("ZIP archive exceeds maximum allowed size.");
	}

	let rawEntries: Record<string, Uint8Array>;
	try {
		rawEntries = unzipSync(new Uint8Array(zipBuf));
	} catch (err) {
		throw new Error(`Failed to unzip archive: ${err instanceof Error ? err.message : String(err)}`);
	}

	const validFiles: Array<{ parts: string[]; data: Uint8Array }> = [];
	let totalBytes = 0;

	for (const [rawEntryName, data] of Object.entries(rawEntries)) {
		if (rawEntryName.includes("\0")) {
			throw new Error(`Unsafe ZIP entry path: ${rawEntryName}`);
		}
		if (rawEntryName.startsWith("/") || rawEntryName.startsWith("\\") || /^[a-zA-Z]:/.test(rawEntryName)) {
			throw new Error(`Unsafe absolute path in ZIP archive: ${rawEntryName}`);
		}
		const normalized = rawEntryName.replace(/\\/g, "/");
		const segments = normalized.split("/");
		if (segments.some((seg) => seg === "..")) {
			throw new Error(`Path traversal detected in ZIP archive: ${rawEntryName}`);
		}

		// Skip directory entries
		if (normalized.endsWith("/")) continue;

		const cleanSegments = segments.filter((seg) => seg.length > 0 && seg !== ".");
		if (cleanSegments.length === 0) continue;

		// Skip macOS metadata and Windows thumbnail files
		const first = cleanSegments[0]!;
		const last = cleanSegments[cleanSegments.length - 1]!;
		if (first === "__MACOSX" || last === ".DS_Store" || last.toLowerCase() === "thumbs.db" || last.startsWith("._")) {
			continue;
		}

		totalBytes += data.byteLength;
		if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
			throw new Error("ZIP archive exceeds maximum uncompressed size.");
		}
		validFiles.push({ parts: cleanSegments, data });
	}

	if (validFiles.length === 0) {
		throw new Error("ZIP archive contains no usable files.");
	}

	// Strip a single common top-level wrapper folder when every file resides inside it
	let strippedRootName: string | null = null;
	const firstSegment = validFiles[0]!.parts[0]!;
	if (validFiles.every((f) => f.parts.length >= 2 && f.parts[0] === firstSegment)) {
		strippedRootName = firstSegment;
		for (const f of validFiles) {
			f.parts = f.parts.slice(1);
		}
	}

	const model3Entry = validFiles.find(
		(f) => f.parts.length <= 4 && f.parts[f.parts.length - 1]!.toLowerCase().endsWith(".model3.json"),
	);
	if (!model3Entry) {
		throw new Error("ZIP archive does not contain a *.model3.json file within supported depth.");
	}

	const modelsDir = ensureModelsDir(dataDir);
	const preferredName =
		fileName && fileName.trim()
			? fileName.trim()
			: strippedRootName ?? model3Entry.parts[model3Entry.parts.length - 1]!;
	const baseId = sanitizeZipModelId(preferredName);
	const modelId = pickUniqueModelId(modelsDir, baseId);
	const targetDir = resolveConfined(modelsDir, modelId);
	if (!targetDir) {
		throw new Error(`Unable to allocate safe directory for model: ${modelId}`);
	}

	fs.mkdirSync(targetDir, { recursive: true });
	try {
		for (const file of validFiles) {
			const relPath = file.parts.join("/");
			const dest = resolveConfined(targetDir, relPath);
			if (!dest) {
				throw new Error(`Unsafe target path in ZIP archive: ${relPath}`);
			}
			fs.mkdirSync(path.dirname(dest), { recursive: true });
			fs.writeFileSync(dest, file.data);
		}

		const capabilities = probeModelDir(modelId, targetDir);
		if (!capabilities) {
			throw new Error("Extracted ZIP archive does not contain a valid *.model3.json file.");
		}
		const profile = loadModelProfile(dataDir, modelId, capabilities);
		return {
			modelId,
			summary: {
				id: modelId,
				displayName: profile.displayName,
				capabilities,
				profile,
			},
		};
	} catch (err) {
		try {
			fs.rmSync(targetDir, { recursive: true, force: true });
		} catch {
			// ignore cleanup error
		}
		throw err;
	}
}

export function importModelZip(
	dataDir: string,
	fileName: string,
	base64: string,
): { modelId: string; summary: ModelSummary } {
	if (typeof base64 !== "string" || !base64.trim()) {
		throw new Error("ZIP payload is empty.");
	}
	const stripped = base64.replace(/^data:[^;]+;base64,/i, "").trim();
	const zipBuf = Buffer.from(stripped, "base64");
	return importModelZipFromBuffer(dataDir, fileName, zipBuf);
}

export function openModelsFolder(dataDir: string): void {
	const dir = ensureModelsDir(dataDir);
	const cmd =
		process.platform === "win32" ? "explorer.exe" : process.platform === "darwin" ? "open" : "xdg-open";
	const child = spawn(cmd, [dir], { detached: true, stdio: "ignore" });
	child.unref();
}
