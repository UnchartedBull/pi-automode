import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DENIAL_HISTORY_LIMIT } from "./constants.ts";
import type { AutoModeState, DenialRecord, EffectiveConfig } from "./types.ts";
import { safeJson, truncateMiddle } from "./utils.ts";

export function pushDenial(state: AutoModeState, denial: DenialRecord): void {
  state.recentDenials = [
    ...state.recentDenials.slice(-(DENIAL_HISTORY_LIMIT - 1)),
    denial,
  ];
}

export type StatusColor =
  | "accent"
  | "muted"
  | "dim"
  | "success"
  | "error"
  | "warning";

/** One styled run of status text, shared by the ANSI status segment and OMP's span-based card rows. */
export type StatusPiece = { text: string; color?: StatusColor };

/** A tool call waiting on the classifier. */
export type PendingCheck = {
  toolName: string;
  stage: "fast" | "detailed";
  model?: string;
  started: number;
};

const SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const SEP: StatusPiece = { text: "  ·  ", color: "dim" };

/** Collapse whitespace so multi-line reasons fit one row. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function count(symbol: string, n: number, color: StatusColor): StatusPiece {
  return { text: `${symbol}${n}`, color: n > 0 ? color : "dim" };
}

function spinner(nowMs: number): string {
  return SPINNER[Math.floor(nowMs / 100) % SPINNER.length]!;
}

function stageLabel(check: PendingCheck): string {
  return check.stage === "detailed" ? "reviewing" : "checking";
}

function seconds(check: PendingCheck, nowMs: number): string {
  return `${(Math.max(0, nowMs - check.started) / 1000).toFixed(1)}s`;
}

/** Live row on a tool card while its check runs. */
export function pendingPieces(
  check: PendingCheck,
  classifierModel: string | undefined,
  nowMs: number,
): StatusPiece[] {
  const model = check.model ?? classifierModel;
  return [
    { text: `${spinner(nowMs)} auto mode `, color: "accent" },
    // The detailed stage only runs when the fast gate flagged the call as risky.
    {
      text: `${stageLabel(check)} ${check.toolName}`,
      color: check.stage === "detailed" ? "warning" : "accent",
    },
    { text: ` ${seconds(check, nowMs)}`, color: "dim" },
    ...(model
      ? [SEP, { text: model.slice(model.lastIndexOf("/") + 1), color: "muted" as const }]
      : []),
  ];
}

/* Single-width text glyphs, matching the host's monochrome status icons: ⛨ marks auto mode,
   ⚖ the classifier's share of the decisions. */
const AM_ICON = "⛨";
const CLASSIFIER_ICON = "⚖";

/**
 * Compact status-bar segment. Details (model, reasons, commands) live on the
 * tool cards and in `/automode status`, so this stays short enough to share a line.
 */
export function statusPieces(
  config: EffectiveConfig,
  state: AutoModeState,
  pending: readonly PendingCheck[],
  nowMs: number,
): StatusPiece[] {
  if (!(state.enabledOverride ?? config.enabled)) {
    return [{ text: `${AM_ICON} off`, color: "dim" }];
  }

  const first = pending[0];
  if (first) {
    return [
      { text: `${AM_ICON} ${spinner(nowMs)} `, color: "accent" },
      {
        text: pending.length === 1
          ? `${stageLabel(first)} ${first.toolName}`
          : `checking ${pending.length}`,
        color: first.stage === "detailed" ? "warning" : "accent",
      },
      { text: ` ${seconds(first, nowMs)}`, color: "dim" },
    ];
  }

  const pieces: StatusPiece[] = [
    { text: `${AM_ICON} `, color: "accent" },
    count("✓", state.checkedActions - state.blockedActions, "success"),
    { text: " " },
    count("✗", state.blockedActions, "error"),
  ];
  if (state.classifierAllowed > 0 || state.classifierDenied > 0) {
    pieces.push(
      { text: `  ${CLASSIFIER_ICON} `, color: "muted" },
      count("✓", state.classifierAllowed, "success"),
      { text: " " },
      count("✗", state.classifierDenied, "error"),
    );
  }
  return pieces;
}

/** Raw provider errors stay in user-visible status and local logs, not inspection. */
export function classifierStatusLines(
  config: EffectiveConfig,
  state: AutoModeState,
  includeFailureReasons = false,
): string[] {
  const failures = state.lastClassifier?.failures ?? [];
  return [
    `classifier: ${config.classifierModel ?? "current session model"}`,
    `classifier fallbacks: ${config.classifierFallbackModels.join(" → ") || "none"}`,
    `last classifier model: ${state.lastClassifier?.model ?? "none"}`,
    `last classifier failures: ${failures.length === 0 ? "none" : failures.map(
      (failure) => `${failure.model} (${includeFailureReasons ? failure.reason : failure.kind})`,
    ).join(" → ")}`,
  ];
}

export function statusText(
  config: EffectiveConfig,
  state: AutoModeState,
): string {
  return [
    `enabled: ${(state.enabledOverride ?? config.enabled) ? "yes" : "no"}`,
    ...classifierStatusLines(config, state, true),
    `classifier reasoning: ${config.classifierReasoningLevel ?? "server default"}`,
    `checked actions: ${state.checkedActions}`,
    `blocked actions: ${state.blockedActions}`,
    `classifier allowed: ${state.classifierAllowed}`,
    `classifier denied: ${state.classifierDenied}`,
    `permissions.deny rules: ${config.permissionDeny.length}`,
    `permissions.ask rules: ${config.permissionAsk.length}`,
    `permissions.allow rules: ${config.permissionAllow.length}`,
    `environment entries: ${config.environment.length}`,
    `allow entries: ${config.allow.length}`,
    `soft_deny entries: ${config.softDeny.length}`,
    `hard_deny entries: ${config.hardDeny.length}`,
    `last decision: ${state.lastDecision ?? "none"}`,
    `last reason: ${state.lastReason ?? "none"}`,
  ].join("\n");
}

export function formatDenials(state: AutoModeState): string {
  if (state.recentDenials.length === 0) return "No recent auto-mode denials.";
  return state.recentDenials
    .slice()
    .reverse()
    .map(
      (denial) =>
        `${
          new Date(denial.timestamp).toLocaleTimeString()
        } ${denial.kind} ${denial.toolName}: ${denial.reason}\n  ${
          truncateMiddle(denial.action, 300)
        }`,
    )
    .join("\n\n");
}

export function actionSummary(
  toolName: string,
  input: Record<string, unknown>,
): string {
  return `${toolName} ${safeJson(input, 6000)}`;
}

export function restoreState(ctx: ExtensionContext): AutoModeState {
  // The active branch, so tree navigation and forks restore the state of the path in view.
  const entries = ctx.sessionManager.getBranch();
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i] as {
      type?: string;
      customType?: string;
      data?: Partial<AutoModeState>;
    };
    if (
      entry.type !== "custom" ||
      entry.customType !== "pi-automode-state" ||
      !entry.data
    ) {
      continue;
    }
    return {
      enabledOverride: entry.data.enabledOverride,
      lastDecision: entry.data.lastDecision,
      lastReason: entry.data.lastReason,
      lastClassifier: entry.data.lastClassifier,
      checkedActions: entry.data.checkedActions ?? 0,
      blockedActions: entry.data.blockedActions ?? 0,
      classifierAllowed: entry.data.classifierAllowed ?? 0,
      classifierDenied: entry.data.classifierDenied ?? 0,
      recentDenials: Array.isArray(entry.data.recentDenials)
        ? entry.data.recentDenials.slice(-DENIAL_HISTORY_LIMIT)
        : [],
    };
  }
  return { checkedActions: 0, blockedActions: 0, classifierAllowed: 0, classifierDenied: 0, recentDenials: [] };
}
