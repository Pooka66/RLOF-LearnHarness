import type { ChatListItem, ChatRecord, PluginLearningData } from "learnharness-plugin-api";
import type { LearningMetrics } from "../shared/contract.ts";

const RECENT_SESSIONS_LIMIT = 30;
const PLAN_TOOL_NAMES = new Set(["quiz", "explain"]);

interface ExtractedAnswer {
	id: string;
	kind?: string;
	correct?: boolean;
	confidence?: number;
	dontKnow: boolean;
	dismissed?: boolean;
	answeredAt: string;
}

function isSameLocalDay(isoString: string, now: Date): boolean {
	const d = new Date(isoString);
	if (Number.isNaN(d.getTime())) return false;
	return (
		d.getFullYear() === now.getFullYear() &&
		d.getMonth() === now.getMonth() &&
		d.getDate() === now.getDate()
	);
}

function extractAnswersFromSession(record: ChatRecord): ExtractedAnswer[] {
	const answers: ExtractedAnswer[] = [];
	if (!Array.isArray(record.messages)) return answers;

	for (const msg of record.messages) {
		if (!msg || typeof msg !== "object" || msg.role !== "toolResult") continue;
		const details = msg.details;
		if (!details || typeof details !== "object" || Array.isArray(details)) continue;
		const d = details as Record<string, unknown>;
		if (typeof d.answeredAt !== "string" || typeof d.dontKnow !== "boolean") continue;

		answers.push({
			id: typeof msg.id === "string" && msg.id ? msg.id : msg.toolCallId,
			kind: typeof d.kind === "string" ? d.kind : undefined,
			correct: typeof d.correct === "boolean" ? d.correct : undefined,
			confidence: typeof d.confidence === "number" && Number.isFinite(d.confidence) ? d.confidence : undefined,
			dontKnow: d.dontKnow,
			dismissed: typeof d.dismissed === "boolean" ? d.dismissed : undefined,
			answeredAt: d.answeredAt,
		});
	}

	return answers;
}

function isGradedQuestionAnswer(ans: ExtractedAnswer): boolean {
	if (ans.dismissed === true) return false;
	if (typeof ans.correct === "boolean") return true;
	if (ans.dontKnow && ans.kind !== "ask") return true;
	return false;
}

function computePlanProgress(record: ChatRecord | null): { visited: number; total: number } {
	if (!record?.tree || !Array.isArray(record.tree.nodes)) {
		return { visited: 0, total: 0 };
	}
	const validNodeIds = new Set<string>();
	for (const node of record.tree.nodes) {
		if (node && typeof node.id === "string" && node.id) {
			validNodeIds.add(node.id);
		}
	}
	const total = validNodeIds.size;
	if (total === 0 || !Array.isArray(record.messages)) {
		return { visited: 0, total };
	}

	const visited = new Set<string>();
	for (const msg of record.messages) {
		if (!msg || typeof msg !== "object" || msg.role !== "assistant") continue;
		if (msg.stopReason === "error" || msg.stopReason === "aborted") continue;
		if (!Array.isArray(msg.content)) continue;
		for (const block of msg.content) {
			if (!block || typeof block !== "object" || block.type !== "toolCall") continue;
			if (!PLAN_TOOL_NAMES.has(block.name)) continue;
			const args = block.arguments;
			if (!args || typeof args !== "object" || Array.isArray(args)) continue;
			const nodeId = (args as Record<string, unknown>).nodeId;
			if (typeof nodeId === "string" && validNodeIds.has(nodeId)) {
				visited.add(nodeId);
			}
		}
	}

	return { visited: visited.size, total };
}

function latestExtractionOf(record: ChatRecord | null): LearningMetrics["lastExtraction"] {
	if (!record || !Array.isArray(record.extractions)) return undefined;
	let best: LearningMetrics["lastExtraction"];
	for (const run of record.extractions) {
		if (!run || typeof run !== "object" || !run.stats || typeof run.startedAt !== "number") continue;
		if (!best || run.startedAt > best.startedAt) {
			best = {
				startedAt: run.startedAt,
				nodes: typeof run.stats.nodes === "number" && Number.isFinite(run.stats.nodes) ? run.stats.nodes : 0,
				chains: typeof run.stats.chains === "number" && Number.isFinite(run.stats.chains) ? run.stats.chains : 0,
			};
		}
	}
	return best;
}

function safeGetSession(learning: PluginLearningData, id: string): ChatRecord | null {
	try {
		return learning.getSession(id);
	} catch {
		return null;
	}
}

export function computeLearningMetrics(learning: PluginLearningData, sessionId?: string | null): LearningMetrics {
	const now = new Date();

	let sessions: ChatListItem[] = [];
	try {
		const listed = learning.listSessions();
		if (Array.isArray(listed)) {
			sessions = [...listed].sort((a, b) => {
				const ta = Date.parse(a.updatedAt ?? "");
				const tb = Date.parse(b.updatedAt ?? "");
				if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
				return String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""));
			});
		}
	} catch {
		sessions = [];
	}

	let graphNodes = 0;
	let graphChains = 0;
	try {
		const snap = learning.graph();
		if (snap && typeof snap === "object") {
			if (Array.isArray(snap.propositions) && snap.propositions.length > 0) {
				graphNodes = snap.propositions.length;
			} else if (Array.isArray(snap.nodes)) {
				graphNodes = snap.nodes.length;
			}
			if (Array.isArray(snap.chains)) {
				graphChains = snap.chains.length;
			}
		}
	} catch {
		// Leave graph counts at 0 when unreadable
	}

	const resolvedSessionId =
		typeof sessionId === "string" && sessionId.trim()
			? sessionId.trim()
			: sessions[0]?.id ?? null;

	const recentIds: string[] = [];
	const seenIds = new Set<string>();
	for (const item of sessions.slice(0, RECENT_SESSIONS_LIMIT)) {
		if (item && typeof item.id === "string" && item.id && !seenIds.has(item.id)) {
			seenIds.add(item.id);
			recentIds.push(item.id);
		}
	}
	if (resolvedSessionId && !seenIds.has(resolvedSessionId)) {
		seenIds.add(resolvedSessionId);
		recentIds.unshift(resolvedSessionId);
	}

	let activeRecord: ChatRecord | null = null;
	let overallCorrect = 0;
	let overallTotal = 0;
	let todayQuestions = 0;
	let latestGlobalExtraction: LearningMetrics["lastExtraction"];

	for (const id of recentIds) {
		const rec = safeGetSession(learning, id);
		if (!rec) continue;
		if (id === resolvedSessionId) {
			activeRecord = rec;
		}
		const answers = extractAnswersFromSession(rec);
		for (const ans of answers) {
			if (isGradedQuestionAnswer(ans)) {
				overallTotal += 1;
				if (ans.correct === true && !ans.dontKnow) {
					overallCorrect += 1;
				}
				if (isSameLocalDay(ans.answeredAt, now)) {
					todayQuestions += 1;
				}
			}
		}
		const ex = latestExtractionOf(rec);
		if (ex && (!latestGlobalExtraction || ex.startedAt > latestGlobalExtraction.startedAt)) {
			latestGlobalExtraction = ex;
		}
	}

	let combo = 0;
	let sessionCorrect = 0;
	let sessionTotal = 0;
	let lastAnswer: LearningMetrics["lastAnswer"];

	if (activeRecord) {
		const activeAnswers = extractAnswersFromSession(activeRecord);
		for (const ans of activeAnswers) {
			lastAnswer = {
				id: ans.id,
				...(typeof ans.correct === "boolean" ? { correct: ans.correct } : {}),
				...(typeof ans.confidence === "number" ? { confidence: ans.confidence } : {}),
				dontKnow: ans.dontKnow,
				...(typeof ans.dismissed === "boolean" ? { dismissed: ans.dismissed } : {}),
				answeredAt: ans.answeredAt,
			};

			if (!isGradedQuestionAnswer(ans)) continue;

			sessionTotal += 1;
			if (ans.dontKnow || ans.correct === false) {
				combo = 0;
			} else if (ans.correct === true) {
				sessionCorrect += 1;
				combo += 1;
			}
		}
	}

	const plan = computePlanProgress(activeRecord);
	const activeExtraction = latestExtractionOf(activeRecord);

	return {
		sessionId: resolvedSessionId,
		combo,
		sessionCorrect,
		sessionTotal,
		sessionAccuracy: sessionTotal > 0 ? Math.round((sessionCorrect / sessionTotal) * 100) : null,
		overallAccuracy: overallTotal > 0 ? Math.round((overallCorrect / overallTotal) * 100) : null,
		todayQuestions,
		planVisited: plan.visited,
		planTotal: plan.total,
		graphNodes,
		graphChains,
		...(lastAnswer ? { lastAnswer } : {}),
		...(activeExtraction ?? latestGlobalExtraction
			? { lastExtraction: activeExtraction ?? latestGlobalExtraction }
			: {}),
	};
}
