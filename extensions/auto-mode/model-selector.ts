import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { formatModelSpec } from "./model.ts";

const CURRENT_MARKER = " \u2713";

/**
 * Interactive model selector shown when `/automode model` is run without arguments.
 * Uses the host's own select dialog because OMP 19 rejects `pi-tui` component imports;
 * OMP's dialog adds type-to-search once the list outgrows the screen.
 */
export async function promptForClassifierModel(
  ctx: ExtensionContext,
  current?: string,
): Promise<string | undefined> {
  if (!ctx.hasUI) {
    return undefined;
  }
  const specs = ctx.modelRegistry.getAvailable().map(formatModelSpec).sort();
  if (specs.length === 0) {
    return undefined;
  }

  const options = specs.map((spec) => spec === current ? spec + CURRENT_MARKER : spec);
  const selected = await ctx.ui.select(
    "Select classifier model (configured providers only; use /login to add more)",
    options,
  );
  return selected?.endsWith(CURRENT_MARKER)
    ? selected.slice(0, -CURRENT_MARKER.length)
    : selected;
}
