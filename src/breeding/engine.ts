import {
  ENGINE_VERSION,
  GenomeSchema,
  GroupOrder,
  type BreedingControls,
  type ContentBrief,
  type Genome,
  type Parent,
  type Provenance,
  type TraitGroup,
  contrastRatio,
} from '../domain/schema.js';

export type AcceptedParent = Pick<Parent, 'id' | 'genome'>;
export interface BredChild {
  id: string;
  genome: Genome;
  parentIds: [string, string];
  generationId: string;
  generationNumber: number;
  seed: string;
  provenanceByTrait: Provenance;
  repairs: string[];
}
export interface GenerationResult {
  children: BredChild[];
  warnings: string[];
  seed: string;
  engineVersion: string;
  generationId: string;
}
export interface BreedInput {
  parents: [AcceptedParent, AcceptedParent];
  content: ContentBrief;
  controls: BreedingControls;
  seed: string;
  generationNumber?: number;
  generation?: number;
}

const hashString = (text: string): number => {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
};

function createPrng(seed: string) {
  let state = hashString(`${ENGINE_VERSION}:${seed}`) || 1;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const groupEqual = (a: Genome[ TraitGroup ], b: Genome[ TraitGroup ]) => stable(a) === stable(b);
const round = (n: number) => Math.round(n * 100) / 100;

function crossoverGroup(group: TraitGroup, a: Genome, b: Genome, selection: 'A' | 'B' | 'mix', random: () => number) {
  if (selection === 'A') return { value: structuredClone(a[group]), source: 'parent A' as const };
  if (selection === 'B') return { value: structuredClone(b[group]), source: 'parent B' as const };
  if (group === 'palette') {
    const chooseA = random() < 0.5;
    return { value: structuredClone(chooseA ? a.palette : b.palette), source: chooseA ? 'parent A' as const : 'parent B' as const };
  }
  const chooseA = () => random() < 0.5;
  if (group === 'layout') return {
    value: {
      contentWidth: Math.round((a.layout.contentWidth + b.layout.contentWidth) / 2 / 8) * 8,
      headerVariant: chooseA() ? a.layout.headerVariant : b.layout.headerVariant,
      heroVariant: chooseA() ? a.layout.heroVariant : b.layout.heroVariant,
      featuresVariant: chooseA() ? a.layout.featuresVariant : b.layout.featuresVariant,
      ctaVariant: chooseA() ? a.layout.ctaVariant : b.layout.ctaVariant,
      footerVariant: chooseA() ? a.layout.footerVariant : b.layout.footerVariant,
    }, source: groupEqual(a.layout, b.layout) ? 'parent A' as const : 'mixed' as const,
  };
  if (group === 'typography') return {
    value: {
      fontId: chooseA() ? a.typography.fontId : b.typography.fontId,
      baseSize: Math.round((a.typography.baseSize + b.typography.baseSize) / 2),
      headingRatio: round((a.typography.headingRatio + b.typography.headingRatio) / 2),
      lineHeight: round((a.typography.lineHeight + b.typography.lineHeight) / 2),
      weight: chooseA() ? a.typography.weight : b.typography.weight,
    }, source: groupEqual(a.typography, b.typography) ? 'parent A' as const : 'mixed' as const,
  };
  if (group === 'spacing') return {
    value: {
      density: chooseA() ? a.spacing.density : b.spacing.density,
      sectionGap: Math.round((a.spacing.sectionGap + b.spacing.sectionGap) / 2 / 8) * 8,
      sectionPadding: Math.round((a.spacing.sectionPadding + b.spacing.sectionPadding) / 2 / 8) * 8,
      componentPadding: Math.round((a.spacing.componentPadding + b.spacing.componentPadding) / 2 / 2) * 2,
    }, source: groupEqual(a.spacing, b.spacing) ? 'parent A' as const : 'mixed' as const,
  };
  return {
    value: {
      cardVariant: chooseA() ? a.components.cardVariant : b.components.cardVariant,
      buttonVariant: chooseA() ? a.components.buttonVariant : b.components.buttonVariant,
      borderWidth: chooseA() ? a.components.borderWidth : b.components.borderWidth,
      radius: Math.round((a.components.radius + b.components.radius) / 2),
      shadow: chooseA() ? a.components.shadow : b.components.shadow,
    }, source: groupEqual(a.components, b.components) ? 'parent A' as const : 'mixed' as const,
  };
}

function mutateGroup(group: TraitGroup, value: Genome[TraitGroup], candidate: number, strength: 'low' | 'medium' | 'high', a: Genome, b: Genome) {
  const range = strength === 'low' ? 1 : strength === 'medium' ? 2 : 3;
  if (group === 'layout') {
    const fields = ['heroVariant', 'featuresVariant', 'ctaVariant', 'headerVariant', 'footerVariant'] as const;
    const field = fields[candidate % fields.length];
    const updated = { ...value } as Genome['layout'];
    const alternatives = [a.layout[field], b.layout[field]].filter((item, index, all) => all.indexOf(item) === index);
    if (alternatives.length > 1) (updated as unknown as Record<string, unknown>)[field] = alternatives[(candidate + 1) % alternatives.length];
    else updated.contentWidth = Math.min(1440, Math.max(720, updated.contentWidth + (candidate % 2 === 0 ? 40 : -40)));
    return { value: updated, note: `layout variation ${candidate % fields.length + 1}` };
  }
  if (group === 'typography') {
    const updated = { ...value } as Genome['typography'];
    if (candidate % 3 === 0 && range === 3) {
      const fonts: Genome['typography']['fontId'][] = ['system-sans', 'system-serif', 'system-mono'];
      updated.fontId = fonts[(fonts.indexOf(updated.fontId) + 1) % fonts.length];
    } else updated.baseSize = Math.min(20, Math.max(14, updated.baseSize + (candidate % 2 === 0 ? 1 : -1)));
    return { value: updated, note: 'type scale variation' };
  }
  if (group === 'palette') {
    const candidatePalettes = [a.palette, b.palette].filter((item, index, all) => all.findIndex((other) => groupEqual(item, other)) === index);
    if (candidatePalettes.length > 1) return { value: structuredClone(candidatePalettes[(candidate + 1) % candidatePalettes.length]), note: 'coordinated palette variation' };
    return { value: structuredClone(value), note: '' };
  }
  if (group === 'spacing') {
    const updated = { ...value } as Genome['spacing'];
    if (candidate % 3 === 0) updated.density = updated.density === 'airy' ? 'balanced' : updated.density === 'balanced' ? 'compact' : 'balanced';
    else updated.sectionGap = Math.min(128, Math.max(48, updated.sectionGap + (candidate % 2 === 0 ? 8 : -8)));
    return { value: updated, note: 'spacing variation' };
  }
  const updated = { ...value } as Genome['components'];
  if (candidate % 3 === 0) updated.cardVariant = updated.cardVariant === 'filled' ? 'outlined' : updated.cardVariant === 'outlined' ? 'minimal' : 'filled';
  else if (candidate % 3 === 1) updated.radius = Math.min(32, Math.max(0, updated.radius + (candidate % 2 === 0 ? 4 : -4)));
  else updated.buttonVariant = updated.buttonVariant === 'solid' ? 'outline' : updated.buttonVariant === 'outline' ? 'pill' : 'solid';
  return { value: updated, note: 'component variation' };
}

function isPaletteSafe(palette: Genome['palette']) {
  return contrastRatio(palette.text, palette.background) >= 4.5
    && contrastRatio(palette.mutedText, palette.background) >= 4.5
    && contrastRatio(palette.text, palette.surface) >= 4.5
    && contrastRatio(palette.accentText, palette.accent) >= 4.5;
}

export function breedGeneration(input: BreedInput): GenerationResult {
  const { parents, controls, seed } = input;
  const [parentA, parentB] = parents;
  if (!seed.trim() || seed.length > 100) throw new Error('Seed must contain 1 to 100 characters.');
  const random = createPrng(seed);
  const generationNumber = input.generationNumber ?? input.generation ?? 1;
  const generationId = `generation-${hashString(`${seed}:${parentA.id}:${parentB.id}:${stable(controls)}`).toString(36)}`;
  const lockedGroups = GroupOrder.filter((group) => controls.locks[group] !== undefined);
  for (const group of lockedGroups) {
    const lockCandidate = { ...parentA.genome, [group]: controls.locks[group] };
    if (!GenomeSchema.safeParse(lockCandidate).success) throw new Error(`The locked ${group} values conflict with the supported genome constraints.`);
  }

  const children: BredChild[] = [];
  const seen = new Set<string>();
  let candidateIndex = 0;
  for (let wanted = 0; wanted < 4; wanted += 1) {
    let accepted: { genome: Genome; provenance: Provenance; repairs: string[] } | undefined;
    for (let attempt = 0; attempt < 12 && !accepted; attempt += 1) {
      const data: Record<TraitGroup, unknown> = {} as Record<TraitGroup, unknown>;
      const provenance = {} as Provenance;
      const repairs: string[] = [];
      for (const group of GroupOrder) {
        const lock = controls.locks[group] as Genome[TraitGroup] | undefined;
        if (lock !== undefined) {
          data[group] = structuredClone(lock);
          provenance[group] = { source: 'locked' };
          continue;
        }
        const cross = crossoverGroup(group, parentA.genome, parentB.genome, controls.inheritance[group], random);
        data[group] = cross.value;
        provenance[group] = { source: cross.source };
      }
      const mutations: string[] = [];
      const mutableGroups = GroupOrder.filter((group) => !lockedGroups.includes(group));
      const mutationCount = controls.mutation === 'high' ? 3 : controls.mutation === 'medium' ? 2 : controls.mutation === 'low' ? 1 : 0;
      if (mutationCount && mutableGroups.length) {
        const offset = candidateIndex++;
        for (let mutation = 0; mutation < Math.min(mutationCount, mutableGroups.length); mutation += 1) {
          const group = mutableGroups[(offset + mutation * 2) % mutableGroups.length];
          const changed = mutateGroup(group, data[group] as Genome[TraitGroup], offset + mutation, controls.mutation as 'low' | 'medium' | 'high', parentA.genome, parentB.genome);
          if (changed.note) {
            data[group] = changed.value;
            mutations.push(changed.note);
            provenance[group] = { source: provenance[group].source, mutation: changed.note };
          }
        }
      } else candidateIndex += 1;
      const candidate = { schemaVersion: 1 as const, ...data };
      if (!isPaletteSafe(candidate.palette as Genome['palette'])) {
        if (controls.locks.palette) throw new Error('The locked palette does not meet the contrast requirements. Adjust or unlock it before breeding.');
        const safeParent = isPaletteSafe(parentA.genome.palette) ? parentA.genome.palette : parentB.genome.palette;
        candidate.palette = structuredClone(safeParent);
        provenance.palette = { source: groupEqual(safeParent, parentA.genome.palette) ? 'parent A' : 'parent B', mutation: 'palette contrast repair' };
        repairs.push('Restored a coordinated parent palette to maintain readable text contrast.');
      }
      const parsed = GenomeSchema.safeParse(candidate);
      if (!parsed.success) continue;
      const signature = stable(parsed.data);
      if (seen.has(signature)) continue;
      seen.add(signature);
      accepted = { genome: parsed.data, provenance, repairs };
    }
    if (accepted) {
      const childId = `child-${hashString(`${generationId}:${wanted}:${stable(accepted.genome)}`).toString(36)}`;
      children.push({
        id: childId,
        genome: accepted.genome,
        parentIds: [parentA.id, parentB.id],
        generationId,
        generationNumber,
        seed,
        provenanceByTrait: accepted.provenance,
        repairs: accepted.repairs,
      });
    }
  }
  const warnings = children.length === 4 ? [] : [`Only ${children.length} distinct child${children.length === 1 ? '' : 'ren'} fit the current locks and inheritance settings. Unlock a trait or raise mutation to create more variety.`];
  return { children, warnings, seed, engineVersion: ENGINE_VERSION, generationId };
}
