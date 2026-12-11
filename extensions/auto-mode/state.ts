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

/** One styled run of the status line, shared by the ANSI widget and OMP's span-based presenter rows. */
export type StatusPiece = { text: string; color?: StatusColor };

/** A tool call waiting on the classifier. */
export type PendingCheck = {
  toolName: string;
  /** One-line action text, e.g. the bash command. */
  detail: string;
  stage: "fast" | "detailed";
  model?: string;
  started: number;
};

const SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const SEP: StatusPiece = { text: "  ·  ", color: "dim" };

/** Collapse whitespace so multi-line commands and reasons fit one status row. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The most identifying input of a call: bash command, file path, or compact JSON. */
export function actionDetail(
  toolName: string,
  input: Record<string, unknown>,
): string {
  const value = input.command ?? input.path ?? input.file_path;
  return oneLine(typeof value === "string" ? value : safeJson(input, 300))
    || toolName;
}

function count(symbol: string, n: number, color: StatusColor): StatusPiece {
  return { text: `${symbol} ${n}`, color: n > 0 ? color : "dim" };
}

/** Live row for an in-flight check; the widget also appends the command, which a tool card already shows. */
export function pendingPieces(
  check: PendingCheck,
  classifierModel: string | undefined,
  nowMs: number,
  label = `${check.stage === "detailed" ? "reviewing" : "checking"} ${check.toolName}`,
): StatusPiece[] {
  const model = check.model ?? classifierModel;
  return [
    {
      text: `${SPINNER[Math.floor(nowMs / 100) % SPINNER.length]} auto mode `,
      color: "accent",
    },
    // The detailed stage only runs when the fast gate flagged the call as risky.
    { text: label, color: check.stage === "detailed" ? "warning" : "accent" },
    {
      text: ` ${(Math.max(0, nowMs - check.started) / 1000).toFixed(1)}s`,
      color: "dim",
    },
    ...(model
      ? [SEP, { text: model.slice(model.lastIndexOf("/") + 1), color: "muted" as const }]
      : []),
  ];
}

/**
 * Status line pieces, most important first so `fitPieces` only ever cuts
 * the free-text tail (command or denial reason).
 */
export function statusPieces(
  config: EffectiveConfig,
  state: AutoModeState,
  pending: readonly PendingCheck[],
  classifierModel: string | undefined,
  nowMs: number,
): StatusPiece[] {
  if (!(state.enabledOverride ?? config.enabled)) {
    return [
      { text: "○ auto mode off", color: "dim" },
      SEP,
      { text: "/automode on to enable", color: "dim" },
    ];
  }

  const first = pending[0];
  if (first) {
    return pending.length === 1
      ? [
        ...pendingPieces(first, classifierModel, nowMs),
        SEP,
        { text: first.detail, color: "muted" },
      ]
      : pendingPieces(first, classifierModel, nowMs, `checking ${pending.length} calls`);
  }

  const pieces: StatusPiece[] = [{ text: "● auto mode", color: "accent" }, SEP];
  if (state.checkedActions === 0) {
    pieces.push({ text: "no checks yet", color: "dim" });
  } else {
    pieces.push(
      count("✓", state.checkedActions - state.blockedActions, "success"),
      { text: "  " },
      count("✗", state.blockedActions, "error"),
    );
  }
  if (state.classifierAllowed > 0 || state.classifierDenied > 0) {
    pieces.push(
      SEP,
      { text: "classifier ", color: "muted" },
      count("✓", state.classifierAllowed, "success"),
      { text: "  " },
      count("✗", state.classifierDenied, "error"),
    );
  }
  const model = classifierModel?.slice(classifierModel.lastIndexOf("/") + 1);
  if (model) pieces.push(SEP, { text: model, color: "muted" });
  const denial = state.recentDenials.at(-1);
  if (state.lastDecision === "block" && denial) {
    pieces.push(
      SEP,
      { text: `last ✗ ${denial.toolName}: `, color: "error" },
      { text: oneLine(denial.reason), color: "muted" },
    );
  }
  return pieces;
}

/** Cut pieces to `width` columns, ending with an ellipsis. Status glyphs are all single-width. */
export function fitPieces(pieces: StatusPiece[], width: number): StatusPiece[] {
  const out: StatusPiece[] = [];
  let left = Math.max(0, width);
  for (const piece of pieces) {
    const chars = [...piece.text];
    if (chars.length <= left) {
      out.push(piece);
      left -= chars.length;
      continue;
    }
    if (left > 0) {
      out.push({ ...piece, text: `${chars.slice(0, left - 1).join("")}…` });
    }
    break;
  }
  return out;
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
  const entries = ctx.sessionManager.getEntries();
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
