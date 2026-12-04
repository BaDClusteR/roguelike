import type { Translator } from "../../i18n";
import type { Game } from "../../sim/game";
import type { SiteKind } from "../../sim/world/overworld";
import type { Screen, ScreenStack } from "./screen-stack";
import { centered, titledFrame } from "../widgets/box";
import { print, shortcut } from "../widgets/text";

export const siteGlyph: Readonly<Record<SiteKind, string>> = {
  settlement: "⌂",
  ruins: "□",
  wastes: "⊙",
  cave: "∩",
  laboratory: "¤",
};

export function createSitesScreen(stack: ScreenStack, game: Game, text: Translator): Screen {
  let offset = 0;
  let rows = 1;
  return {
    onAction(action) {
      if (action.type === "cancel" || action.type === "openSites") {
        stack.pop();
      } else if (action.type === "move" && action.direction === "north") {
        offset -= 1;
      } else if (action.type === "move" && action.direction === "south") {
        offset += 1;
      } else if (action.type === "pointer" && action.kind === "wheel") {
        offset += action.delta;
      } else if (action.type === "scrollText") {
        offset += rows * action.delta;
      }
    },
    render(term) {
      const { world } = game.state.core;
      const sites = Object.values(world?.sites ?? {}).filter(({ known }) => known);
      const area = centered(term, Math.min(72, term.cols), Math.min(term.rows, sites.length + 6));
      titledFrame(term, area, text.t("ui.region.sites"));
      rows = Math.max(1, area.height - 4);
      offset = Math.max(0, Math.min(offset, sites.length - rows));
      if (!sites.length) {
        print(term, area.x + 2, area.y + 2, text.t("ui.region.noSites"), "dim");
      }
      for (const [row, site] of sites.slice(offset, offset + rows).entries()) {
        const label = text.t("ui.region.siteRow", {
          mark: siteGlyph[site.kind],
          name: world?.locations[site.location]?.nameKey ?? `${site.location}.name`,
          kind: `ui.region.site.${site.kind}`,
          ...site.position,
        });
        print(term, area.x + 2, area.y + 2 + row, label, "text", undefined, area.width - 4);
      }
      shortcut(term, area.x + 2, area.y + area.height - 2, "Esc", text.t("ui.aim.cancel"));
    },
  };
}
