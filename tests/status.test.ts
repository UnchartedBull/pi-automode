import test from "node:test";
import assert from "node:assert/strict";
import {
	parseToolPattern,
	fitPieces,
	statusPieces,
	statusText,
} from "../extensions/auto-mode.ts";
import {
	baseConfig,
	baseState,
} from "./test-helpers.ts";

test("statusText reports the permissions.allow rule count", () => {
	const pattern = parseToolPattern("noop");
	assert.ok(pattern);
	const text = statusText(baseConfig({ permissionAllow: [pattern] }), baseState());
	assert.match(text, /permissions\.allow rules: 1/);
});

test("statusText reports server-default classifier reasoning", () => {
	const text = statusText(baseConfig(), baseState());
	assert.match(text, /^classifier reasoning: server default$/m);
});

test("statusText reports the configured classifier reasoning level", () => {
	const text = statusText(
		baseConfig({ classifierReasoningLevel: "high" }),
		baseState(),
	);
	assert.match(text, /^classifier reasoning: high$/m);
});

const text = (pieces: Array<{ text: string }>) => pieces.map((p) => p.text).join("");
const MODEL = "openai/gpt-6-luna";

test("status: allowed is checked minus blocked; classifier split shows after its first call", () => {
	const state = baseState({ checkedActions: 10, blockedActions: 3, classifierAllowed: 1, classifierDenied: 1 });
	assert.equal(
		text(statusPieces(baseConfig(), state, [], MODEL, 0)),
		"● auto mode  ·  ✓ 7  ✗ 3  ·  classifier ✓ 1  ✗ 1  ·  gpt-6-luna",
	);
	assert.equal(
		text(statusPieces(baseConfig(), baseState({ checkedActions: 4 }), [], MODEL, 0)),
		"● auto mode  ·  ✓ 4  ✗ 0  ·  gpt-6-luna",
	);
});

test("status: zero checks reads as no checks yet", () => {
	assert.equal(
		text(statusPieces(baseConfig(), baseState(), [], undefined, 0)),
		"● auto mode  ·  no checks yet",
	);
});

test("status: disabled by config or override hides counts", () => {
	const off = "○ auto mode off  ·  /automode on to enable";
	assert.equal(text(statusPieces(baseConfig({ enabled: false }), baseState({ checkedActions: 5 }), [], MODEL, 0)), off);
	assert.equal(text(statusPieces(baseConfig(), baseState({ enabledOverride: false }), [], MODEL, 0)), off);
});

test("status: last block shows its tool and one-line reason until the next allow", () => {
	const denial = { timestamp: 0, toolName: "bash", reason: "force push\n  to main", action: "", kind: "classifier" as const };
	const blocked = baseState({ checkedActions: 1, blockedActions: 1, lastDecision: "block", recentDenials: [denial] });
	assert.match(text(statusPieces(baseConfig(), blocked, [], MODEL, 0)), /·  last ✗ bash: force push to main$/);
	const allowedSince = { ...blocked, lastDecision: "allow" as const };
	assert.doesNotMatch(text(statusPieces(baseConfig(), allowedSince, [], MODEL, 0)), /last/);
});

test("status: a pending check shows stage, elapsed time, model, and the command", () => {
	const check = { toolName: "bash", detail: "git push", stage: "detailed" as const, started: 1_000 };
	assert.equal(
		text(statusPieces(baseConfig(), baseState(), [check], MODEL, 3_150)),
		"⠙ auto mode reviewing bash 2.1s  ·  gpt-6-luna  ·  git push",
	);
	const other = { ...check, stage: "fast" as const, model: "anthropic/claude-sonnet-5-5" };
	assert.equal(
		text(statusPieces(baseConfig(), baseState(), [other, check], MODEL, 1_000)),
		"⠋ auto mode checking 2 calls 0.0s  ·  claude-sonnet-5-5",
	);
});

test("fitPieces cuts at the width with an ellipsis and keeps colors", () => {
	const pieces = [{ text: "abc", color: "accent" as const }, { text: "defgh", color: "muted" as const }];
	assert.deepEqual(fitPieces(pieces, 8), pieces);
	assert.deepEqual(fitPieces(pieces, 6), [pieces[0], { text: "de…", color: "muted" }]);
	assert.deepEqual(fitPieces(pieces, 3), [pieces[0]]);
});

// --- observability logging -------------------------------------------------
