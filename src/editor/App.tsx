import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import {
  ArrowDownToLine, ArrowUpRight, Check, ChevronDown, Dna, Download, FileUp,
  History, LockKeyhole, Monitor, Plus, Smartphone, Sparkles,
  Trash2, UnlockKeyhole, Upload, X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { analyzeScreenshot, getProviderOptions, refineScreenshot, ApiError, type ProviderOption } from '../api/client.js';
import { breedGeneration } from '../breeding/engine.js';
import {
  AnalysisRecordSchema, BreedingControlsSchema, ChildSchema, GenomeSchema, GroupLabels, GroupOrder,
  ProjectBackupSchema, SCHEMA_VERSION,
  type AnalysisOutput, type BreedingControls, type Child, type ContentBrief,
  type Genome, type ProjectSnapshot, type TraitGroup,
} from '../domain/schema.js';
import { createSampleProject, defaultControls, sampleContent, sampleGenomeA, sampleGenomeB } from '../domain/samples.js';
import { createWebsiteArchive } from '../export/website.js';
import { listProjects, removeProject, saveProject, getStorageMode } from '../persistence/index.js';
import { renderPageDocument } from '../rendering/PageRenderer.js';
import './styles.css';

type ReviewState = { index: number; genome: Genome; mode: 'manual' | 'analysis'; analysis?: AnalysisOutput & { providerId: string; model: string; promptVersion: string; approximations: string[] } };
type Proposal = { genome: Genome; changeSummary: string; providerId: string; model: string };

const clone = <T,>(value: T): T => structuredClone(value);
const uniqueId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;

function createEmptyProject(): ProjectSnapshot {
  const now = new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    id: uniqueId('project'),
    name: 'Untitled project',
    content: clone(sampleContent),
    parents: [
      { schemaVersion: SCHEMA_VERSION, id: uniqueId('parent-a'), label: 'Parent A', kind: 'upload', accepted: false, genome: clone(sampleGenomeA) },
      { schemaVersion: SCHEMA_VERSION, id: uniqueId('parent-b'), label: 'Parent B', kind: 'upload', accepted: false, genome: clone(sampleGenomeB) },
    ],
    controls: clone(defaultControls),
    generations: [], children: [], revisions: [], selectedChildId: null,
    createdAt: now, updatedAt: now,
  };
}

function createSampleWorkspace(): ProjectSnapshot {
  const project = createSampleProject();
  project.id = uniqueId('sample');
  project.parents = project.parents.map((parent) => ({ ...parent, id: uniqueId(parent.id) })) as ProjectSnapshot['parents'];
  return project;
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function imageDataUrlToBlob(dataUrl: string) {
  return fetch(dataUrl).then((response) => response.blob());
}

function readAsDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('The image could not be prepared.'));
    reader.onerror = () => reject(new Error('The image could not be read.'));
    reader.readAsDataURL(blob);
  });
}

function detectImageType(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | undefined {
  if (bytes.length > 7 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length > 11 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  return undefined;
}

function updateGenomeValue(genome: Genome, group: TraitGroup, key: string, value: string | number): Genome {
  return { ...genome, [group]: { ...genome[group], [key]: value } } as Genome;
}

function colorSwatches(genome: Genome) {
  return [genome.palette.background, genome.palette.surface, genome.palette.text, genome.palette.accent, genome.palette.accentText];
}

export function App() {
  const navigate = useNavigate();
  const [project, setProject] = useState<ProjectSnapshot | null>(null);
  const [recentProjects, setRecentProjects] = useState<ProjectSnapshot[]>([]);
  const [booting, setBooting] = useState(true);
  const [saving, setSaving] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [notice, setNotice] = useState('');
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [providerId, setProviderId] = useState<ProviderOption['id'] | ''>('');
  const [modelId, setModelId] = useState('');
  const [review, setReview] = useState<ReviewState | null>(null);
  const [analysisError, setAnalysisError] = useState<{ index: number; message: string } | null>(null);
  const [analyzingIndex, setAnalyzingIndex] = useState<number | null>(null);
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [seed, setSeed] = useState('fieldnotes-first-cross');
  const [selectedDraft, setSelectedDraft] = useState<Genome | null>(null);
  const [editingSelected, setEditingSelected] = useState(false);
  const [refinementInstruction, setRefinementInstruction] = useState('');
  const [refining, setRefining] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const analysisController = useRef<AbortController | null>(null);
  const refinementController = useRef<AbortController | null>(null);
  const restoreInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    let completed = 0;
    const finish = () => { completed += 1; if (completed === 2 && active) setBooting(false); };
    listProjects().then((saved) => {
      if (!active) return;
      setRecentProjects(saved);
      if (saved[0]) {
        setProject(saved[0]);
        setSeed(`generation-${saved[0].generations.length + 1}`);
        navigate(`/projects/${saved[0].id}`);
        setNotice('Restored your most recent Crossbreed project from this browser.');
      }
    }).catch(() => { if (active) setNotice('Local workspace storage is unavailable. You can still use the sample project for this session, then download a backup before closing.'); }).finally(finish);
    getProviderOptions().then((providerState) => {
      if (!active) return;
      setProviders(providerState.providers);
      const initialProviderId = providerState.defaultProvider ?? providerState.providers[0]?.id ?? '';
      setProviderId(initialProviderId);
      setModelId(providerState.providers.find((provider) => provider.id === initialProviderId)?.defaultModel ?? '');
    }).catch(() => { if (active) setProviders([]); }).finally(finish);
    return () => { active = false; };
  }, [navigate]);

  useEffect(() => {
    if (!project) return;
    let active = true;
    setSaving(true);
    const timer = window.setTimeout(() => {
      saveProject(project).then(() => {
        if (active) {
          setSaving(false);
          setStorageError('');
          listProjects().then(setRecentProjects).catch(() => undefined);
        }
      }).catch((error: unknown) => {
        if (active) {
          setSaving(false);
          setStorageError(error instanceof Error ? error.message : 'Browser storage could not save this project.');
        }
      });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [project]);

  const selectedChild = useMemo(() => project?.children.find((child) => child.id === project.selectedChildId) ?? null, [project]);
  const latestGeneration = project?.generations.at(-1);
  const latestChildren = useMemo(() => latestGeneration?.childIds.map((id) => project?.children.find((child) => child.id === id)).filter((child): child is Child => Boolean(child)) ?? [], [latestGeneration, project]);
  const selectedParentA = selectedChild
    ? { schemaVersion: SCHEMA_VERSION, id: selectedChild.id, label: selectedChild.label, kind: 'child' as const, accepted: true, genome: selectedChild.genome, parentChildId: selectedChild.id }
    : project?.parents[0];

  const editProject = useCallback((edit: (snapshot: ProjectSnapshot) => ProjectSnapshot) => {
    setProject((current) => current ? { ...edit(clone(current)), updatedAt: new Date().toISOString() } : current);
  }, []);

  const startSample = () => {
    const sample = createSampleWorkspace();
    setProject(sample);
    navigate(`/projects/${sample.id}`);
    setReview(null);
    setSeed('fieldnotes-first-cross');
    setNotice('Sample project opened. Both parents use hand-authored sample genomes and shared sample content.');
  };

  const startNew = () => {
    const created = createEmptyProject();
    setProject(created);
    navigate(`/projects/${created.id}`);
    setReview(null);
    setSeed(`generation-${crypto.randomUUID().slice(0, 8)}`);
    setNotice('New project created with starter copy. Upload and accept two parents to begin breeding.');
  };

  const openRecent = (snapshot: ProjectSnapshot) => {
    setProject(snapshot);
    navigate(`/projects/${snapshot.id}`);
    setReview(null);
    setSeed(`generation-${snapshot.generations.length + 1}`);
    setNotice(`Opened ${snapshot.name} from this browser.`);
  };

  const downloadBackup = async (snapshot?: ProjectSnapshot) => {
    const projects = snapshot ? [snapshot] : project ? [project, ...recentProjects.filter((item) => item.id !== project.id)] : recentProjects;
    const valid = ProjectBackupSchema.parse({ backupFormat: 'crossbreed-project', schemaVersion: SCHEMA_VERSION, projects });
    const blob = new Blob([JSON.stringify(valid, null, 2)], { type: 'application/json' });
    saveBlob(blob, `crossbreed-backup-${new Date().toISOString().slice(0, 10)}.json`);
    setNotice('Project backup downloaded. It includes local references, content, genomes, selection, and lineage.');
  };

  const restoreBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 60 * 1024 * 1024) throw new Error('The backup is larger than 60 MB.');
      const parsed = ProjectBackupSchema.parse(JSON.parse(await file.text()));
      for (const restored of parsed.projects) await saveProject(restored);
      const allProjects = await listProjects();
      setRecentProjects(allProjects);
      setProject(parsed.projects[0]);
      navigate(`/projects/${parsed.projects[0].id}`);
      setNotice(`Restored ${parsed.projects.length} project${parsed.projects.length === 1 ? '' : 's'} from the backup.`);
    } catch (error) {
      setNotice(error instanceof Error ? `Backup could not be restored: ${error.message}` : 'Backup could not be restored. Choose a valid Crossbreed JSON backup.');
    }
  };

  const deleteCurrentProject = async () => {
    if (!project) return;
    if (!window.confirm(`Delete “${project.name}” and its locally stored references and history?`)) return;
    try {
      await removeProject(project.id);
      const remaining = await listProjects();
      setRecentProjects(remaining);
      setProject(remaining[0] ?? null);
      navigate(remaining[0] ? `/projects/${remaining[0].id}` : '/');
      setNotice('Project deleted from this browser.');
      setReview(null);
    } catch {
      setNotice('The project could not be deleted from browser storage. Download a backup and retry.');
    }
  };

  const uploadParent = async (index: number, file?: File) => {
    if (!project || !file) return;
    setAnalysisError(null);
    if (file.size > 8 * 1024 * 1024) {
      setAnalysisError({ index, message: 'Screenshots must be 8 MB or smaller. Resize this image and choose it again.' });
      return;
    }
    try {
      const mimeType = detectImageType(new Uint8Array(await file.arrayBuffer()));
      if (!mimeType) throw new Error('Choose a valid PNG, JPEG, or WebP screenshot.');
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('This browser could not prepare the screenshot. Try a different browser.');
      context.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      let prepared = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
      if (!prepared || prepared.type !== 'image/webp') prepared = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      if (prepared?.type !== 'image/jpeg' && prepared?.type !== 'image/webp') throw new Error('This browser could not prepare a supported WebP or JPEG screenshot.');
      if (!prepared || prepared.size > 8 * 1024 * 1024) throw new Error('The prepared screenshot is still too large. Resize it and try again.');
      const dataUrl = await readAsDataUrl(prepared);
      const digest = await crypto.subtle.digest('SHA-256', await prepared.arrayBuffer());
      const imageHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const image = { schemaVersion: SCHEMA_VERSION, fileName: file.name.slice(0, 180), mimeType: prepared.type as 'image/webp' | 'image/jpeg', dataUrl, imageHash, width, height, sourceLabel: `Uploaded screenshot, ${width} × ${height}` };
      editProject((current) => {
        const parents = [...current.parents] as ProjectSnapshot['parents'];
        parents[index] = { schemaVersion: SCHEMA_VERSION, id: uniqueId(`upload-parent-${index + 1}`), label: `Parent ${index === 0 ? 'A' : 'B'} · ${file.name.slice(0, 30)}`, kind: 'upload', accepted: false, genome: current.parents[index].genome, image };
        return { ...current, parents };
      });
      setReview({ index, genome: clone(project.parents[index].genome), mode: 'manual' });
      setNotice(`Parent ${index === 0 ? 'A' : 'B'} screenshot saved locally. Review traits manually or analyze it with a configured provider.`);
    } catch (error) {
      setAnalysisError({ index, message: error instanceof Error ? error.message : 'This image could not be opened. Choose another file.' });
    }
  };

  const openManualReview = (index: number) => {
    if (!project) return;
    setAnalysisError(null);
    setReview({ index, genome: clone(project.parents[index].genome), mode: 'manual' });
  };

  const analyzeParent = async (index: number) => {
    if (!project || !providerId || !modelId) return;
    const reference = project.parents[index].image;
    if (!reference) {
      setAnalysisError({ index, message: 'Upload a screenshot before requesting analysis.' });
      return;
    }
    const controller = new AbortController();
    analysisController.current = controller;
    setAnalyzingIndex(index);
    setAnalysisError(null);
    try {
      const blob = await imageDataUrlToBlob(reference.dataUrl);
      const result = await analyzeScreenshot({ providerId, model: modelId, image: blob, fileName: reference.fileName, signal: controller.signal });
      setReview({ index, genome: result.genome, mode: 'analysis', analysis: result });
      setNotice(`${providerId === 'gemini' ? 'Gemini' : 'OpenRouter'} proposed visual traits. Review and accept them before breeding.`);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') setNotice('Analysis cancelled. Your uploaded reference is still available.');
      else {
        const message = error instanceof ApiError ? `${error.message}${error.retryAfterSeconds ? ` Try again in about ${error.retryAfterSeconds} seconds.` : ''}` : error instanceof Error ? error.message : 'Analysis failed. Your upload is still available for manual review or retry.';
        setAnalysisError({ index, message });
      }
    } finally {
      analysisController.current = null;
      setAnalyzingIndex(null);
    }
  };

  const acceptReview = () => {
    if (!project || !review) return;
    const parsed = GenomeSchema.safeParse(review.genome);
    if (!parsed.success) {
      setNotice(`Correct the genome before accepting: ${parsed.error.issues[0]?.message ?? 'Invalid trait values.'}`);
      return;
    }
    editProject((current) => {
      const parents = [...current.parents] as ProjectSnapshot['parents'];
      const existing = parents[review.index];
      const proposedGenome = review.analysis?.genome ?? parsed.data;
      const corrections = GroupOrder.filter((group) => JSON.stringify(proposedGenome[group]) !== JSON.stringify(parsed.data[group])).map((group) => GroupLabels[group]);
      const confidenceByGroup = review.analysis?.confidenceByGroup ?? Object.fromEntries(GroupOrder.map((group) => [group, 0])) as Record<TraitGroup, number>;
      const evidenceByGroup = review.analysis?.evidenceByGroup ?? Object.fromEntries(GroupOrder.map((group) => [group, 'Traits entered or corrected manually; no AI inference.'])) as Record<TraitGroup, string>;
      const analysis = AnalysisRecordSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        providerId: review.analysis?.providerId === 'gemini' || review.analysis?.providerId === 'openrouter' ? review.analysis.providerId : 'manual',
        model: review.analysis?.model ?? 'manual trait entry',
        promptVersion: review.analysis?.promptVersion ?? 'manual-review-v1',
        proposedGenome,
        confidenceByGroup,
        evidenceByGroup,
        approximations: review.analysis?.approximations ?? [],
        userCorrections: corrections,
        acceptedAt: new Date().toISOString(),
      });
      parents[review.index] = {
        ...existing,
        accepted: true,
        genome: parsed.data,
        confidenceByGroup,
        evidenceByGroup,
        analysis,
        userCorrections: corrections,
      };
      return { ...current, parents };
    });
    setReview(null);
    setNotice(`Parent ${review.index === 0 ? 'A' : 'B'} accepted. You can edit the traits later or begin breeding.`);
  };

  const toggleLock = (group: TraitGroup, checked: boolean) => {
    if (!project || !selectedParentA) return;
    editProject((current) => {
      const locks = { ...current.controls.locks } as Partial<Record<TraitGroup, Genome[TraitGroup]>>;
      if (checked) locks[group] = clone(selectedParentA.genome[group]);
      else delete locks[group];
      return { ...current, controls: { ...current.controls, locks } as BreedingControls };
    });
  };

  const updateInheritance = (group: TraitGroup, value: 'A' | 'B' | 'mix') => {
    editProject((current) => ({ ...current, controls: { ...current.controls, inheritance: { ...current.controls.inheritance, [group]: value } } }));
  };

  const generateGeneration = () => {
    if (!project) return;
    if (!project.parents.every((parent) => parent.accepted)) {
      setNotice('Accept both parent genomes before breeding. You can review uploaded screenshots manually without an AI key.');
      return;
    }
    if (!seed.trim()) {
      setNotice('Enter a seed to make this generation reproducible.');
      return;
    }
    try {
      const sourceA = selectedParentA ?? project.parents[0];
      const result = breedGeneration({
        parents: [sourceA, project.parents[1]],
        content: project.content,
        controls: BreedingControlsSchema.parse(project.controls),
        seed,
        generationNumber: project.generations.length + 1,
      });
      const createdAt = new Date().toISOString();
      const duplicateGeneration = project.generations.some((generation) => generation.id === result.generationId);
      const generationId = duplicateGeneration ? uniqueId(result.generationId) : result.generationId;
      const children = result.children.map((child, index) => ChildSchema.parse({
        ...child,
        schemaVersion: SCHEMA_VERSION,
        id: project.children.some((existing) => existing.id === child.id) ? uniqueId(child.id) : child.id,
        generationId,
        label: `Offspring ${String(index + 1).padStart(2, '0')}`,
        createdAt,
      }));
      const generation = {
        schemaVersion: SCHEMA_VERSION,
        id: generationId,
        parentIds: [sourceA.id, project.parents[1].id] as [string, string],
        seed: result.seed,
        engineVersion: result.engineVersion,
        controls: clone(project.controls),
        childIds: children.map((child) => child.id),
        warnings: result.warnings,
        createdAt,
      };
      editProject((current) => ({
        ...current,
        generations: [...current.generations, generation],
        children: [...current.children, ...children],
        selectedChildId: null,
      }));
      setSeed(`generation-${crypto.randomUUID().slice(0, 8)}`);
      setNotice(result.warnings[0] ?? `Generation ${project.generations.length + 1} created with ${children.length} distinct designs. Breeding ran locally with no AI request.`);
      setEditingSelected(false);
      setSelectedDraft(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'This generation could not be created. Review the locked traits and try again.');
    }
  };

  const selectChild = (childId: string) => {
    editProject((current) => ({ ...current, selectedChildId: childId }));
    setEditingSelected(false);
    setSelectedDraft(null);
    setProposal(null);
    setNotice('Child selected. Breeding again starts a new immutable branch from this design.');
  };

  const beginEditSelected = () => {
    if (!selectedChild) return;
    setSelectedDraft(clone(selectedChild.genome));
    setEditingSelected(true);
    setProposal(null);
  };

  const saveRevision = (genome: Genome, source: 'manual' | 'ai-refinement', summary: string) => {
    if (!project || !selectedChild) return;
    const parsed = GenomeSchema.safeParse(genome);
    if (!parsed.success) {
      setNotice(`This revision needs a correction: ${parsed.error.issues[0]?.message ?? 'Unsupported trait value.'}`);
      return;
    }
    const lockedChange = GroupOrder.find((group) => project.controls.locks[group] !== undefined && JSON.stringify(project.controls.locks[group]) !== JSON.stringify(parsed.data[group]));
    if (lockedChange) {
      setNotice(`Unlock ${GroupLabels[lockedChange]} before revising it. Locked traits stay unchanged until you unlock them.`);
      return;
    }
    const now = new Date().toISOString();
    const id = uniqueId('revision');
    const newChild = ChildSchema.parse({
      ...selectedChild,
      schemaVersion: SCHEMA_VERSION,
      id,
      label: `${selectedChild.label} · revision ${project.revisions.length + 1}`,
      genome: parsed.data,
      revisionOf: selectedChild.id,
      createdAt: now,
    });
    editProject((current) => ({
      ...current,
      children: [...current.children, newChild],
      revisions: [...current.revisions, { schemaVersion: SCHEMA_VERSION, id, childId: id, baseRevisionId: selectedChild.id, changes: [summary], source, createdAt: now }],
      selectedChildId: id,
    }));
    setEditingSelected(false);
    setSelectedDraft(null);
    setProposal(null);
    setNotice(source === 'manual' ? 'Manual revision saved. The original child and its generation remain unchanged.' : 'AI proposal accepted as a new revision. The original child remains in history.');
  };

  const requestRefinement = async () => {
    if (!selectedChild || !providerId || !modelId || !refinementInstruction.trim()) return;
    const controller = new AbortController();
    refinementController.current = controller;
    setRefining(true);
    setProposal(null);
    try {
      const result = await refineScreenshot({ providerId, model: modelId, genome: selectedChild.genome, locks: project?.controls.locks ?? {}, instruction: refinementInstruction, signal: controller.signal });
      setProposal(result);
      setNotice('AI refinement is a proposal. Review it and accept it to save a new revision.');
    } catch (error) {
      const message = error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Refinement failed. The selected child was not changed.';
      setNotice(message);
    } finally {
      refinementController.current = null;
      setRefining(false);
    }
  };

  const downloadSelectedWebsite = async () => {
    if (!selectedChild || !project) {
      setNotice('Select an offspring before exporting its website source.');
      return;
    }
    try {
      const blob = await createWebsiteArchive(selectedChild, project.content);
      saveBlob(blob, `crossbreed-${selectedChild.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.zip`);
      setNotice('Standalone React project downloaded. It includes the selected content and renderer and runs without a Crossbreed server or AI key.');
    } catch {
      setNotice('The selected website could not be exported. Keep the project open and retry.');
    }
  };

  if (booting) return <main className="boot-screen"><div className="boot-mark">C</div><p>Opening local projects…</p></main>;
  if (!project) return (
    <StartScreen
      recentProjects={recentProjects}
      notice={notice}
      onStartNew={startNew}
      onStartSample={startSample}
      onRestore={() => restoreInput.current?.click()}
      onOpen={openRecent}
      restoreInput={<input ref={restoreInput} className="visually-hidden" type="file" accept="application/json,.json" onChange={restoreBackup} />}
    />
  );

  const sampleMode = project.parents.some((parent) => parent.kind === 'sample') && project.parents.every((parent) => parent.kind === 'sample');
  const providerAvailable = providers.length > 0;
  const restoreControl = <input ref={restoreInput} className="visually-hidden" type="file" accept="application/json,.json" onChange={restoreBackup} />;
  const selectedProvider = providers.find((item) => item.id === providerId);
  const providerLabel = modelId;

  return (
    <main className="app-shell">
      {restoreControl}
      <header className="app-header">
        <div className="brand-lockup">
          <span className="brand-stamp" aria-hidden="true">C</span>
          <div><p className="app-name">Crossbreed</p><p className="app-tagline">Website design, evolved</p></div>
        </div>
        <div className="header-actions">
          <label className="project-name-label">Project name<input aria-label="Project name" value={project.name} maxLength={80} onChange={(event) => editProject((current) => ({ ...current, name: event.target.value }))} /></label>
          {sampleMode && <span className="sample-chip">Sample project</span>}
          <button className="button button-quiet" type="button" onClick={() => downloadBackup()}><Download size={16} /> Backup</button>
          <button className="button button-quiet" type="button" onClick={() => restoreInput.current?.click()}><FileUp size={16} /> Restore</button>
          <button className="button button-quiet" type="button" onClick={startNew}><Plus size={16} /> New</button>
          <button className="button button-danger-quiet" type="button" onClick={deleteCurrentProject} aria-label="Delete current project"><Trash2 size={16} /></button>
        </div>
      </header>

      <section className="intro-band">
        <div><p className="section-kicker">Visual breeding workspace</p><h1>Combine two references.<br /><em>Choose what survives.</em></h1></div>
        <div className="intro-copy"><p>{project.content.description}</p><div className="save-state" aria-live="polite">{saving ? 'Saving to this browser…' : storageError ? 'Local save needs attention' : 'Saved in this browser'}</div></div>
      </section>

      {notice && <div className="notice" role="status"><span>{notice}</span><button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={15} /></button></div>}
      {storageError && <div className="recovery-card" role="alert"><p>Crossbreed could not save this change to IndexedDB: {storageError}</p><button className="button button-small" type="button" onClick={() => downloadBackup(project)}>Download a backup</button></div>}

      <details className="content-details">
        <summary><span>Edit the shared page content</span><span className="summary-note">One content brief for every sibling</span><ChevronDown size={16} /></summary>
        <ContentEditor project={project} onChange={(content) => editProject((current) => ({ ...current, content }))} />
      </details>

      <div className="workspace-grid">
        <aside className="left-column">
          <section className="panel parents-panel" aria-labelledby="parents-title">
            <div className="panel-heading"><div><p className="section-kicker">01 / references</p><h2 id="parents-title">Choose two parents</h2></div><Dna size={20} /></div>
            <p className="panel-intro">Use an uploaded screenshot or a hand-authored sample genome. Only accepted parents can be bred.</p>
            <div className="parent-stack">
              {project.parents.map((parent, index) => (
                <article className={`parent-card ${parent.accepted ? 'is-accepted' : 'needs-review'}`} key={parent.id}>
                  <div className="parent-card-top"><div><span className="parent-index">Parent {index === 0 ? 'A' : 'B'}</span><h3>{parent.label}</h3></div><span className={`state-chip ${parent.accepted ? 'accepted' : 'pending'}`}>{parent.accepted ? 'Accepted' : 'Needs review'}</span></div>
                  {parent.image ? (
                    <div className="reference-image"><img src={parent.image.dataUrl} alt={`${parent.label} screenshot preview`} /><span>Visible area only</span></div>
                  ) : (
                    <div className="sample-reference" aria-label="Parent color palette preview">
                      <div className="swatch-row">{colorSwatches(parent.genome).map((color, swatchIndex) => <span key={`${color}-${swatchIndex}`} style={{ backgroundColor: color }} />)}</div>
                      <p>{parent.kind === 'sample' ? 'Hand-authored sample genome' : 'No screenshot uploaded'}</p>
                    </div>
                  )}
                  <div className="parent-facts"><span>{parent.kind === 'sample' ? 'Sample data' : parent.kind === 'child' ? `Generation ${project.children.find((child) => child.id === parent.id)?.generationNumber ?? 1}` : parent.image ? `${parent.image.width} × ${parent.image.height}` : 'Reference needed'}</span><span>{parent.genome.typography.fontId.replace('system-', '')} / {parent.genome.layout.heroVariant} hero</span></div>
                  <label className="button button-outline upload-button"><Upload size={15} /> {parent.image ? 'Replace screenshot' : 'Upload screenshot'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => uploadParent(index, event.target.files?.[0])} /></label>
                  {parent.image && <p className="crop-note">Analysis reflects this screenshot’s visible area. Hidden sections and responsive behavior are uncertain. Image metadata is removed when prepared.</p>}
                  {parent.kind === 'sample' && <p className="crop-note">Original Crossbreed sample. The genome was authored by hand, not inferred from a screenshot.</p>}
                  {parent.analysis && <details className="accepted-analysis"><summary>Accepted record · {parent.analysis.providerId === 'manual' ? 'manual entry' : parent.analysis.providerId}</summary><p>Model: {parent.analysis.model} · prompt {parent.analysis.promptVersion}</p>{parent.analysis.userCorrections.length > 0 && <p>Corrections: {parent.analysis.userCorrections.join(', ')}</p>}{GroupOrder.map((group) => <p key={group}><strong>{GroupLabels[group]} · {Math.round(parent.analysis?.confidenceByGroup[group] ?? 0)}%</strong> {parent.analysis?.evidenceByGroup[group]}</p>)}{parent.analysis.approximations.map((item) => <p key={item}>Approximation: {item}</p>)}</details>}
                  <div className="parent-actions">
                    <button className="button button-small" type="button" onClick={() => openManualReview(index)}><Sparkles size={14} /> Review traits</button>
                    {parent.image && providerAvailable && (
                      analyzingIndex === index
                        ? <button className="button button-small button-cancel" type="button" onClick={() => analysisController.current?.abort()}><X size={14} /> Cancel analysis</button>
                        : <button className="button button-small" type="button" onClick={() => analyzeParent(index)}><ArrowUpRight size={14} /> Analyze screenshot</button>
                    )}
                  </div>
                  {!providerAvailable && parent.image && <p className="provider-empty">AI analysis is unavailable until a server provider key and model are configured. Manual trait entry remains available.</p>}
                  {analyzingIndex === index && <p className="busy-line" role="status">Sending this screenshot to {providerId === 'gemini' ? 'Gemini' : 'OpenRouter'}…</p>}
                  {analysisError?.index === index && <p className="inline-error" role="alert">{analysisError.message}</p>}
                  {review?.index === index && (
                    <div className="review-box">
                      <div className="review-heading"><div><p className="section-kicker">{review.mode === 'analysis' ? `Analysis proposal · ${review.analysis?.providerId}` : 'Manual review'}</p><h4>{review.mode === 'analysis' ? 'Check the inferred traits' : 'Set the visible traits'}</h4></div><button className="icon-button" type="button" aria-label="Close trait review" onClick={() => setReview(null)}><X size={16} /></button></div>
                      {review.analysis && <div className="evidence-list">{GroupOrder.map((group) => <p key={group}><strong>{GroupLabels[group]} · {Math.round((review.analysis?.confidenceByGroup[group] ?? 0) * 100)}%</strong> {review.analysis?.evidenceByGroup[group]}</p>)}{review.analysis.approximations.map((line) => <p key={line} className="approximation">Approximation: {line}</p>)}</div>}
                      <GenomeEditor genome={review.genome} onChange={(genome) => setReview((current) => current ? { ...current, genome } : current)} />
                      <GenomeValidation genome={review.genome} />
                      <button className="button button-primary button-full" type="button" onClick={acceptReview} disabled={!GenomeSchema.safeParse(review.genome).success}><Check size={16} /> Accept Parent {index === 0 ? 'A' : 'B'}</button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>

          <section className="panel controls-panel" aria-labelledby="controls-title">
            <div className="panel-heading"><div><p className="section-kicker">02 / inheritance</p><h2 id="controls-title">Breeding controls</h2></div><Dna size={20} /></div>
            <p className="panel-intro">A lock captures the active Parent A’s current accepted value. Locked traits stay fixed in later generations.</p>
            {selectedChild && <p className="active-parent-note">Next Parent A: <strong>{selectedChild.label}</strong>. This starts a new branch; earlier generations stay saved.</p>}
            <div className="trait-controls">
              {GroupOrder.map((group) => {
                const locked = project.controls.locks[group] !== undefined;
                return <div className={`trait-control ${locked ? 'locked' : ''}`} key={group}>
                  <label htmlFor={`inherit-${group}`}>{GroupLabels[group]}</label>
                  <select id={`inherit-${group}`} value={project.controls.inheritance[group]} onChange={(event) => updateInheritance(group, event.target.value as 'A' | 'B' | 'mix')}>
                    <option value="A">Parent A</option><option value="B">Parent B</option><option value="mix">Mix</option>
                  </select>
                  <label className="lock-toggle"><input type="checkbox" checked={locked} onChange={(event) => toggleLock(group, event.target.checked)} /><span>{locked ? <LockKeyhole size={14} /> : <UnlockKeyhole size={14} />}</span><span className="visually-hidden">Lock {GroupLabels[group]} to active Parent A</span></label>
                </div>;
              })}
            </div>
            <label className="range-field">Mutation strength<select value={project.controls.mutation} onChange={(event) => editProject((current) => ({ ...current, controls: { ...current.controls, mutation: event.target.value as BreedingControls['mutation'] } }))}><option value="off">Off</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
            <label className="range-field">Generation seed<input value={seed} maxLength={100} onChange={(event) => setSeed(event.target.value)} aria-describedby="seed-help" /></label>
            <p id="seed-help" className="field-hint">The seed and engine version are saved with each generation.</p>
            <button className="button button-primary button-full breed-button" type="button" onClick={generateGeneration} disabled={!project.parents.every((parent) => parent.accepted)}><Dna size={17} /> {selectedChild ? 'Breed next generation' : 'Generate four offspring'}</button>
            <p className="zero-ai-note">Crossover, mutation, previews, history, and export run locally. This action makes zero AI requests.</p>
          </section>
        </aside>

        <section className="center-column" aria-labelledby="offspring-title">
          <div className="center-heading">
            <div><p className="section-kicker">03 / selection</p><h2 id="offspring-title">{latestGeneration ? `Generation ${latestGeneration.childIds.length ? project.children.find((child) => child.id === latestGeneration.childIds[0])?.generationNumber ?? project.generations.length : project.generations.length}` : 'The offspring'}</h2><p>{latestChildren.length ? `${latestChildren.length} distinct page${latestChildren.length === 1 ? '' : 's'} · shared content, different genomes` : 'Choose parent traits, then breed a first generation.'}</p></div>
            <div className="viewport-toggle" role="group" aria-label="Preview viewport">
              <button type="button" className={viewport === 'desktop' ? 'active' : ''} aria-pressed={viewport === 'desktop'} onClick={() => setViewport('desktop')}><Monitor size={15} /> Desktop</button>
              <button type="button" className={viewport === 'mobile' ? 'active' : ''} aria-pressed={viewport === 'mobile'} onClick={() => setViewport('mobile')}><Smartphone size={15} /> Mobile</button>
            </div>
          </div>
          {latestGeneration?.warnings.map((warning) => <p className="constraint-note" role="status" key={warning}>{warning}</p>)}
          {latestChildren.length ? (
            <div className={`offspring-grid ${viewport}`}>
              {latestChildren.map((child, index) => <OffspringCard key={child.id} child={child} content={project.content} index={index} selected={project.selectedChildId === child.id} viewport={viewport} onInspect={() => selectChild(child.id)} onSelect={() => selectChild(child.id)} />)}
            </div>
          ) : (
            <div className="empty-offspring">
              <div className="empty-orbit"><Dna size={28} /></div>
              <h3>Two parents, one shared brief</h3>
              <p>Accept both parent genomes to compare four locally bred pages. Your screenshots and content stay in this browser unless you explicitly request AI analysis.</p>
              <button className="button button-primary" type="button" onClick={generateGeneration} disabled={!project.parents.every((parent) => parent.accepted)}>Breed the first generation</button>
            </div>
          )}
          <SelectedChildPanel
            child={selectedChild}
            content={project.content}
            editDraft={selectedDraft}
            editing={editingSelected}
            onBeginEdit={beginEditSelected}
            onCancelEdit={() => { setEditingSelected(false); setSelectedDraft(null); }}
            onEdit={(genome) => setSelectedDraft(genome)}
            onSaveEdit={() => selectedDraft && saveRevision(selectedDraft, 'manual', 'Manual trait edits saved as a new immutable revision.')}
            providers={providers}
            providerId={providerId}
            modelId={modelId}
            refinementInstruction={refinementInstruction}
            onInstructionChange={setRefinementInstruction}
            onRefine={requestRefinement}
            refining={refining}
            proposal={proposal}
            onCancelRefine={() => refinementController.current?.abort()}
            onAcceptProposal={() => proposal && saveRevision(proposal.genome, 'ai-refinement', proposal.changeSummary)}
            onDismissProposal={() => setProposal(null)}
            onExport={downloadSelectedWebsite}
          />
        </section>

        <aside className="right-column">
          <section className="panel lineage-panel" aria-labelledby="lineage-title">
            <div className="panel-heading"><div><p className="section-kicker">04 / lineage</p><h2 id="lineage-title">Selected design</h2></div><History size={19} /></div>
            {selectedChild ? (
              <>
                <div className="selected-summary"><span className="selected-number">{String(selectedChild.generationNumber).padStart(2, '0')}</span><div><strong>{selectedChild.label}</strong><span>{selectedChild.revisionOf ? 'Manual or AI revision' : `Generation ${selectedChild.generationNumber}`}</span></div></div>
                <dl className="lineage-facts"><div><dt>Seed</dt><dd>{selectedChild.seed}</dd></div><div><dt>Parents</dt><dd>{selectedChild.parentIds.map((id) => project.children.find((child) => child.id === id)?.label ?? project.parents.find((parent) => parent.id === id)?.label ?? id).join(' + ')}</dd></div><div><dt>Engine</dt><dd>{project.generations.find((item) => item.id === selectedChild.generationId)?.engineVersion ?? 'manual revision'}</dd></div></dl>
                <div className="provenance-list"><h3>Trait origins</h3>{GroupOrder.map((group) => <p key={group}><span>{GroupLabels[group]}</span><strong>{selectedChild.provenanceByTrait[group].source}</strong>{selectedChild.provenanceByTrait[group].mutation && <small>{selectedChild.provenanceByTrait[group].mutation}</small>}</p>)}</div>
                {selectedChild.repairs.length > 0 && <div className="repair-list"><h3>Repairs</h3>{selectedChild.repairs.map((repair) => <p key={repair}>{repair}</p>)}</div>}
                {project.revisions.filter((revision) => revision.childId === selectedChild.id).map((revision) => <p className="revision-note" key={revision.id}>{revision.source === 'manual' ? 'Manual edit' : 'AI proposal'}: {revision.changes.join('; ')}</p>)}
                <button className="button button-outline button-full" type="button" onClick={() => downloadSelectedWebsite()}><ArrowDownToLine size={16} /> Export this child</button>
              </>
            ) : <div className="lineage-empty"><p>Select an offspring to inspect its parents, seed, mutations, and trait sources.</p></div>}
          </section>
          <section className="panel history-panel" aria-labelledby="history-title">
            <div className="panel-heading"><div><p className="section-kicker">05 / branches</p><h2 id="history-title">Generation history</h2></div><History size={19} /></div>
            {!project.generations.length ? <p className="history-empty">Your immutable generations will appear here.</p> : (
              <div className="history-list">
                {[...project.generations].reverse().map((generation) => <article className="history-generation" key={`${generation.id}-${generation.createdAt}`}>
                  <div className="history-generation-heading"><strong>Generation {project.children.find((child) => child.generationId === generation.id)?.generationNumber ?? '—'}</strong><span>{generation.childIds.length} children</span></div>
                  <p>Seed: {generation.seed}</p>
                  <div className="history-children">{generation.childIds.map((id, index) => {
                    const child = project.children.find((item) => item.id === id);
                    if (!child) return null;
                    return <button type="button" key={id} className={project.selectedChildId === id ? 'current' : ''} aria-label={`Select ${child.label} from generation history`} onClick={() => selectChild(id)}>{String(index + 1).padStart(2, '0')}</button>;
                  })}</div>
                </article>)}
              </div>
            )}
          </section>
          <section className="panel provider-panel" aria-labelledby="provider-title">
            <div className="panel-heading"><div><p className="section-kicker">Optional / AI</p><h2 id="provider-title">Provider setup</h2></div><Sparkles size={19} /></div>
            {providerAvailable ? <>
              <label className="range-field">Provider<select value={providerId} onChange={(event) => {
                const nextProviderId = event.target.value as ProviderOption['id'];
                const nextProvider = providers.find((item) => item.id === nextProviderId);
                setProviderId(nextProviderId);
                setModelId(nextProvider?.defaultModel ?? nextProvider?.models[0] ?? '');
              }}>{providers.map((item) => <option key={item.id} value={item.id}>{item.id === 'gemini' ? 'Gemini' : 'OpenRouter'}</option>)}</select></label>
              {selectedProvider && <label className="range-field">Model<select value={modelId} onChange={(event) => setModelId(event.target.value)}>{selectedProvider.models.map((model) => <option key={model} value={model}>{model}</option>)}</select></label>}
              <p className="field-hint">The selected provider and model apply to new analysis and refinement requests. Saved genomes stay local.</p>
            </> : <p className="provider-empty">No provider is configured. Set a server-side API key and model list to enable screenshot analysis and optional refinement. Sample mode and manual traits work without a paid service.</p>}
            {providerLabel && <p className="model-label">Selected model: {providerLabel}</p>}
            <details className="provider-help"><summary>How provider requests work</summary><p>Crossbreed sends the selected screenshot or refinement instruction only when you request it. Providers cannot write project state. You review every proposal before accepting it.</p></details>
          </section>
        </aside>
      </div>
      <footer className="app-footer"><span>Crossbreed stores projects and references in this browser.</span><button type="button" onClick={() => downloadBackup()}><Download size={14} /> Download project backup</button></footer>
    </main>
  );
}

function StartScreen(props: { recentProjects: ProjectSnapshot[]; notice: string; onStartNew: () => void; onStartSample: () => void; onRestore: () => void; onOpen: (project: ProjectSnapshot) => void; restoreInput: ReactNode }) {
  return <main className="start-screen">
    {props.restoreInput}
    <header className="start-header"><div className="brand-lockup"><span className="brand-stamp" aria-hidden="true">C</span><div><p className="app-name">Crossbreed</p><p className="app-tagline">Website design, evolved</p></div></div><button className="button button-quiet" onClick={props.onRestore} type="button"><FileUp size={16} /> Restore a backup</button></header>
    <section className="start-hero"><div className="start-copy"><p className="section-kicker">A visual breeding workspace</p><h1>Two references.<br /><em>Four new directions.</em></h1><p>Combine design traits, compare live pages, select a child, and evolve it again. Your accepted genomes, seeds, and history stay reviewable.</p><div className="start-actions"><button className="button button-primary" type="button" onClick={props.onStartSample}><Dna size={17} /> Open the sample project</button><button className="button button-outline" type="button" onClick={props.onStartNew}><Plus size={17} /> Start a new project</button></div><p className="start-note">Sample content is clearly labeled. You can upload screenshots and enter traits manually without an AI key.</p></div><div className="start-collage" aria-label="Illustration of two parents connected to four design variations"><div className="collage-parent parent-one">A <span>Parent</span></div><div className="collage-parent parent-two">B <span>Parent</span></div><div className="collage-line"></div><div className="collage-child child-one"></div><div className="collage-child child-two"></div><div className="collage-child child-three"></div><div className="collage-child child-four"></div><div className="collage-caption">compare → select → evolve</div></div></section>
    {props.notice && <p className="start-notice" role="status">{props.notice}</p>}
    {props.recentProjects.length > 0 && <section className="recent-projects"><div><p className="section-kicker">Saved in this browser</p><h2>Recent projects</h2></div><div className="recent-list">{props.recentProjects.slice(0, 5).map((item) => <button type="button" key={item.id} onClick={() => props.onOpen(item)}><span>{item.name}</span><small>{item.generations.length} generations · updated {new Date(item.updatedAt).toLocaleDateString()}</small><ArrowUpRight size={16} /></button>)}</div></section>}
    <footer className="app-footer"><span>Crossbreed uses local browser storage for projects and uploaded screenshots.</span><button type="button" onClick={props.onRestore}><FileUp size={14} /> Restore JSON backup</button></footer>
  </main>;
}

function ContentEditor({ project, onChange }: { project: ProjectSnapshot; onChange: (content: ContentBrief) => void }) {
  const content = project.content;
  const set = <K extends keyof ContentBrief>(key: K, value: ContentBrief[K]) => onChange({ ...content, [key]: value });
  return <div className="content-editor">
    <div className="content-grid">
      <label>Page title<input value={content.title} maxLength={64} onChange={(event) => set('title', event.target.value)} /></label>
      <label>Brand label<input value={content.brand} maxLength={42} onChange={(event) => set('brand', event.target.value)} /></label>
      <label className="wide-field">Page description<textarea value={content.description} maxLength={220} onChange={(event) => set('description', event.target.value)} /></label>
      <label>Hero headline<input value={content.headline} maxLength={120} onChange={(event) => set('headline', event.target.value)} /></label>
      <label>Hero description<textarea value={content.subhead} maxLength={260} onChange={(event) => set('subhead', event.target.value)} /></label>
      <label>Primary link label<input value={content.primaryCta} maxLength={32} onChange={(event) => set('primaryCta', event.target.value)} /></label>
      <label>Secondary link label<input value={content.secondaryCta} maxLength={32} onChange={(event) => set('secondaryCta', event.target.value)} /></label>
      <label>Features heading<input value={content.featuresHeading} maxLength={100} onChange={(event) => set('featuresHeading', event.target.value)} /></label>
      <label>Approach heading<input value={content.approachHeading} maxLength={100} onChange={(event) => set('approachHeading', event.target.value)} /></label>
      {content.features.map((feature, index) => <fieldset className="feature-edit" key={index}><legend>Feature {index + 1}</legend><label>Title<input value={feature.title} maxLength={60} onChange={(event) => set('features', content.features.map((entry, at) => at === index ? { ...entry, title: event.target.value } : entry))} /></label><label>Description<textarea value={feature.body} maxLength={180} onChange={(event) => set('features', content.features.map((entry, at) => at === index ? { ...entry, body: event.target.value } : entry))} /></label></fieldset>)}
      <label>Approach copy<textarea value={content.approachBody} maxLength={320} onChange={(event) => set('approachBody', event.target.value)} /></label>
      <label>Contact heading<input value={content.ctaHeading} maxLength={100} onChange={(event) => set('ctaHeading', event.target.value)} /></label>
      <label>Contact copy<textarea value={content.ctaBody} maxLength={220} onChange={(event) => set('ctaBody', event.target.value)} /></label>
      <label>Footer copy<input value={content.footerText} maxLength={120} onChange={(event) => set('footerText', event.target.value)} /></label>
      <fieldset className="feature-edit navigation-edit"><legend>Navigation labels</legend>{content.navItems.map((item, index) => <label key={item.target}>{item.target}<input value={item.label} maxLength={32} onChange={(event) => set('navItems', content.navItems.map((entry, at) => at === index ? { ...entry, label: event.target.value } : entry))} /></label>)}</fieldset>
    </div>
    <p className="field-hint">This same content fills every offspring and the exported page. Links stay within the generated page.</p>
  </div>;
}

function GenomeEditor({ genome, onChange }: { genome: Genome; onChange: (genome: Genome) => void }) {
  const set = (group: TraitGroup, key: string, value: string | number) => onChange(updateGenomeValue(genome, group, key, value));
  return <div className="genome-editor">
    <details open><summary>Layout</summary><div className="trait-editor-grid">
      <label>Content width<input type="number" min={720} max={1440} step={40} value={genome.layout.contentWidth} onChange={(event) => set('layout', 'contentWidth', Number(event.target.value))} /></label>
      <EnumField label="Header" value={genome.layout.headerVariant} values={['horizontal', 'centered']} onChange={(value) => set('layout', 'headerVariant', value)} />
      <EnumField label="Hero" value={genome.layout.heroVariant} values={['centered', 'split']} onChange={(value) => set('layout', 'heroVariant', value)} />
      <EnumField label="Features" value={genome.layout.featuresVariant} values={['grid', 'list']} onChange={(value) => set('layout', 'featuresVariant', value)} />
      <EnumField label="CTA" value={genome.layout.ctaVariant} values={['inline', 'panel']} onChange={(value) => set('layout', 'ctaVariant', value)} />
      <EnumField label="Footer" value={genome.layout.footerVariant} values={['compact', 'columns']} onChange={(value) => set('layout', 'footerVariant', value)} />
    </div></details>
    <details><summary>Typography</summary><div className="trait-editor-grid">
      <EnumField label="Font category" value={genome.typography.fontId} values={['system-sans', 'system-serif', 'system-mono']} onChange={(value) => set('typography', 'fontId', value)} />
      <label>Base size<input type="number" min={14} max={20} value={genome.typography.baseSize} onChange={(event) => set('typography', 'baseSize', Number(event.target.value))} /></label>
      <label>Heading ratio<input type="number" min={1.1} max={1.6} step={0.05} value={genome.typography.headingRatio} onChange={(event) => set('typography', 'headingRatio', Number(event.target.value))} /></label>
      <label>Line height<input type="number" min={1.2} max={1.8} step={0.05} value={genome.typography.lineHeight} onChange={(event) => set('typography', 'lineHeight', Number(event.target.value))} /></label>
      <EnumField label="Weight" value={genome.typography.weight} values={['regular', 'medium', 'bold']} onChange={(value) => set('typography', 'weight', value)} />
    </div></details>
    <details><summary>Palette</summary><div className="palette-editor">{(Object.keys(genome.palette) as Array<keyof Genome['palette']>).map((key) => <label key={key}><span>{key === 'mutedText' ? 'Muted text' : key === 'accentText' ? 'Accent text' : key}</span><input type="color" value={genome.palette[key]} onChange={(event) => set('palette', key, event.target.value.toUpperCase())} /><code>{genome.palette[key]}</code></label>)}</div></details>
    <details><summary>Spacing</summary><div className="trait-editor-grid">
      <EnumField label="Density" value={genome.spacing.density} values={['compact', 'balanced', 'airy']} onChange={(value) => set('spacing', 'density', value)} />
      <label>Section gap<input type="number" min={48} max={128} step={8} value={genome.spacing.sectionGap} onChange={(event) => set('spacing', 'sectionGap', Number(event.target.value))} /></label>
      <label>Section padding<input type="number" min={24} max={96} value={genome.spacing.sectionPadding} onChange={(event) => set('spacing', 'sectionPadding', Number(event.target.value))} /></label>
      <label>Component padding<input type="number" min={12} max={32} value={genome.spacing.componentPadding} onChange={(event) => set('spacing', 'componentPadding', Number(event.target.value))} /></label>
    </div></details>
    <details><summary>Components</summary><div className="trait-editor-grid">
      <EnumField label="Card" value={genome.components.cardVariant} values={['outlined', 'filled', 'minimal']} onChange={(value) => set('components', 'cardVariant', value)} />
      <EnumField label="Button" value={genome.components.buttonVariant} values={['solid', 'outline', 'pill']} onChange={(value) => set('components', 'buttonVariant', value)} />
      <label>Border width<input type="number" min={0} max={2} value={genome.components.borderWidth} onChange={(event) => set('components', 'borderWidth', Number(event.target.value))} /></label>
      <label>Radius<input type="number" min={0} max={32} value={genome.components.radius} onChange={(event) => set('components', 'radius', Number(event.target.value))} /></label>
      <EnumField label="Shadow" value={genome.components.shadow} values={['none', 'soft', 'hard']} onChange={(value) => set('components', 'shadow', value)} />
    </div></details>
  </div>;
}

function EnumField({ label, value, values, onChange }: { label: string; value: string; values: string[]; onChange: (value: string) => void }) {
  return <label>{label}<select value={value} onChange={(event) => onChange(event.target.value)}>{values.map((item) => <option key={item} value={item}>{item.replaceAll('-', ' ')}</option>)}</select></label>;
}

function GenomeValidation({ genome }: { genome: Genome }) {
  const result = GenomeSchema.safeParse(genome);
  if (result.success) return <p className="validation-ok"><Check size={14} /> Genome values and text contrast are valid.</p>;
  return <div className="validation-errors" role="alert"><strong>Correct these values before accepting:</strong>{result.error.issues.slice(0, 4).map((issue) => <p key={`${issue.path.join('.')}-${issue.message}`}>{issue.message}</p>)}</div>;
}

function OffspringCard({ child, content, index, selected, viewport, onInspect, onSelect }: { child: Child; content: ContentBrief; index: number; selected: boolean; viewport: 'desktop' | 'mobile'; onInspect: () => void; onSelect: () => void }) {
  return <article className={`offspring-card card-${index + 1} ${selected ? 'selected' : ''}`}>
    <div className="offspring-card-heading"><div><span className="offspring-index">0{index + 1} / G{child.generationNumber}</span><h3>{child.label}</h3></div>{selected && <span className="state-chip accepted">Selected</span>}</div>
    <div className={`offspring-frame ${viewport}`}><iframe title={`${child.label} live webpage preview`} sandbox="" srcDoc={renderPageDocument(content, child.genome)} loading="lazy" /></div>
    <div className="offspring-colors">{colorSwatches(child.genome).slice(0, 4).map((color, colorIndex) => <span key={`${color}-${colorIndex}`} style={{ backgroundColor: color }} />)}<span>{child.genome.typography.fontId.replace('system-', '')}</span></div>
    <p className="offspring-origin">{child.provenanceByTrait.layout.source} layout · {child.provenanceByTrait.typography.source} type · seed saved</p>
    <div className="offspring-actions"><button className="button button-small button-outline" type="button" onClick={onInspect}><Sparkles size={14} /> Inspect</button><button className={`button button-small ${selected ? 'button-selected' : ''}`} type="button" onClick={onSelect}>{selected ? <><Check size={14} /> Selected</> : 'Select child'}</button></div>
  </article>;
}

function SelectedChildPanel(props: {
  child: Child | null; content: ContentBrief; editDraft: Genome | null; editing: boolean; onBeginEdit: () => void; onCancelEdit: () => void; onEdit: (genome: Genome) => void; onSaveEdit: () => void;
  providers: ProviderOption[]; providerId: ProviderOption['id'] | ''; modelId: string; refinementInstruction: string; onInstructionChange: (value: string) => void; onRefine: () => void; refining: boolean; onCancelRefine: () => void; proposal: Proposal | null; onAcceptProposal: () => void; onDismissProposal: () => void; onExport: () => void;
}) {
  if (!props.child) return <section className="panel selected-detail empty-detail"><p className="section-kicker">Child detail</p><h3>Select an offspring to inspect or revise it.</h3><p>Choosing an earlier child in the history panel starts a new branch. Earlier generations stay intact.</p></section>;
  const validDraft = props.editDraft ? GenomeSchema.safeParse(props.editDraft).success : false;
  return <section className="panel selected-detail" aria-labelledby="selected-detail-title">
    <div className="panel-heading"><div><p className="section-kicker">Child detail / live preview</p><h2 id="selected-detail-title">{props.child.label}</h2></div><button className="button button-small button-outline" type="button" onClick={props.onExport}><Download size={14} /> Export React</button></div>
    <div className="detail-preview"><iframe title={`${props.child.label} selected live page`} sandbox="" srcDoc={renderPageDocument(props.content, props.child.genome)} loading="lazy" /></div>
    {!props.editing ? <div className="detail-actions"><button className="button button-outline" type="button" onClick={props.onBeginEdit}><Sparkles size={15} /> Edit traits</button></div> : <div className="revision-editor"><div className="review-heading"><div><p className="section-kicker">New immutable revision</p><h3>Edit the selected genome</h3></div><button className="icon-button" aria-label="Close editor" type="button" onClick={props.onCancelEdit}><X size={16} /></button></div><GenomeEditor genome={props.editDraft ?? props.child.genome} onChange={props.onEdit} /><GenomeValidation genome={props.editDraft ?? props.child.genome} /><div className="detail-actions"><button type="button" className="button button-outline" onClick={props.onCancelEdit}>Cancel</button><button type="button" className="button button-primary" disabled={!validDraft} onClick={props.onSaveEdit}><Check size={15} /> Save revision</button></div></div>}
    <div className="refinement-box"><div className="review-heading"><div><p className="section-kicker">Optional AI refinement</p><h3>Describe one design change</h3></div><Sparkles size={18} /></div><textarea aria-label="AI refinement instruction" value={props.refinementInstruction} maxLength={500} placeholder="For example: make the feature list more compact and keep the selected palette." onChange={(event) => props.onInstructionChange(event.target.value)} />
      <div className="detail-actions">{props.refining ? <button type="button" className="button button-outline" onClick={props.onCancelRefine}>Cancel request</button> : <button type="button" className="button button-outline" disabled={!props.providers.length || !props.providerId || !props.modelId || props.refinementInstruction.trim().length < 5} onClick={props.onRefine}><Sparkles size={15} /> Propose changes</button>}<span className="field-hint">One provider request. Locked traits are checked again before a proposal is shown.</span></div>
      {props.proposal && <div className="proposal-card"><p><strong>Proposal from {props.proposal.providerId} · {props.proposal.model}</strong></p><p>{props.proposal.changeSummary}</p><GenomeValidation genome={props.proposal.genome} /><div className="detail-actions"><button className="button button-outline" type="button" onClick={props.onDismissProposal}>Discard</button><button className="button button-primary" type="button" onClick={props.onAcceptProposal}><Check size={15} /> Accept as revision</button></div></div>}
    </div>
  </section>;
}

