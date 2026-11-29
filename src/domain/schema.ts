import { z } from 'zod';

export const SCHEMA_VERSION = 1 as const;
export const ENGINE_VERSION = 'crossbreed-engine/1.0.0' as const;
export const TraitGroupSchema = z.enum(['layout', 'typography', 'palette', 'spacing', 'components']);
export type TraitGroup = z.infer<typeof TraitGroupSchema>;

const hexColor = z.string().regex(/^#[\da-fA-F]{6}$/);
const layoutSchema = z.object({
  contentWidth: z.number().int().min(720).max(1440),
  headerVariant: z.enum(['horizontal', 'centered']),
  heroVariant: z.enum(['centered', 'split']),
  featuresVariant: z.enum(['grid', 'list']),
  ctaVariant: z.enum(['inline', 'panel']),
  footerVariant: z.enum(['compact', 'columns']),
}).strict();
const typographySchema = z.object({
  fontId: z.enum(['system-sans', 'system-serif', 'system-mono']),
  baseSize: z.number().int().min(14).max(20),
  headingRatio: z.number().min(1.1).max(1.6),
  lineHeight: z.number().min(1.2).max(1.8),
  weight: z.enum(['regular', 'medium', 'bold']),
}).strict();
const paletteSchema = z.object({
  background: hexColor,
  surface: hexColor,
  text: hexColor,
  mutedText: hexColor,
  accent: hexColor,
  accentText: hexColor,
}).strict();
const spacingSchema = z.object({
  density: z.enum(['compact', 'balanced', 'airy']),
  sectionGap: z.number().int().min(48).max(128),
  sectionPadding: z.number().int().min(24).max(96),
  componentPadding: z.number().int().min(12).max(32),
}).strict();
const componentsSchema = z.object({
  cardVariant: z.enum(['outlined', 'filled', 'minimal']),
  buttonVariant: z.enum(['solid', 'outline', 'pill']),
  borderWidth: z.number().int().min(0).max(2),
  radius: z.number().int().min(0).max(32),
  shadow: z.enum(['none', 'soft', 'hard']),
}).strict();

export const GenomeShapeSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  layout: layoutSchema,
  typography: typographySchema,
  palette: paletteSchema,
  spacing: spacingSchema,
  components: componentsSchema,
}).strict();

export const GenomeSchema = GenomeShapeSchema.superRefine((genome, ctx) => {
  const checks: Array<[string, string, string]> = [
    ['text', genome.palette.text, 'background'],
    ['mutedText', genome.palette.mutedText, 'background'],
    ['text', genome.palette.text, 'surface'],
    ['accentText', genome.palette.accentText, 'accent'],
  ];
  for (const [foreground, color, background] of checks) {
    const ratio = contrastRatio(color, genome.palette[background as keyof typeof genome.palette]);
    if (ratio < 4.5) {
      ctx.addIssue({ code: 'custom', path: ['palette', foreground], message: `Contrast with ${background} is ${ratio.toFixed(2)}:1; at least 4.5:1 is required.` });
    }
  }
});
export type Genome = z.infer<typeof GenomeSchema>;
export type GenomeGroup = Genome[TraitGroup];

export const NavItemSchema = z.object({ label: z.string().trim().min(1).max(32), target: z.enum(['features', 'approach', 'contact']) }).strict();
export const ContentBriefSchema = z.object({
  title: z.string().trim().min(1).max(64),
  description: z.string().trim().min(1).max(220),
  brand: z.string().trim().min(1).max(42),
  navItems: z.array(NavItemSchema).max(4),
  eyebrow: z.string().trim().max(72),
  headline: z.string().trim().min(1).max(120),
  subhead: z.string().trim().min(1).max(260),
  primaryCta: z.string().trim().min(1).max(32),
  secondaryCta: z.string().trim().max(32),
  featuresHeading: z.string().trim().min(1).max(100),
  features: z.array(z.object({ title: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(180) }).strict()).length(3),
  approachHeading: z.string().trim().min(1).max(100),
  approachBody: z.string().trim().min(1).max(320),
  ctaHeading: z.string().trim().min(1).max(100),
  ctaBody: z.string().trim().min(1).max(220),
  footerText: z.string().trim().min(1).max(120),
}).strict();
export type ContentBrief = z.infer<typeof ContentBriefSchema>;

export const ImageReferenceSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  fileName: z.string().max(180),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  dataUrl: z.string().max(12_000_000),
  imageHash: z.string().regex(/^[\da-f]{64}$/),
  width: z.number().int().positive().max(10000),
  height: z.number().int().positive().max(10000),
  sourceLabel: z.string().max(120),
}).strict();
export type ImageReference = z.infer<typeof ImageReferenceSchema>;

export const GroupInheritanceSchema = z.record(TraitGroupSchema, z.enum(['A', 'B', 'mix']));
export const TraitLocksSchema = z.object({
  layout: layoutSchema.optional(),
  typography: typographySchema.optional(),
  palette: paletteSchema.optional(),
  spacing: spacingSchema.optional(),
  components: componentsSchema.optional(),
}).strict();
export type TraitLocks = z.infer<typeof TraitLocksSchema>;

export const BreedingControlsSchema = z.object({
  inheritance: GroupInheritanceSchema,
  locks: TraitLocksSchema,
  mutation: z.enum(['off', 'low', 'medium', 'high']),
}).strict();
export type BreedingControls = z.infer<typeof BreedingControlsSchema>;

export const ProvenanceSchema = z.record(TraitGroupSchema, z.object({
  source: z.enum(['parent A', 'parent B', 'mixed', 'locked']),
  mutation: z.string().optional(),
}).strict());
export type Provenance = z.infer<typeof ProvenanceSchema>;

export const AnalysisRecordSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  providerId: z.enum(['gemini', 'openrouter', 'manual']),
  model: z.string().min(1).max(120),
  promptVersion: z.string().min(1).max(100),
  proposedGenome: GenomeSchema,
  confidenceByGroup: z.record(TraitGroupSchema, z.number().min(0).max(1)),
  evidenceByGroup: z.record(TraitGroupSchema, z.string().max(240)),
  approximations: z.array(z.string().max(180)).max(8),
  userCorrections: z.array(z.string().max(80)).max(5),
  acceptedAt: z.string().datetime(),
}).strict();
export type AnalysisRecord = z.infer<typeof AnalysisRecordSchema>;

export const ParentSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1).max(100),
  label: z.string().min(1).max(80),
  kind: z.enum(['sample', 'upload', 'child']),
  accepted: z.boolean(),
  genome: GenomeSchema,
  image: ImageReferenceSchema.optional(),
  confidenceByGroup: z.record(TraitGroupSchema, z.number().min(0).max(1)).optional(),
  evidenceByGroup: z.record(TraitGroupSchema, z.string().max(240)).optional(),
  analysis: AnalysisRecordSchema.optional(),
  userCorrections: z.array(z.string().max(80)).max(5).optional(),
  parentChildId: z.string().optional(),
}).strict();
export type Parent = z.infer<typeof ParentSchema>;

export const ChildSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1).max(120),
  label: z.string().min(1).max(80),
  genome: GenomeSchema,
  parentIds: z.tuple([z.string(), z.string()]),
  generationId: z.string(),
  generationNumber: z.number().int().min(1),
  seed: z.string().min(1).max(100),
  provenanceByTrait: ProvenanceSchema,
  repairs: z.array(z.string().max(240)).max(12),
  revisionOf: z.string().optional(),
  createdAt: z.string().datetime(),
}).strict();
export type Child = z.infer<typeof ChildSchema>;

export const GenerationSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string(),
  parentIds: z.tuple([z.string(), z.string()]),
  seed: z.string(),
  engineVersion: z.string(),
  controls: BreedingControlsSchema,
  childIds: z.array(z.string()).max(4),
  warnings: z.array(z.string().max(240)).max(4),
  createdAt: z.string().datetime(),
}).strict();
export type Generation = z.infer<typeof GenerationSchema>;

export const RevisionSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string(),
  childId: z.string(),
  baseRevisionId: z.string(),
  changes: z.array(z.string().max(160)).min(1).max(12),
  source: z.enum(['manual', 'ai-refinement']),
  createdAt: z.string().datetime(),
}).strict();
export type Revision = z.infer<typeof RevisionSchema>;

export const ProjectSnapshotSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(80),
  content: ContentBriefSchema,
  parents: z.tuple([ParentSchema, ParentSchema]),
  controls: BreedingControlsSchema,
  generations: z.array(GenerationSchema).max(100),
  children: z.array(ChildSchema).max(400),
  revisions: z.array(RevisionSchema).max(400),
  selectedChildId: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict();
export type ProjectSnapshot = z.infer<typeof ProjectSnapshotSchema>;

export const ProjectBackupSchema = z.object({
  backupFormat: z.literal('crossbreed-project'),
  schemaVersion: z.literal(SCHEMA_VERSION),
  projects: z.array(ProjectSnapshotSchema).min(1).max(20),
}).strict();
export type ProjectBackup = z.infer<typeof ProjectBackupSchema>;

export const AnalysisOutputSchema = z.object({
  genome: GenomeSchema,
  confidenceByGroup: z.record(TraitGroupSchema, z.number().min(0).max(1)),
  evidenceByGroup: z.record(TraitGroupSchema, z.string().min(1).max(240)),
  approximations: z.array(z.string().max(180)).max(8),
}).strict();
export type AnalysisOutput = z.infer<typeof AnalysisOutputSchema>;

export const GroupOrder: TraitGroup[] = ['layout', 'typography', 'palette', 'spacing', 'components'];
export const GroupLabels: Record<TraitGroup, string> = {
  layout: 'Layout', typography: 'Typography', palette: 'Palette', spacing: 'Spacing', components: 'Components',
};

export function validateGenome(value: unknown): Genome {
  return GenomeSchema.parse(value);
}

export function contrastRatio(foreground: string, background: string): number {
  const luminance = (hex: string) => {
    const channels = hex.slice(1).match(/.{2}/g)?.map((channel) => parseInt(channel, 16) / 255) ?? [0, 0, 0];
    const linear = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  };
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
