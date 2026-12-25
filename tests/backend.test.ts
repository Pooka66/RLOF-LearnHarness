import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import type {
	ChatListItem,
	ChatRecord,
	GraphSnapshot,
	PluginBackendContext,
	PluginInstructions,
	PluginLearningData,
	PluginTools,
} from "learnharness-plugin-api";
import {
	autoMapMoodBindings,
	ensureModelsDir,
	importModelZip,
	loadModelBundle,
	probeModelDir,
	scanModels,
} from "../src/backend/models.ts";
import { computeLearningMetrics } from "../src/backend/metrics.ts";
import { activate } from "../src/backend.ts";
import type { ModelCapabilities } from "../src/shared/contract.ts";

function makeMoc3(version: number): Uint8Array {
	const buf = new Uint8Array(16);
	buf[0] = "M".charCodeAt(0);
	buf[1] = "O".charCodeAt(0);
	buf[2] = "C".charCodeAt(0);
	buf[3] = "3".charCodeAt(0);
	buf[4] = version;
	return buf;
}

describe("live2d-companion backend: models", () => {
	let tmpDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-live2d-test-"));
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it("probes a synthetic Cubism 5 model with directional motions, physics, EyeBlink/LipSync, and custom avatars", () => {
		const modelDir = path.join(tmpDir, "models", "synth-char");
		fs.mkdirSync(path.join(modelDir, "motions"), { recursive: true });
		fs.mkdirSync(path.join(modelDir, "expressions"), { recursive: true });
		fs.mkdirSync(path.join(modelDir, "textures"), { recursive: true });
		fs.mkdirSync(path.join(modelDir, "avatars"), { recursive: true });

		fs.writeFileSync(path.join(modelDir, "synth.moc3"), makeMoc3(5));
		fs.writeFileSync(path.join(modelDir, "synth.physics3.json"), "{}");
		fs.writeFileSync(path.join(modelDir, "synth.pose3.json"), "{}");
		fs.writeFileSync(path.join(modelDir, "textures", "tex0.png"), Buffer.from([137, 80, 78, 71]));
		fs.writeFileSync(path.join(modelDir, "textures", "tex1.png"), Buffer.from([137, 80, 78, 71]));
		fs.writeFileSync(path.join(modelDir, "motions", "idle01_L.motion3.json"), "{}");
		fs.writeFileSync(path.join(modelDir, "motions", "idle01_C.motion3.json"), "{}");
		fs.writeFileSync(path.join(modelDir, "motions", "idle01_R.motion3.json"), "{}");
		fs.writeFileSync(path.join(modelDir, "motions", "bsmile01_L.motion3.json"), "{}");
		fs.writeFileSync(path.join(modelDir, "expressions", "happy.exp3.json"), "{}");
		fs.writeFileSync(path.join(modelDir, "expressions", "serious.exp3.json"), "{}");
		fs.writeFileSync(path.join(modelDir, "avatars", "Happy.PNG"), Buffer.from([137, 80, 78, 71]));
		fs.writeFileSync(path.join(modelDir, "avatars", "thinking.webp"), Buffer.from("RIFF"));

		const modelJson = {
			Version: 3,
			FileReferences: {
				Moc: "synth.moc3",
				Textures: ["textures/tex0.png", "textures/tex1.png"],
				Physics: "synth.physics3.json",
				Pose: "synth.pose3.json",
				Motions: {
					idle01_L: [{ File: "motions/idle01_L.motion3.json" }],
					idle01_C: [{ File: "motions/idle01_C.motion3.json" }],
					idle01_R: [{ File: "motions/idle01_R.motion3.json" }],
					bsmile01_L: [{ File: "motions/bsmile01_L.motion3.json" }],
				},
				Expressions: [
					{ Name: "happy", File: "expressions/happy.exp3.json" },
					{ File: "expressions/serious.exp3.json" },
				],
			},
			Groups: [
				{ Target: "Parameter", Name: "EyeBlink", Ids: ["ParamEyeLOpen", "ParamEyeROpen"] },
				{ Target: "Parameter", Name: "LipSync", Ids: ["ParamMouthOpenY"] },
			],
		};
		fs.writeFileSync(path.join(modelDir, "synth.model3.json"), JSON.stringify(modelJson, null, 2));

		const caps = probeModelDir("synth-char", modelDir);
		assert.ok(caps);
		assert.equal(caps.modelId, "synth-char");
		assert.equal(caps.modelFile, "synth.model3.json");
		assert.equal(caps.mocVersion, 5);
		assert.equal(caps.textureCount, 2);
		assert.equal(caps.hasPhysics, true);
		assert.equal(caps.hasPose, true);
		assert.equal(caps.hasEyeBlink, true);
		assert.equal(caps.hasLipSync, true);
		assert.equal(caps.motionCount, 4);
		assert.equal(caps.expressionCount, 2);
		assert.deepEqual(caps.expressions, ["happy", "serious"]);
		assert.equal(caps.hasDirectionalMotions, true);
		assert.equal(caps.customAvatars.happy, "avatars/Happy.PNG");
		assert.equal(caps.customAvatars.thinking, "avatars/thinking.webp");

		const bundle = loadModelBundle(tmpDir, "synth-char");
		assert.equal(bundle.id, "synth-char");
		assert.ok(bundle.files.some((f) => f.path === "synth.moc3"));
		assert.ok(bundle.files.some((f) => f.path === "textures/tex0.png" && f.mime === "image/png"));
		assert.ok(bundle.files.some((f) => f.path === "motions/idle01_L.motion3.json"));
		assert.ok(bundle.files.some((f) => f.path === "avatars/Happy.PNG"));
		assert.ok(bundle.customAvatars.happy?.startsWith("data:image/png;base64,"));
	});

	it("probes a minimal 0-motion VTS model gracefully", () => {
		const modelDir = path.join(tmpDir, "models", "vts-mini");
		fs.mkdirSync(path.join(modelDir, "nested"), { recursive: true });
		fs.writeFileSync(path.join(modelDir, "nested", "vts.moc3"), makeMoc3(4));
		fs.writeFileSync(path.join(modelDir, "nested", "tex.png"), Buffer.from([1, 2, 3, 4]));
		fs.writeFileSync(
			path.join(modelDir, "nested", "vts.model3.json"),
			JSON.stringify({
				Version: 3,
				FileReferences: {
					Moc: "vts.moc3",
					Textures: ["tex.png"],
					Expressions: [
						{ Name: "微笑", File: "smile.exp3.json" },
						{ Name: "生气", File: "angry.exp3.json" },
					],
				},
			}),
		);

		const caps = probeModelDir("vts-mini", modelDir);
		assert.ok(caps);
		assert.equal(caps.modelFile, "nested/vts.model3.json");
		assert.equal(caps.mocVersion, 4);
		assert.equal(caps.textureCount, 1);
		assert.equal(caps.hasPhysics, false);
		assert.equal(caps.hasPose, false);
		assert.equal(caps.hasEyeBlink, false);
		assert.equal(caps.hasLipSync, false);
		assert.equal(caps.motionCount, 0);
		assert.equal(caps.expressionCount, 2);
		assert.equal(caps.hasDirectionalMotions, false);
		assert.deepEqual(caps.customAvatars, {});
	});

	it("autoMapMoodBindings maps BanG Dream directional motions accurately (preferring _C over _L/_R)", () => {
		const caps: ModelCapabilities = {
			modelId: "bang",
			modelFile: "bang.model3.json",
			mocVersion: 4,
			textureCount: 1,
			hasPhysics: true,
			hasPose: false,
			hasEyeBlink: true,
			hasLipSync: true,
			motionCount: 15,
			expressionCount: 6,
			motions: [
				"idle01_R",
				"idle01_C",
				"idle01_L",
				"thinking01_C",
				"thinking01_L",
				"question01_L",
				"bsmile01_R",
				"bsmile01_L",
				"kime01_L",
				"nod01_L",
				"shy01_L",
				"surprised01_L",
				"check01_C",
				"denial01_L",
				"angry01_R",
				"angry01_L",
			],
			expressions: ["default", "wink", "sad", "shock", "serious", "thinking"],
			hasDirectionalMotions: true,
			customAvatars: {},
		};

		const mapped = autoMapMoodBindings(caps);
		assert.equal(mapped.idle?.motion, "idle01_C");
		assert.equal(mapped.idle?.expression, "default");
		assert.equal(mapped.thinking?.motion, "thinking01_C");
		assert.equal(mapped.thinking?.expression, "thinking");
		assert.equal(mapped.question?.motion, "question01_L");
		assert.equal(mapped.happy?.motion, "bsmile01_L");
		assert.equal(mapped.happy?.expression, "wink");
		assert.equal(mapped.encourage?.motion, "nod01_L");
		assert.equal(mapped.encourage?.expression, "sad");
		assert.equal(mapped.surprised?.motion, "surprised01_L");
		assert.equal(mapped.surprised?.expression, "shock");
		assert.equal(mapped.check?.motion, "check01_C");
		assert.equal(mapped.serious?.motion, "angry01_L");
		assert.equal(mapped.serious?.expression, "serious");

		// When only denial is available, it maps to serious
		const denialOnly = autoMapMoodBindings({ ...caps, motions: ["denial01_R", "denial01_L"] });
		assert.equal(denialOnly.serious?.motion, "denial01_L");
	});

	it("autoMapMoodBindings maps Chinese VTS expression names accurately", () => {
		const caps: ModelCapabilities = {
			modelId: "cn-vts",
			modelFile: "cn.model3.json",
			mocVersion: 5,
			textureCount: 1,
			hasPhysics: true,
			hasPose: false,
			hasEyeBlink: true,
			hasLipSync: true,
			motionCount: 0,
			expressionCount: 9,
			motions: [],
			expressions: ["待机", "思考", "疑惑", "开心", "微笑", "害羞", "惊讶", "看书", "认真", "生气", "点头"],
			hasDirectionalMotions: false,
			customAvatars: {},
		};

		const mapped = autoMapMoodBindings(caps);
		assert.equal(mapped.idle?.expression, "待机");
		assert.equal(mapped.thinking?.expression, "思考");
		assert.equal(mapped.question?.expression, "疑惑");
		assert.equal(mapped.happy?.expression, "开心");
		assert.equal(mapped.encourage?.expression, "点头");
		assert.equal(mapped.surprised?.expression, "惊讶");
		assert.equal(mapped.check?.expression, "看书");
		assert.equal(mapped.serious?.expression, "认真");
	});

	it("importModelZip strips a single nested root folder, avoids collisions, and rejects path traversal", () => {
		const goodZip = zipSync({
			"WrapperFolder/char.model3.json": strToU8(
				JSON.stringify({
					Version: 3,
					FileReferences: {
						Moc: "char.moc3",
						Textures: ["tex.png"],
					},
				}),
			),
			"WrapperFolder/char.moc3": makeMoc3(5),
			"WrapperFolder/tex.png": new Uint8Array([137, 80, 78, 71]),
			"__MACOSX/._char.model3.json": strToU8("junk"),
		});
		const goodB64 = Buffer.from(goodZip).toString("base64");

		const first = importModelZip(tmpDir, "My Character!.zip", goodB64);
		assert.equal(first.modelId, "my-character");
		assert.equal(first.summary.capabilities.modelFile, "char.model3.json");
		assert.equal(first.summary.capabilities.mocVersion, 5);
		assert.ok(fs.existsSync(path.join(ensureModelsDir(tmpDir), "my-character", "char.model3.json")));

		// Importing again with same filename picks a unique suffix instead of overwriting
		const second = importModelZip(tmpDir, "My Character!.zip", goodB64);
		assert.equal(second.modelId, "my-character-2");
		assert.equal(scanModels(tmpDir).length, 2);

		// Reject ../evil path traversal
		const evilZip = zipSync({
			"../evil.txt": strToU8("pwned"),
			"model.model3.json": strToU8("{}"),
		});
		assert.throws(
			() => importModelZip(tmpDir, "evil.zip", Buffer.from(evilZip).toString("base64")),
			/traversal/i,
		);

		// Reject absolute Windows drive paths
		const driveZip = zipSync({
			"C:/evil.txt": strToU8("pwned"),
		});
		assert.throws(
			() => importModelZip(tmpDir, "drive.zip", Buffer.from(driveZip).toString("base64")),
			/unsafe|absolute/i,
		);

		// Reject path traversal in loadModelBundle
		assert.throws(() => loadModelBundle(tmpDir, "../etc"), /invalid modelId/i);
	});
});

describe("live2d-companion backend: metrics", () => {
	it("computes combo, session/overall accuracy, today count, calibration lastAnswer, plan progress, and graph counts", () => {
		const todayIso = new Date().toISOString();
		const oldIso = "2020-01-15T10:00:00.000Z";

		const sessionActive: ChatRecord = {
			id: "chat-active",
			title: "Active Session",
			createdAt: todayIso,
			updatedAt: todayIso,
			tree: {
				version: 1,
				nodes: [
					{ id: "n1", title: "Node 1" },
					{ id: "n2", title: "Node 2" },
					{ id: "n3", title: "Node 3" },
				],
				edges: [{ from: "n1", to: "n2" }],
			},
			extractions: [
				{
					startedAt: 1000,
					at: todayIso,
					durationMs: 500,
					stats: { nodes: 2, chains: 1 },
					stages: {
						extractor: { model: "m", steps: [] },
						auditor: { model: "m", steps: [] },
					},
				},
				{
					startedAt: 2000,
					at: todayIso,
					durationMs: 600,
					stats: { nodes: 4, chains: 3 },
					stages: {
						extractor: { model: "m", steps: [] },
						auditor: { model: "m", steps: [] },
					},
				},
			],
			messages: [
				{
					id: "a1",
					role: "assistant",
					api: "openai-completions",
					provider: "openai",
					model: "gpt",
					stopReason: "toolUse",
					timestamp: 1,
					usage: {
						input: 0,
						output: 0,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 0,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					content: [
						{ type: "toolCall", id: "tc1", name: "quiz", arguments: { nodeId: "n1", question: "q1" } },
						{ type: "toolCall", id: "tc2", name: "explain", arguments: { nodeId: "n2", question: "q2" } },
					],
				},
				{
					id: "tr1",
					role: "toolResult",
					toolCallId: "tc1",
					toolName: "quiz",
					content: [{ type: "text", text: "{}" }],
					isError: false,
					timestamp: 2,
					details: {
						kind: "quiz",
						dontKnow: false,
						correct: false,
						confidence: 90,
						answeredAt: todayIso,
					},
				},
				{
					id: "tr2",
					role: "toolResult",
					toolCallId: "tc2",
					toolName: "quiz",
					content: [{ type: "text", text: "{}" }],
					isError: false,
					timestamp: 3,
					details: {
						kind: "quiz",
						dontKnow: false,
						correct: true,
						confidence: 70,
						answeredAt: todayIso,
					},
				},
				{
					id: "tr3",
					role: "toolResult",
					toolCallId: "tc3",
					toolName: "quiz",
					content: [{ type: "text", text: "{}" }],
					isError: false,
					timestamp: 4,
					details: {
						kind: "quiz",
						dontKnow: false,
						correct: true,
						confidence: 50,
						answeredAt: todayIso,
					},
				},
			],
		};

		const sessionOld: ChatRecord = {
			id: "chat-old",
			title: "Old Session",
			createdAt: oldIso,
			updatedAt: oldIso,
			messages: [
				{
					id: "old-tr1",
					role: "toolResult",
					toolCallId: "otc1",
					toolName: "quiz",
					content: [{ type: "text", text: "{}" }],
					isError: false,
					timestamp: 1,
					details: {
						kind: "quiz",
						dontKnow: true,
						correct: false,
						answeredAt: oldIso,
					},
				},
			],
		};

		const list: ChatListItem[] = [
			{
				id: "chat-active",
				title: "Active Session",
				createdAt: todayIso,
				updatedAt: todayIso,
				kind: "teach",
				messageCount: 4,
				phase: "teach",
				pendingQuestion: false,
				pendingProblem: false,
				busy: false,
				compacting: false,
			},
			{
				id: "chat-corrupt",
				title: "Corrupt Session",
				createdAt: oldIso,
				updatedAt: oldIso,
				kind: "teach",
				messageCount: 1,
				phase: "probe",
				pendingQuestion: false,
				pendingProblem: false,
				busy: false,
				compacting: false,
			},
			{
				id: "chat-old",
				title: "Old Session",
				createdAt: oldIso,
				updatedAt: oldIso,
				kind: "teach",
				messageCount: 1,
				phase: "teach",
				pendingQuestion: false,
				pendingProblem: false,
				busy: false,
				compacting: false,
			},
		];

		const graphSnap: GraphSnapshot = {
			nodes: [
				{ id: "p1", name: "P1", statement: "S1", aliases: [], createdAt: todayIso, provenance: [] },
				{ id: "p2", name: "P2", statement: "S2", aliases: [], createdAt: todayIso, provenance: [] },
				{ id: "arg_1", name: "", statement: "", aliases: [], createdAt: todayIso, provenance: [] },
			],
			propositions: [
				{ id: "p1", name: "P1", statement: "S1", aliases: [], createdAt: todayIso, provenance: [] },
				{ id: "p2", name: "P2", statement: "S2", aliases: [], createdAt: todayIso, provenance: [] },
			],
			edges: [],
			logicalEdges: [],
			impLinks: [],
			chains: [{ id: "arg_1", premises: ["p1"], conclusion: "p2", provenance: [], createdAt: todayIso }],
			sessions: {},
			fileSources: {},
			nodeSessions: {},
			clusters: [],
		};

		const learning: PluginLearningData = {
			directory: "/mock",
			listSessions: () => list,
			getSession: (id: string) => {
				if (id === "chat-corrupt") throw new Error("corrupt json");
				if (id === "chat-active") return sessionActive;
				if (id === "chat-old") return sessionOld;
				return null;
			},
			graph: () => graphSnap,
			readGraphFile: () => {
				throw new Error("not used");
			},
		};

		const metrics = computeLearningMetrics(learning, "chat-active");
		assert.equal(metrics.sessionId, "chat-active");
		assert.equal(metrics.combo, 2);
		assert.equal(metrics.sessionCorrect, 2);
		assert.equal(metrics.sessionTotal, 3);
		assert.equal(metrics.sessionAccuracy, 67);
		// Overall: 2 correct out of 4 total (3 active + 1 old dontKnow)
		assert.equal(metrics.overallAccuracy, 50);
		assert.equal(metrics.todayQuestions, 3);
		assert.equal(metrics.planVisited, 2);
		assert.equal(metrics.planTotal, 3);
		assert.equal(metrics.graphNodes, 2);
		assert.equal(metrics.graphChains, 1);
		assert.equal(metrics.lastAnswer?.id, "tr3");
		assert.equal(metrics.lastAnswer?.correct, true);
		assert.equal(metrics.lastAnswer?.confidence, 50);
		assert.equal(metrics.lastExtraction?.startedAt, 2000);
		assert.equal(metrics.lastExtraction?.nodes, 4);
		assert.equal(metrics.lastExtraction?.chains, 3);
	});
});

describe("live2d-companion backend: activate & RPC", () => {
	let tmpDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-live2d-act-"));
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it("wires RPC handlers, dynamic instructions, and set_companion_mood tool", async () => {
		// Seed one model
		const modelDir = path.join(tmpDir, "models", "demo");
		fs.mkdirSync(modelDir, { recursive: true });
		fs.writeFileSync(path.join(modelDir, "demo.moc3"), makeMoc3(5));
		fs.writeFileSync(
			path.join(modelDir, "demo.model3.json"),
			JSON.stringify({
				Version: 3,
				FileReferences: { Moc: "demo.moc3", Textures: [] },
			}),
		);

		const handlers = new Map<string, (input: unknown) => unknown>();
		const emitted: Array<{ topic: string; data: unknown }> = [];
		let activeInstructions: PluginInstructions | null = null;
		let activeTools: PluginTools | null = null;

		const ac = new AbortController();
		const mockCtx = {
			manifest: { apiVersion: 1 as const, id: "live2d-companion", name: "Live2D", version: "1.0.0", minAppVersion: "0.0.0" },
			directory: tmpDir,
			dataDirectory: tmpDir,
			signal: ac.signal,
			cleanup: () => {},
			learning: {
				directory: tmpDir,
				listSessions: () => [],
				getSession: () => null,
				graph: () => ({
					nodes: [],
					propositions: [],
					edges: [],
					logicalEdges: [],
					impLinks: [],
					chains: [],
					sessions: {},
					fileSources: {},
					nodeSessions: {},
					clusters: [],
				}),
				readGraphFile: () => {
					throw new Error("unused");
				},
			},
			registerInstructions(contrib: PluginInstructions) {
				activeInstructions = contrib;
				return () => {
					if (activeInstructions === contrib) activeInstructions = null;
				};
			},
			registerTools(contrib: PluginTools) {
				activeTools = contrib;
				return () => {
					if (activeTools === contrib) activeTools = null;
				};
			},
			handle(name: string, fn: (input: unknown) => unknown) {
				handlers.set(name, fn);
				return () => {
					handlers.delete(name);
				};
			},
			events: {
				on: () => () => {},
				emit(topic: string, data?: unknown) {
					emitted.push({ topic, data });
				},
			},
		} as unknown as PluginBackendContext;

		const dispose = activate(mockCtx);

		try {
			// Auto-selected "demo"
			const state = handlers.get("getState")!(undefined) as { activeModelId: string | null; models: unknown[] };
			assert.equal(state.activeModelId, "demo");
			assert.equal(state.models.length, 1);

			// Mood tool should be registered by default and emit "mood"
			assert.ok(activeTools);
			const createdTools = (activeTools as PluginTools).create({ chatId: "c1", agent: "teacher" });
			assert.equal(createdTools.length, 1);
			const moodTool = createdTools[0]!;
			assert.equal(moodTool.name, "set_companion_mood");
			const toolRes = await moodTool.execute("call-1", { mood: "happy", bubble: "Nice job!" });
			assert.deepEqual(toolRes.details, { mood: "happy" });
			assert.equal(emitted[emitted.length - 1]?.topic, "mood");

			// Updating persona refreshes instructions (and includes the companion skill guide)
			handlers.get("updateModelProfile")!({
				modelId: "demo",
				patch: { personaEnabled: true, personaPrompt: "Speak with cheerful curiosity." },
			});
			assert.ok(activeInstructions);
			const instrText = (activeInstructions as PluginInstructions).text;
			assert.match(instrText, /Speak with cheerful curiosity/);
			assert.match(instrText, /style:\s*illustration/);
			assert.match(instrText, /style:\s*card/);
			assert.match(instrText, /set_companion_mood/);

			// Trigger manual mood
			const trig = handlers.get("triggerMood")!({ mood: "surprised", bubble: "Whoa!" });
			assert.deepEqual(trig, { ok: true });
			const lastMood = emitted[emitted.length - 1];
			assert.equal(lastMood?.topic, "mood");
			assert.deepEqual(lastMood?.data, { mood: "surprised", bubble: "Whoa!", source: "manual" });

			// Chunked ZIP import with loose VTS Exp3/Animation files (not listed in model3.json)
			const vtsZip = zipSync({
				"VtsModel/char.model3.json": strToU8(
					JSON.stringify({
						Version: 3,
						FileReferences: { Moc: "char.moc3", Textures: ["tex.png"] },
					}),
				),
				"VtsModel/char.moc3": makeMoc3(5),
				"VtsModel/tex.png": new Uint8Array(600 * 1024), // > 512 KB to exercise chunked file streaming
				"VtsModel/Exp3/爱心眼.exp3.json": strToU8("{}"),
				"VtsModel/Exp3/黑脸.exp3.json": strToU8("{}"),
				"VtsModel/Animation/IDLE.motion3.json": strToU8("{}"),
			});
			const begin = handlers.get("beginZipImport")!({ fileName: "vts-fish.zip", totalSize: vtsZip.length }) as { uploadId: string };
			assert.ok(begin.uploadId);
			const half = Math.floor(vtsZip.length / 2);
			handlers.get("appendZipChunk")!({ uploadId: begin.uploadId, base64: Buffer.from(vtsZip.subarray(0, half)).toString("base64") });
			handlers.get("appendZipChunk")!({ uploadId: begin.uploadId, base64: Buffer.from(vtsZip.subarray(half)).toString("base64") });
			const finished = handlers.get("finishZipImport")!({ uploadId: begin.uploadId }) as {
				importedModelId: string;
				models: Array<{ id: string; capabilities: ModelCapabilities; profile: { moodBindings: Record<string, { expression?: string; motion?: string }> } }>;
			};
			assert.equal(finished.importedModelId, "vts-fish");
			const imported = finished.models.find((m) => m.id === "vts-fish")!;
			assert.equal(imported.capabilities.expressionCount, 2);
			assert.equal(imported.capabilities.motionCount, 1);
			assert.equal(imported.profile.moodBindings.happy?.expression, "爱心眼");
			assert.equal(imported.profile.moodBindings.serious?.expression, "黑脸");
			assert.equal(imported.profile.moodBindings.idle?.motion, "IDLE");

			// Chunked manifest + file chunk read
			const manifest = handlers.get("loadModelManifest")!({ modelId: "vts-fish" }) as {
				files: Array<{ path: string; size: number; base64?: string }>;
			};
			const largeTex = manifest.files.find((f) => f.path === "tex.png");
			assert.ok(largeTex);
			assert.equal(largeTex.base64, undefined);
			assert.equal(largeTex.size, 600 * 1024);
			const chunk1 = handlers.get("loadModelFileChunk")!({ modelId: "vts-fish", path: "tex.png", offset: 0, length: 400 * 1024 }) as {
				length: number;
				eof: boolean;
			};
			assert.equal(chunk1.length, 400 * 1024);
			assert.equal(chunk1.eof, false);
			const chunk2 = handlers.get("loadModelFileChunk")!({ modelId: "vts-fish", path: "tex.png", offset: 400 * 1024, length: 400 * 1024 }) as {
				length: number;
				eof: boolean;
			};
			assert.equal(chunk2.length, 200 * 1024);
			assert.equal(chunk2.eof, true);
		} finally {
			dispose();
		}

		assert.equal(activeInstructions, null);
		assert.equal(activeTools, null);
		assert.equal(handlers.size, 0);
	});
});
