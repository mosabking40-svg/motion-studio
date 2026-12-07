import { DOCUMENTARY_ARCHETYPE_MAP } from "./documentaryArchetypes";
import { PSYCH_ARCHETYPE_MAP } from "./psychArchetypes";
import { DOCUMENTARY_TEMPLATES_100 } from "./registryPart1";
import { PSYCH_TEMPLATES_100 } from "./registryPart2";
import type {
  AllArchetypeId,
  TemplateDefinition,
  TemplateGroup,
  VisualArchetypeComponent,
} from "./types";

/**
 * Unified 200-Template Visual Retention Registry (T001-T200).
 */
export const TEMPLATE_REGISTRY: readonly TemplateDefinition[] = [
  ...DOCUMENTARY_TEMPLATES_100,
  ...PSYCH_TEMPLATES_100,
];

const templateMap: Record<string, TemplateDefinition> = {};
for (const tpl of TEMPLATE_REGISTRY) {
  templateMap[tpl.id] = tpl;
}

export const TEMPLATE_BY_ID: Readonly<Record<string, TemplateDefinition>> =
  templateMap;

/**
 * Unified 50 Base Archetype Components (25 documentary + 25 psychological).
 */
export const ALL_ARCHETYPE_MAP: Readonly<
  Record<AllArchetypeId, VisualArchetypeComponent>
> = {
  ...DOCUMENTARY_ARCHETYPE_MAP,
  ...PSYCH_ARCHETYPE_MAP,
};

export const getTemplateById = (
  id: string,
): TemplateDefinition | undefined => {
  const normalized = String(id || "").trim().toUpperCase();
  return TEMPLATE_BY_ID[normalized];
};

export const getTemplatesByFamily = (family: string): TemplateDefinition[] => {
  const target = String(family || "").trim().toLowerCase();
  if (!target) {
    return [];
  }
  return TEMPLATE_REGISTRY.filter(
    (tpl) => tpl.family.toLowerCase() === target,
  );
};

export const getTemplatesByGroup = (
  group: TemplateGroup,
): TemplateDefinition[] => {
  return TEMPLATE_REGISTRY.filter((tpl) => tpl.group === group);
};

export const isValidTemplateId = (id: string): boolean => {
  const normalized = String(id || "").trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(TEMPLATE_BY_ID, normalized);
};
