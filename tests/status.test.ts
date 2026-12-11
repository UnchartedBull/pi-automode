import test from "node:test";
import assert from "node:assert/strict";
import {
	parseToolPattern,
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

test("status: allowed is checked minus blocked; classifier split shows after its first call", () => {
	const state = baseState({ checkedActions: 10, blockedActions: 3, classifierAllowed: 1, classifierDenied: 1 });
	assert.equal(text(statusPieces(baseConfig(), state, [], 0)), "AM ✓7 ✗3 · cls ✓1 ✗1");
	assert.equal(text(statusPieces(baseConfig(), baseState({ checkedActions: 4 }), [], 0)), "AM ✓4 ✗0");
});

test("status: disabled by config or override hides counts", () => {
	assert.equal(text(statusPieces(baseConfig({ enabled: false }), baseState({ checkedActions: 5 }), [], 0)), "AM off");
	assert.equal(text(statusPieces(baseConfig(), baseState({ enabledOverride: false }), [], 0)), "AM off");
});

test("status: a pending check shows spinner, stage and elapsed time", () => {
	const check = { toolName: "bash", stage: "detailed" as const, started: 1_000 };
	assert.equal(text(statusPieces(baseConfig(), baseState(), [check], 3_150)), "AM ⠙ reviewing bash 2.1s");
	const other = { ...check, stage: "fast" as const };
	assert.equal(text(statusPieces(baseConfig(), baseState(), [other, check], 1_000)), "AM ⠋ checking 2 0.0s");
});

// --- observability logging -------------------------------------------------
