import type { BreedingControls, ContentBrief, Genome, Parent, ProjectSnapshot, TraitGroup } from './schema.js';
import { SCHEMA_VERSION, validateGenome } from './schema.js';

export const sampleGenomeA: Genome = validateGenome({
  schemaVersion: SCHEMA_VERSION,
  layout: { contentWidth: 1120, headerVariant: 'horizontal', heroVariant: 'split', featuresVariant: 'grid', ctaVariant: 'panel', footerVariant: 'columns' },
  typography: { fontId: 'system-serif', baseSize: 17, headingRatio: 1.42, lineHeight: 1.62, weight: 'regular' },
  palette: { background: '#F8F7F2', surface: '#FFFFFF', text: '#192823', mutedText: '#52625B', accent: '#245F4D', accentText: '#FFFFFF' },
  spacing: { density: 'airy', sectionGap: 104, sectionPadding: 72, componentPadding: 24 },
  components: { cardVariant: 'minimal', buttonVariant: 'solid', borderWidth: 1, radius: 16, shadow: 'soft' },
});

export const sampleGenomeB: Genome = validateGenome({
  schemaVersion: SCHEMA_VERSION,
  layout: { contentWidth: 1280, headerVariant: 'centered', heroVariant: 'centered', featuresVariant: 'list', ctaVariant: 'inline', footerVariant: 'compact' },
  typography: { fontId: 'system-mono', baseSize: 16, headingRatio: 1.28, lineHeight: 1.5, weight: 'medium' },
  palette: { background: '#111827', surface: '#202B3C', text: '#F7F4EA', mutedText: '#D3D0C7', accent: '#D7AE66', accentText: '#211B10' },
  spacing: { density: 'compact', sectionGap: 72, sectionPadding: 48, componentPadding: 18 },
  components: { cardVariant: 'outlined', buttonVariant: 'outline', borderWidth: 1, radius: 4, shadow: 'none' },
});

export const sampleContent: ContentBrief = {
  title: 'Fieldnotes Studio',
  description: 'Independent digital studio shaping clear, useful places for ideas to grow.',
  brand: 'FIELDNOTES',
  navItems: [
    { label: 'What we do', target: 'features' },
    { label: 'Our approach', target: 'approach' },
    { label: 'Start a project', target: 'contact' },
  ],
  eyebrow: 'Independent design and development',
  headline: 'Make room for your next good idea.',
  subhead: 'We help small teams turn a thoughtful point of view into a digital home that feels unmistakably theirs.',
  primaryCta: 'See how we work',
  secondaryCta: 'Explore the studio',
  featuresHeading: 'A good digital home starts with the right details.',
  features: [
    { title: 'A clear point of view', body: 'Find the story your product wants to tell, then give it a visual language with purpose.' },
    { title: 'Useful by nature', body: 'Build the paths, pages, and interactions people need to move with confidence.' },
    { title: 'Made to keep growing', body: 'Leave room to evolve with flexible foundations and a system your team can use.' },
  ],
  approachHeading: 'Small steps. Better questions. Stronger work.',
  approachBody: 'We work side by side with the people closest to the problem. Together we shape a direction, make a working version, and improve it with real feedback.',
  ctaHeading: 'Have a good idea taking shape?',
  ctaBody: 'Tell us what you are working on. We can help you find the next useful step.',
  footerText: 'Independent by choice. Thoughtful by design.',
};

export const defaultControls: BreedingControls = {
  inheritance: { layout: 'mix', typography: 'mix', palette: 'mix', spacing: 'mix', components: 'mix' },
  locks: {},
  mutation: 'medium',
};

export const emptyGenome = sampleGenomeA;

const sampleParents: [Parent, Parent] = [
  { schemaVersion: SCHEMA_VERSION, id: 'sample-parent-a', label: 'Garden studio', kind: 'sample', accepted: true, genome: sampleGenomeA },
  { schemaVersion: SCHEMA_VERSION, id: 'sample-parent-b', label: 'Night index', kind: 'sample', accepted: true, genome: sampleGenomeB },
];

export function createSampleProject(now = new Date().toISOString()): ProjectSnapshot {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'sample-fieldnotes',
    name: 'Fieldnotes Studio',
    content: structuredClone(sampleContent),
    parents: structuredClone(sampleParents),
    controls: structuredClone(defaultControls),
    generations: [],
    children: [],
    revisions: [],
    selectedChildId: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function groupValues(genome: Genome, group: TraitGroup) {
  return genome[group];
}
