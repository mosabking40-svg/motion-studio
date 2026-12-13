/**
 * Unified "أثر" Design DNA Single Source of Truth for Track-A (9:16) & Track-B (16:9).
 * Directly backed by repo-root `style_dna.json`.
 */

import styleDnaJson from "../../style_dna.json" with { type: "json" };
import type {
  BlueprintId,
  ProductionBlueprint,
  SafeZoneMargins,
  StyleDna,
  ZIndexStack,
} from "../types/studio";
import {
  PRODUCTION_BLUEPRINTS,
  TRACK_A_SAFE_ZONE,
  TRACK_B_SAFE_ZONE,
  Z_INDEX_STACK,
} from "../types/studio";

export const STYLE_DNA: StyleDna = styleDnaJson as StyleDna;

export const ATHAR_PALETTE = {
  charcoal: STYLE_DNA.palette.charcoal,
  charcoalElevated: STYLE_DNA.palette.charcoalElevated,
  charcoalNested: STYLE_DNA.palette.charcoalNested,
  archivalPaper: STYLE_DNA.palette.archivalPaper,
  archivalPaperEdge: STYLE_DNA.palette.archivalPaperEdge,
  archivalInk: STYLE_DNA.palette.archivalInk,
  editorialInk: STYLE_DNA.palette.editorialInk,
  mutedInk: STYLE_DNA.palette.mutedInk,
  gold: STYLE_DNA.palette.gold,
  goldSoft: STYLE_DNA.palette.goldSoft,
  goldHairline: STYLE_DNA.palette.goldHairline,
  redInk: STYLE_DNA.palette.redInk,
  redInkSoft: STYLE_DNA.palette.redInkSoft,
  maskingTape: STYLE_DNA.palette.maskingTape,
  subtleBorder: STYLE_DNA.palette.subtleBorder,
  deskGrid: STYLE_DNA.palette.deskGrid,
} as const;

export const ATHAR_TYPOGRAPHY = STYLE_DNA.typography;
export const ATHAR_CONTRAST_RATIOS = STYLE_DNA.contrastRatios;
export const ATHAR_LOCKS = STYLE_DNA.locks;
export const ATHAR_Z_INDEX: ZIndexStack = Z_INDEX_STACK;
export const ATHAR_SAFE_ZONES: {
  trackA9x16: SafeZoneMargins;
  youtube16x9: SafeZoneMargins;
} = {
  trackA9x16: TRACK_A_SAFE_ZONE,
  youtube16x9: TRACK_B_SAFE_ZONE,
};

export function resolveBlueprintSpec(blueprintId: BlueprintId = "athar_tiktok_ar"): ProductionBlueprint {
  return PRODUCTION_BLUEPRINTS[blueprintId];
}
