import { describe, expect, it } from 'vitest';
import { sampleGenomeA, sampleGenomeB, sampleContent, defaultControls } from './samples.js';
import { breedGeneration } from '../breeding/engine.js';
import { contrastRatio, ENGINE_VERSION, GenomeSchema, GroupOrder, type TraitLocks } from './schema.js';

const input = (seed: string, locks = defaultControls.locks) => ({
  parents: [{ id: 'a', genome: sampleGenomeA }, { id: 'b', genome: sampleGenomeB }] as [{ id: string; genome: typeof sampleGenomeA }, { id: string; genome: typeof sampleGenomeB }],
  content: sampleContent,
  controls: { ...defaultControls, locks },
  seed,
  generationNumber: 1,
});

describe('Crossbreed genome and breeding invariants', () => {
  it('rejects a palette with insufficient text contrast', () => {
    const result = GenomeSchema.safeParse({ ...sampleGenomeA, palette: { ...sampleGenomeA.palette, accent: '#EDEDED', accentText: '#FFFFFF' } });
    expect(result.success).toBe(false);
  });

  it('produces reproducible children for the same seed and inputs', () => {
    const first = breedGeneration(input('repeatable-seed'));
    const second = breedGeneration(input('repeatable-seed'));
    expect(first.children.map((child) => child.genome)).toEqual(second.children.map((child) => child.genome));
    expect(first.children.map((child) => child.id)).toEqual(second.children.map((child) => child.id));
  });

  it('keeps concrete locked traits untouched', () => {
    const locked = { palette: sampleGenomeB.palette };
    const result = breedGeneration(input('locked-seed', locked));
    expect(result.children.length).toBeGreaterThan(0);
    for (const child of result.children) {
      expect(child.genome.palette).toEqual(sampleGenomeB.palette);
      expect(child.provenanceByTrait.palette.source).toBe('locked');
    }
  });

  it('returns distinct validated genomes when variation is available', () => {
    const result = breedGeneration(input('variation-seed'));
    expect(result.children).toHaveLength(4);
    expect(new Set(result.children.map((child) => JSON.stringify(child.genome))).size).toBe(4);
    result.children.forEach((child) => expect(GenomeSchema.safeParse(child.genome).success).toBe(true));
  });

  it('uses readable coordinated palettes', () => {
    const result = breedGeneration(input('contrast-seed'));
    for (const child of result.children) {
      expect(contrastRatio(child.genome.palette.accentText, child.genome.palette.accent)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('records complete parent lineage and trait provenance for bounded genomes', () => {
    const result = breedGeneration({ ...input('lineage-seed'), generationNumber: 3 });
    expect(result.engineVersion).toBe(ENGINE_VERSION);
    expect(result.seed).toBe('lineage-seed');
    for (const child of result.children) {
      expect(child.parentIds).toEqual(['a', 'b']);
      expect(child.generationId).toBe(result.generationId);
      expect(child.generationNumber).toBe(3);
      expect(Object.keys(child.provenanceByTrait).sort()).toEqual([...GroupOrder].sort());
      expect(GenomeSchema.parse(child.genome)).toEqual(child.genome);
    }
  });

  it('returns a bounded distinct set with a warning when every trait is locked', () => {
    const locks: TraitLocks = {
      layout: sampleGenomeA.layout,
      typography: sampleGenomeA.typography,
      palette: sampleGenomeA.palette,
      spacing: sampleGenomeA.spacing,
      components: sampleGenomeA.components,
    };
    const result = breedGeneration(input('fully-locked', locks));
    expect(result.children).toHaveLength(1);
    expect(result.warnings[0]).toMatch(/Only 1 distinct child/);
  });

  it('rejects a lock snapshot that conflicts with genome constraints', () => {
    const unsafePalette = { ...sampleGenomeA.palette, accent: '#EEEEEE', accentText: '#FFFFFF' };
    expect(() => breedGeneration(input('conflicting-lock', { palette: unsafePalette }))).toThrow(/locked palette values conflict/);
  });
});
