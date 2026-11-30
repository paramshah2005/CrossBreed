import { useCallback, useEffect, useMemo, useRef, useState, useId, type ChangeEvent, type ReactNode } from 'react';
import {
  ArrowDownToLine, ArrowUpRight, Check, ChevronDown, Dna, Download, FileUp,
  History, LockKeyhole, Monitor, Plus, Smartphone, Sparkles,
  Trash2, UnlockKeyhole, Upload, X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { analyzeScreenshot, captureReference, getProviderOptions, refineScreenshot, ApiError, type ProviderOption } from '../api/client.js';
import { breedGeneration } from '../breeding/engine.js';
import {
  AnalysisRecordSchema, BreedingControlsSchema, ChildSchema, GenomeSchema, GroupLabels, GroupOrder,
  ProjectBackupSchema, SCHEMA_VERSION,
  type AnalysisOutput, type BreedingControls, type Child, type ContentBrief,
  type Genome, type ProjectSnapshot, type TraitGroup,
} from '../domain/schema.js';
import { createSampleProject, defaultControls, sampleContent, sampleGenomeA, sampleGenomeB } from '../domain/samples.js';
import { createWebsiteArchive } from '../export/website.js';
import { listProjects, removeProject, saveProject } from '../persistence/index.js';
import { renderPageDocument } from '../rendering/PageRenderer.js';
import '@fontsource/orbitron/600.css';
import '@fontsource/orbitron/700.css';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import './styles.css';
import './redesign.css';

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
  const [referenceModes, setReferenceModes] = useState<('image' | 'url')[]>(['image', 'image']);
  const [referenceUrls, setReferenceUrls] = useState(['', '']);
  const [capturingIndex, setCapturingIndex] = useState<number | null>(null);
  const [analysisError, setAnalysisError] = useState<{ index: number; message: string } | null>(null);
  const [analyzingIndex, setAnalyzingIndex] = useState<number | null>(null);
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [workspaceTab, setWorkspaceTab] = useState<'references' | 'designs' | 'settings'>('references');
  const [seed, setSeed] = useState('fieldnotes-first-cross');
  const [selectedDraft, setSelectedDraft] = useState<Genome | null>(null);
  const [editingSelected, setEditingSelected] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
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
      // Only restore a project when the URL points at one. Opening the root
      // shows the start screen with recent projects instead of auto-resuming.
      const projectId = window.location.pathname.match(/^\/projects\/([^/]+)\/?$/)?.[1];
      const requested = projectId ? saved.find((item) => item.id === decodeURIComponent(projectId)) : undefined;
      if (requested) {
        setProject(requested);
        setSeed(`generation-${requested.generations.length + 1}`);
        setNotice('Your project is open.');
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
    setWorkspaceTab('references');
    setDetailOpen(false);
    navigate(`/projects/${sample.id}`);
    setReview(null);
    setSeed('fieldnotes-first-cross');
    setNotice('Your sample project is ready. Both references are already reviewed.');
  };

  const startNew = () => {
    const created = createEmptyProject();
    setProject(created);
    setWorkspaceTab('references');
    setDetailOpen(false);
    navigate(`/projects/${created.id}`);
    setReview(null);
    setSeed(`generation-${crypto.randomUUID().slice(0, 8)}`);
    setNotice('Your project is ready. Add two references to get started.');
  };

  const openRecent = (snapshot: ProjectSnapshot) => {
    setProject(snapshot);
    setWorkspaceTab(snapshot.generations.length ? 'designs' : 'references');
    setDetailOpen(false);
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
    setNotice('Your project backup is downloading.');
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
      setNotice('Your project is deleted from this browser.');
      setReview(null);
    } catch {
      setNotice('We can’t delete this project. Download a backup and try again.');
    }
  };

  const uploadParent = async (index: number, file?: File, sourceUrl?: string) => {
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
      if (!context) throw new Error('This browser can’t prepare the image. Try another browser.');
      context.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      let prepared = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
      if (!prepared || prepared.type !== 'image/webp') prepared = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      if (prepared?.type !== 'image/jpeg' && prepared?.type !== 'image/webp') throw new Error('This browser could not prepare a supported WebP or JPEG screenshot.');
      if (!prepared || prepared.size > 8 * 1024 * 1024) throw new Error('The prepared screenshot is still too large. Resize it and try again.');
      const dataUrl = await readAsDataUrl(prepared);
      const digest = await crypto.subtle.digest('SHA-256', await prepared.arrayBuffer());
      const imageHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const image = { schemaVersion: SCHEMA_VERSION, fileName: file.name.slice(0, 180), mimeType: prepared.type as 'image/webp' | 'image/jpeg', dataUrl, imageHash, width, height, sourceLabel: sourceUrl ? `Website: ${sourceUrl.slice(0, 110)}` : `Uploaded screenshot, ${width} × ${height}` };
      editProject((current) => {
        const parents = [...current.parents] as ProjectSnapshot['parents'];
        parents[index] = { schemaVersion: SCHEMA_VERSION, id: uniqueId(`upload-parent-${index + 1}`), label: `Parent ${index === 0 ? 'A' : 'B'} · ${file.name.slice(0, 30)}`, kind: 'upload', accepted: false, genome: current.parents[index].genome, image };
        return { ...current, parents };
      });
      setReview({ index, genome: clone(project.parents[index].genome), mode: 'manual' });
      setNotice(`Reference ${index === 0 ? 'A' : 'B'} is saved. Review its styles or use AI to analyze it.`);
    } catch (error) {
      setAnalysisError({ index, message: error instanceof Error ? error.message : 'We can’t open this image. Choose another file.' });
    }
  };

  const captureParent = async (index: number) => {
    try {
      const url = new URL(referenceUrls[index].trim());
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Enter a public HTTP or HTTPS URL.');
      setAnalysisError(null);
      setCapturingIndex(index);
      const blob = await captureReference(url.href);
      await uploadParent(index, new File([blob], `${url.hostname}.png`, { type: 'image/png' }), url.href);
    } catch (error) {
      setAnalysisError({ index, message: error instanceof Error ? error.message : 'Could not capture this website.' });
    } finally { setCapturingIndex(null); }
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
      setNotice(`${providerId === 'gemini' ? 'Gemini' : 'OpenRouter'} suggests these styles. Review them before continuing.`);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') setNotice('Analysis stopped. Your reference is still here.');
      else {
        const message = error instanceof ApiError ? `${error.message}${error.retryAfterSeconds ? ` Try again in about ${error.retryAfterSeconds} seconds.` : ''}` : error instanceof Error ? error.message : 'Analysis didn’t work. Review the styles yourself or try again.';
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
      setNotice(`Fix the styles before continuing: ${parsed.error.issues[0]?.message ?? 'Invalid trait values.'}`);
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
    setNotice(`Reference ${review.index === 0 ? 'A' : 'B'} is ready. You can edit its styles anytime.`);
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
      setNotice('Review and accept both references before creating designs.');
      return;
    }
    if (!seed.trim()) {
      setNotice('Enter a seed so you can recreate these designs later.');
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
        label: `Design ${String(index + 1).padStart(2, '0')}`,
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
      setWorkspaceTab('designs');
      setNotice(result.warnings[0] ?? `Your ${children.length} designs are ready to compare.`);
      setEditingSelected(false);
      setSelectedDraft(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'We can’t create these designs. Check your locked styles and try again.');
    }
  };

  const setChildSelection = (childId: string | null) => {
    if (project?.selectedChildId === childId) return;
    refinementController.current?.abort();
    refinementController.current = null;
    setRefining(false);
    editProject((current) => ({ ...current, selectedChildId: childId }));
    setEditingSelected(false);
    setSelectedDraft(null);
    setProposal(null);
    setDetailOpen(false);
    setNotice(childId ? 'Design selected. Create another generation to build on it.' : 'Selection cleared. The next generation uses your original references.');
  };

  const selectChild = (childId: string) => setChildSelection(childId);
  const toggleChild = (childId: string) => setChildSelection(project?.selectedChildId === childId ? null : childId);
  const inspectChild = (childId: string) => {
    selectChild(childId);
    setDetailOpen(true);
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
      setNotice(`Fix this before saving: ${parsed.error.issues[0]?.message ?? 'Unsupported trait value.'}`);
      return;
    }
    const lockedChange = GroupOrder.find((group) => project.controls.locks[group] !== undefined && JSON.stringify(project.controls.locks[group]) !== JSON.stringify(parsed.data[group]));
    if (lockedChange) {
      setNotice(`Unlock ${GroupLabels[lockedChange]} before revising it. Locked styles stay unchanged until you unlock them.`);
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
    setNotice(source === 'manual' ? 'Your new version is saved. The original stays in your history.' : 'Your new version is saved. The original stays in your history.');
  };

  const requestRefinement = async () => {
    if (!selectedChild || !providerId || !modelId || !refinementInstruction.trim()) return;
    const controller = new AbortController();
    refinementController.current = controller;
    setRefining(true);
    setProposal(null);
    try {
      const result = await refineScreenshot({ providerId, model: modelId, genome: selectedChild.genome, locks: project?.controls.locks ?? {}, instruction: refinementInstruction, signal: controller.signal });
      if (controller.signal.aborted) return;
      setProposal(result);
      setNotice('Review the AI suggestion, then apply it if you like it.');
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Refinement failed. The selected child was not changed.';
      setNotice(message);
    } finally {
      if (refinementController.current === controller) {
        refinementController.current = null;
        setRefining(false);
      }
    }
  };

  const downloadSelectedWebsite = async () => {
    if (!selectedChild || !project) {
      setNotice('Select a design before exporting it.');
      return;
    }
    try {
      const blob = await createWebsiteArchive(selectedChild, project.content);
      saveBlob(blob, `crossbreed-${selectedChild.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.zip`);
      setNotice('Your React project is downloading.');
    } catch {
      setNotice('The export failed. Try again.');
    }
  };

  if (booting) return <main className="boot-screen"><div className="boot-mark">C</div><p>Opening your projects…</p></main>;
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
          <img className="brand-stamp" src="/crossbreed-logo.png" alt="" />
          <div><p className="app-name">Crossbreed</p><p className="app-tagline">Make a website your way</p></div>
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
        <div><h1>Build your <em>website.</em></h1></div>
        <div className="intro-copy"><div className="save-state" aria-live="polite">{saving ? 'Saving to this browser…' : storageError ? 'Local save needs attention' : 'Saved in this browser'}</div></div>
      </section>

      {notice && <div className="notice" role="status"><span>{notice}</span><button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={15} /></button></div>}
      {storageError && <div className="recovery-card" role="alert"><p>Crossbreed could not save this change to IndexedDB: {storageError}</p><button className="button button-small" type="button" onClick={() => downloadBackup(project)}>Download a backup</button></div>}

      <details className="content-details">
        <summary><span>Page content</span><span className="summary-note">Edit the copy used in every design</span><ChevronDown size={16} /></summary>
        <ContentEditor project={project} onChange={(content) => editProject((current) => ({ ...current, content }))} />
      </details>

      <nav className="workspace-tabs" aria-label="Workspace sections">{(['references', 'designs', 'settings'] as const).map((tab) => <button key={tab} type="button" className={workspaceTab === tab ? 'active' : ''} aria-pressed={workspaceTab === tab} onClick={() => setWorkspaceTab(tab)}>{tab === 'references' ? 'References' : tab === 'designs' ? 'Designs' : 'Settings'}</button>)}</nav>
      <div className={`workspace-grid workspace-${workspaceTab}`}>
        <aside className="left-column">
          <section className="panel parents-panel" aria-labelledby="parents-title">
            <div className="panel-heading"><div><p className="section-kicker">01 / references</p><h2 id="parents-title">Choose two references</h2></div><span className="reference-progress">{project.parents.filter((parent) => parent.accepted).length} / 2 ready</span></div>
            <p className="panel-intro">Add two websites or images, then review their styles.</p>
            <div className="parent-stack">
              {project.parents.map((parent, index) => (
                <article className={`parent-card ${parent.accepted ? 'is-accepted' : 'needs-review'}`} key={parent.id}>
                  <div className="parent-card-top"><div><span className="parent-index">Reference {index === 0 ? 'A' : 'B'}</span><h3>{parent.image ? parent.image.fileName : parent.kind === 'sample' ? 'Sample reference' : 'Add a reference'}</h3></div><span className={`state-chip ${parent.accepted ? 'accepted' : 'pending'}`}>{parent.accepted ? 'Accepted' : 'Needs review'}</span></div>
                  {parent.image ? (
                    <div className="reference-image"><img src={parent.image.dataUrl} alt={`${parent.label} screenshot preview`} /><span>Visible area only</span></div>
                  ) : parent.kind === 'sample' || parent.kind === 'child' ? (
                    <div className="sample-reference" aria-label="Parent color palette preview">
                      <div className="swatch-row">{colorSwatches(parent.genome).map((color, swatchIndex) => <span key={`${color}-${swatchIndex}`} style={{ backgroundColor: color }} />)}</div>
                      <p>{parent.kind === 'sample' ? 'Sample palette' : 'Design palette'}</p>
                    </div>
                  ) : <div className="reference-placeholder"><Plus size={17} /><span>Image or website</span></div>}
                  <div className="parent-facts"><span>{parent.kind === 'sample' ? 'Sample data' : parent.kind === 'child' ? `Generation ${project.children.find((child) => child.id === parent.id)?.generationNumber ?? 1}` : parent.image ? `${parent.image.width} × ${parent.image.height}` : 'Reference needed'}</span><span>{parent.genome.typography.fontId.replace('system-', '')} / {parent.genome.layout.heroVariant} hero</span></div>
                  <div className="reference-tabs" role="group" aria-label={`Parent ${index === 0 ? 'A' : 'B'} reference type`}>
                    {(['image', 'url'] as const).map((mode) => <button type="button" key={mode} className={referenceModes[index] === mode ? 'active' : ''} aria-pressed={referenceModes[index] === mode} onClick={() => setReferenceModes((current) => current.map((item, i) => i === index ? mode : item))}>{mode === 'image' ? 'Image' : 'Website URL'}</button>)}
                  </div>
                  {referenceModes[index] === 'image' ? <label className="button button-outline upload-button"><Upload size={15} /> {parent.image ? 'Replace image' : 'Upload image'}<input type="file" aria-label={`Upload image for reference ${index === 0 ? 'A' : 'B'}`} accept="image/png,image/jpeg,image/webp" onChange={(event) => { void uploadParent(index, event.target.files?.[0]); event.target.value = ''; }} /></label> : <form className="url-form" onSubmit={(event) => { event.preventDefault(); void captureParent(index); }}><label className="visually-hidden" htmlFor={`reference-url-${index}`}>Website URL for reference {index === 0 ? 'A' : 'B'}</label><input id={`reference-url-${index}`} type="url" placeholder="https://example.com" required value={referenceUrls[index]} onChange={(event) => setReferenceUrls((current) => current.map((item, i) => i === index ? event.target.value : item))} /><button className="button button-outline" disabled={capturingIndex !== null} type="submit">{capturingIndex === index ? 'Loading…' : 'Capture'}</button></form>}
                  {parent.image && <p className="crop-note">{parent.image.sourceLabel.startsWith('Website:') ? parent.image.sourceLabel : 'Visible area only'}</p>}
                  {parent.analysis && <details className="accepted-analysis"><summary>Style details · {parent.analysis.providerId === 'manual' ? 'manual entry' : parent.analysis.providerId}</summary><p>Model: {parent.analysis.model} · prompt {parent.analysis.promptVersion}</p>{parent.analysis.userCorrections.length > 0 && <p>Corrections: {parent.analysis.userCorrections.join(', ')}</p>}{GroupOrder.map((group) => <p key={group}><strong>{GroupLabels[group]} · {Math.round(parent.analysis?.confidenceByGroup[group] ?? 0)}%</strong> {parent.analysis?.evidenceByGroup[group]}</p>)}{parent.analysis.approximations.map((item) => <p key={item}>Approximation: {item}</p>)}</details>}
                  <div className="parent-actions">
                    <button className="button button-small" type="button" onClick={() => openManualReview(index)}><Sparkles size={14} /> Review style</button>
                    {parent.image && providerAvailable && (
                      analyzingIndex === index
                        ? <button className="button button-small button-cancel" type="button" onClick={() => analysisController.current?.abort()}><X size={14} /> Cancel analysis</button>
                        : <button className="button button-small" type="button" onClick={() => analyzeParent(index)}><ArrowUpRight size={14} /> Analyze with AI</button>
                    )}
                  </div>
                  {!providerAvailable && parent.image && <p className="provider-empty">Configure an AI provider to analyze, or review traits manually.</p>}
                  {analyzingIndex === index && <p className="busy-line" role="status">Sending this screenshot to {providerId === 'gemini' ? 'Gemini' : 'OpenRouter'}…</p>}
                  {analysisError?.index === index && <p className="inline-error" role="alert">{analysisError.message}</p>}

                </article>
              ))}
            </div>
            {review && (
              <div className="review-box" aria-label={`Review reference ${review.index === 0 ? 'A' : 'B'}`}>
                <div className="review-heading"><div><p className="section-kicker">{review.mode === 'analysis' ? `Analysis proposal · ${review.analysis?.providerId}` : `Reference ${review.index === 0 ? 'A' : 'B'} · review`}</p><h4>{review.mode === 'analysis' ? 'Check the suggested styles' : 'Set the styles'}</h4></div><button className="icon-button" type="button" aria-label="Close trait review" onClick={() => setReview(null)}><X size={16} /></button></div>
                {review.analysis && <div className="evidence-list">{GroupOrder.map((group) => <p key={group}><strong>{GroupLabels[group]} · {Math.round((review.analysis?.confidenceByGroup[group] ?? 0) * 100)}%</strong> {review.analysis?.evidenceByGroup[group]}</p>)}{review.analysis.approximations.map((line) => <p key={line} className="approximation">Approximation: {line}</p>)}</div>}
                <GenomeEditor genome={review.genome} onChange={(genome) => setReview((current) => current ? { ...current, genome } : current)} />
                <GenomeValidation genome={review.genome} />
                <button className="button button-primary button-full" type="button" onClick={acceptReview} disabled={!GenomeSchema.safeParse(review.genome).success}><Check size={16} /> Accept reference {review.index === 0 ? 'A' : 'B'}</button>
              </div>
            )}
          </section>

          <section className="panel controls-panel" aria-labelledby="controls-title">
            <div className="panel-heading"><div><p className="section-kicker">02 / mix</p><h2 id="controls-title">Mix settings</h2></div><Dna size={20} /></div>
            <details className="advanced-controls"><summary>Choose what to mix <ChevronDown size={15} /></summary>
            <p className="panel-intro">Choose which styles to use, or lock a style to keep it.</p>
            {selectedChild && <p className="active-parent-note">Next reference A: <strong>{selectedChild.label}</strong>. Your earlier designs stay saved.</p>}
            <div className="trait-controls">
              {GroupOrder.map((group) => {
                const locked = project.controls.locks[group] !== undefined;
                return <div className={`trait-control ${locked ? 'locked' : ''}`} key={group}>
                  <label htmlFor={`inherit-${group}`}>{GroupLabels[group]}</label>
                  <select id={`inherit-${group}`} value={project.controls.inheritance[group]} onChange={(event) => updateInheritance(group, event.target.value as 'A' | 'B' | 'mix')}>
                    <option value="A">Reference A</option><option value="B">Reference B</option><option value="mix">Mix</option>
                  </select>
                  <label className="lock-toggle"><input type="checkbox" checked={locked} onChange={(event) => toggleLock(group, event.target.checked)} /><span>{locked ? <LockKeyhole size={14} /> : <UnlockKeyhole size={14} />}</span><span className="visually-hidden">Keep {GroupLabels[group]} from reference A</span></label>
                </div>;
              })}
            </div>
            <label className="range-field">Variation<select value={project.controls.mutation} onChange={(event) => editProject((current) => ({ ...current, controls: { ...current.controls, mutation: event.target.value as BreedingControls['mutation'] } }))}><option value="off">Off</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
            <label className="range-field">Generation seed<input value={seed} maxLength={100} onChange={(event) => setSeed(event.target.value)} aria-describedby="seed-help" /></label><span id="seed-help" className="visually-hidden">The seed is saved with each generation and can be reused to reproduce it.</span>
            </details>
            <button className="button button-primary button-full breed-button" type="button" onClick={generateGeneration} disabled={!project.parents.every((parent) => parent.accepted)}><Dna size={17} /> {selectedChild ? 'Create next generation' : 'Create four designs'}</button>

          </section>
        </aside>

        <section className="center-column" aria-labelledby="offspring-title">
          <div className="center-heading">
            <div><p className="section-kicker">03 / selection</p><h2 id="offspring-title">{latestGeneration ? `Generation ${latestGeneration.childIds.length ? project.children.find((child) => child.id === latestGeneration.childIds[0])?.generationNumber ?? project.generations.length : project.generations.length}` : 'Your designs'}</h2><p>{latestChildren.length ? `${latestChildren.length} design${latestChildren.length === 1 ? '' : 's'} · same content, different styles` : 'Review both references, then create your designs.'}</p></div>
            <div className="viewport-toggle" role="group" aria-label="Preview viewport">
              <button type="button" className={viewport === 'desktop' ? 'active' : ''} aria-pressed={viewport === 'desktop'} onClick={() => setViewport('desktop')}><Monitor size={15} /> Desktop</button>
              <button type="button" className={viewport === 'mobile' ? 'active' : ''} aria-pressed={viewport === 'mobile'} onClick={() => setViewport('mobile')}><Smartphone size={15} /> Mobile</button>
            </div>
          </div>
          {latestGeneration?.warnings.map((warning) => <p className="constraint-note" role="status" key={warning}>{warning}</p>)}
          {latestChildren.length ? (
            <div className={`offspring-grid ${viewport}`}>
              {latestChildren.map((child, index) => <OffspringCard key={child.id} child={child} content={project.content} index={index} selected={project.selectedChildId === child.id} viewport={viewport} onInspect={() => inspectChild(child.id)} onSelect={() => toggleChild(child.id)} />)}
            </div>
          ) : (
            <div className="empty-offspring">
              <div className="empty-art" aria-hidden="true"><div className="empty-art-ring ring-one"></div><div className="empty-art-ring ring-two"></div><span className="empty-art-dot dot-one"></span><span className="empty-art-dot dot-two"></span><div className="empty-orbit"><Sparkles size={25} /></div></div>
              <h3>Your designs appear here.</h3>
              <p>Add two references and review their styles to get started.</p>
            </div>
          )}
          {selectedChild && <details open={detailOpen} onToggle={(event) => setDetailOpen(event.currentTarget.open)} className="selected-detail-disclosure"><summary>View and edit your selection <ChevronDown size={16} /></summary><SelectedChildPanel
            child={selectedChild}
            content={project.content}
            editDraft={selectedDraft}
            editing={editingSelected}
            onBeginEdit={beginEditSelected}
            onCancelEdit={() => { setEditingSelected(false); setSelectedDraft(null); }}
            onEdit={(genome) => setSelectedDraft(genome)}
            onSaveEdit={() => selectedDraft && saveRevision(selectedDraft, 'manual', 'Style edits saved as a new version.')}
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
          /></details>}
        </section>

        <aside className="right-column">
          <section className="panel lineage-panel" aria-labelledby="lineage-title">
            <details className="utility-details"><summary><div className="panel-heading"><div><p className="section-kicker">04 / details</p><h2 id="lineage-title">Selected design</h2></div><History size={19} /></div><ChevronDown size={16} /></summary>

            {selectedChild ? (
              <>
                <div className="selected-summary"><span className="selected-number">{String(selectedChild.generationNumber).padStart(2, '0')}</span><div><strong>{selectedChild.label}</strong><span>{selectedChild.revisionOf ? 'Edited version' : `Generation ${selectedChild.generationNumber}`}</span></div></div>
                <dl className="lineage-facts"><div><dt>Seed</dt><dd>{selectedChild.seed}</dd></div><div><dt>References</dt><dd>{selectedChild.parentIds.map((id) => project.children.find((child) => child.id === id)?.label ?? project.parents.find((parent) => parent.id === id)?.label ?? id).join(' + ')}</dd></div><div><dt>Engine</dt><dd>{project.generations.find((item) => item.id === selectedChild.generationId)?.engineVersion ?? 'manual edit'}</dd></div></dl>
                <div className="provenance-list"><h3>Where styles come from</h3>{GroupOrder.map((group) => <p key={group}><span>{GroupLabels[group]}</span><strong>{selectedChild.provenanceByTrait[group].source.replace('parent A', 'reference A').replace('parent B', 'reference B')}</strong>{selectedChild.provenanceByTrait[group].mutation && <small>{selectedChild.provenanceByTrait[group].mutation}</small>}</p>)}</div>
                {selectedChild.repairs.length > 0 && <div className="repair-list"><h3>Repairs</h3>{selectedChild.repairs.map((repair) => <p key={repair}>{repair}</p>)}</div>}
                {project.revisions.filter((revision) => revision.childId === selectedChild.id).map((revision) => <p className="revision-note" key={revision.id}>{revision.source === 'manual' ? 'Manual edit' : 'AI suggestion'}: {revision.changes.join('; ')}</p>)}
                <button className="button button-outline button-full" type="button" onClick={() => downloadSelectedWebsite()}><ArrowDownToLine size={16} /> Export this design</button>
              </>
            ) : <div className="lineage-empty"><p>Select a design to see where its styles come from.</p></div>}
            </details>
          </section>
          <section className="panel history-panel" aria-labelledby="history-title">
            <details className="utility-details"><summary><div className="panel-heading"><div><p className="section-kicker">05 / history</p><h2 id="history-title">Generation history</h2></div><History size={19} /></div><ChevronDown size={16} /></summary>

            {!project.generations.length ? <p className="history-empty">Your previous designs appear here.</p> : (
              <div className="history-list">
                {[...project.generations].reverse().map((generation) => <article className="history-generation" key={`${generation.id}-${generation.createdAt}`}>
                  <div className="history-generation-heading"><strong>Generation {project.children.find((child) => child.generationId === generation.id)?.generationNumber ?? '—'}</strong><span>{generation.childIds.length} designs</span></div>
                  <p>Seed: {generation.seed}</p>
                  <div className="history-children">{generation.childIds.map((id, index) => {
                    const child = project.children.find((item) => item.id === id);
                    if (!child) return null;
                    return <button type="button" key={id} className={project.selectedChildId === id ? 'current' : ''} aria-label={`Select ${child.label} from generation history`} onClick={() => selectChild(id)}>{String(index + 1).padStart(2, '0')}</button>;
                  })}</div>
                </article>)}
              </div>
            )}
            </details>
          </section>
          <section className="panel provider-panel" aria-labelledby="provider-title">
            <details className="utility-details"><summary><div className="panel-heading"><div><p className="section-kicker">Optional / AI</p><h2 id="provider-title">Provider setup</h2></div><Sparkles size={19} /></div><ChevronDown size={16} /></summary>

            {providerAvailable ? <>
              <label className="range-field">Provider<select value={providerId} onChange={(event) => {
                const nextProviderId = event.target.value as ProviderOption['id'];
                const nextProvider = providers.find((item) => item.id === nextProviderId);
                setProviderId(nextProviderId);
                setModelId(nextProvider?.defaultModel ?? nextProvider?.models[0] ?? '');
              }}>{providers.map((item) => <option key={item.id} value={item.id}>{item.id === 'gemini' ? 'Gemini' : 'OpenRouter'}</option>)}</select></label>
              {selectedProvider && <label className="range-field">Model<select value={modelId} onChange={(event) => setModelId(event.target.value)}>{selectedProvider.models.map((model) => <option key={model} value={model}>{model}</option>)}</select></label>}
              <p className="field-hint">This provider and model handle new AI requests.</p>
            </> : <p className="provider-empty">Add a server-side API key and model to enable AI analysis.</p>}
            {providerLabel && <p className="model-label">Selected model: {providerLabel}</p>}
            <details className="provider-help"><summary>About AI requests</summary><p>We send your screenshot or instruction only when you ask. You review each suggestion before applying it.</p></details>
            </details>
          </section>
        </aside>
      </div>
      <footer className="app-footer"><span>Your projects and references stay in this browser.</span><button type="button" onClick={() => downloadBackup()}><Download size={14} /> Download project backup</button></footer>
    </main>
  );
}

function StartScreen(props: { recentProjects: ProjectSnapshot[]; notice: string; onStartNew: () => void; onStartSample: () => void; onRestore: () => void; onOpen: (project: ProjectSnapshot) => void; restoreInput: ReactNode }) {
  return <main className="start-screen">
    {props.restoreInput}
    <header className="start-header"><div className="brand-lockup"><img className="brand-stamp" src="/crossbreed-logo.png" alt="" /><div><p className="app-name">Crossbreed</p><p className="app-tagline">Make a website your way</p></div></div><button className="button button-quiet" onClick={props.onRestore} type="button"><FileUp size={16} /> Restore a backup</button></header>
    <section className="start-hero"><div className="start-copy"><p className="section-kicker">BUILD SOMETHING YOURS</p><h1>Mix ideas.<br /><em>Make a website.</em></h1><p>Mix and match features from two websites or images to create a design you love.</p><div className="start-actions"><button className="button button-primary" type="button" onClick={props.onStartNew}>Start creating <ArrowUpRight size={17} /></button><button className="button button-outline" type="button" onClick={props.onStartSample}><Dna size={17} /> Try a sample</button></div><p className="start-note">Start with a URL, an image, or a sample.</p></div><div className="start-collage" aria-label="Illustration of two references becoming four designs"><div className="collage-glow"></div><div className="collage-window"><div className="collage-window-bar"><span></span><span></span><span></span><small>YOUR CREATIVE WORKSPACE</small></div><div className="collage-content"><div className="collage-label">YOUR REFERENCES <span>01 — 02</span></div><div className="collage-inputs"><div className="collage-input input-a"><i></i><b>Reference A</b><small>Editorial &amp; bold</small></div><div className="collage-plus">+</div><div className="collage-input input-b"><i></i><b>Reference B</b><small>Soft &amp; minimal</small></div></div><div className="collage-divider"><span>YOUR DESIGNS</span><Sparkles size={14}/></div><div className="collage-outputs"><div></div><div></div><div></div><div></div></div><div className="collage-bottom"><span>Four designs to compare</span><b>Pick your favorite ↗</b></div></div></div><div className="collage-badge"><Sparkles size={15}/> Mix & match</div></div></section>
    {props.notice && <p className="start-notice" role="status">{props.notice}</p>}
    {props.recentProjects.length > 0 && <section className="recent-projects"><div><p className="section-kicker">Saved in this browser</p><h2>Recent projects</h2></div><div className="recent-list">{props.recentProjects.slice(0, 5).map((item) => <button type="button" key={item.id} onClick={() => props.onOpen(item)}><span>{item.name}</span><small>{item.generations.length} generations · updated {new Date(item.updatedAt).toLocaleDateString()}</small><ArrowUpRight size={16} /></button>)}</div></section>}
    <footer className="app-footer"><span>Your projects and references stay in this browser.</span><button type="button" onClick={props.onRestore}><FileUp size={14} /> Restore JSON backup</button></footer>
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
    <p className="field-hint">This content appears in every design and in your export.</p>
  </div>;
}

function GenomeEditor({ genome, onChange }: { genome: Genome; onChange: (genome: Genome) => void }) {
  const editorGroup = useId();
  const set = (group: TraitGroup, key: string, value: string | number) => onChange(updateGenomeValue(genome, group, key, value));
  return <div className="genome-editor">
    <details name={editorGroup} open><summary>Layout</summary><div className="trait-editor-grid">
      <label>Content width<input type="number" min={720} max={1440} step={40} value={genome.layout.contentWidth} onChange={(event) => set('layout', 'contentWidth', Number(event.target.value))} /></label>
      <EnumField label="Header" value={genome.layout.headerVariant} values={['horizontal', 'centered']} onChange={(value) => set('layout', 'headerVariant', value)} />
      <EnumField label="Hero" value={genome.layout.heroVariant} values={['centered', 'split']} onChange={(value) => set('layout', 'heroVariant', value)} />
      <EnumField label="Features" value={genome.layout.featuresVariant} values={['grid', 'list']} onChange={(value) => set('layout', 'featuresVariant', value)} />
      <EnumField label="CTA" value={genome.layout.ctaVariant} values={['inline', 'panel']} onChange={(value) => set('layout', 'ctaVariant', value)} />
      <EnumField label="Footer" value={genome.layout.footerVariant} values={['compact', 'columns']} onChange={(value) => set('layout', 'footerVariant', value)} />
    </div></details>
    <details name={editorGroup}><summary>Typography</summary><div className="trait-editor-grid">
      <EnumField label="Font category" value={genome.typography.fontId} values={['system-sans', 'system-serif', 'system-mono']} onChange={(value) => set('typography', 'fontId', value)} />
      <label>Base size<input type="number" min={14} max={20} value={genome.typography.baseSize} onChange={(event) => set('typography', 'baseSize', Number(event.target.value))} /></label>
      <label>Heading ratio<input type="number" min={1.1} max={1.6} step={0.05} value={genome.typography.headingRatio} onChange={(event) => set('typography', 'headingRatio', Number(event.target.value))} /></label>
      <label>Line height<input type="number" min={1.2} max={1.8} step={0.05} value={genome.typography.lineHeight} onChange={(event) => set('typography', 'lineHeight', Number(event.target.value))} /></label>
      <EnumField label="Weight" value={genome.typography.weight} values={['regular', 'medium', 'bold']} onChange={(value) => set('typography', 'weight', value)} />
    </div></details>
    <details name={editorGroup}><summary>Palette</summary><div className="palette-editor">{(Object.keys(genome.palette) as Array<keyof Genome['palette']>).map((key) => <label key={key}><span>{key === 'mutedText' ? 'Muted text' : key === 'accentText' ? 'Accent text' : key}</span><input type="color" value={genome.palette[key]} onChange={(event) => set('palette', key, event.target.value.toUpperCase())} /><code>{genome.palette[key]}</code></label>)}</div></details>
    <details name={editorGroup}><summary>Spacing</summary><div className="trait-editor-grid">
      <EnumField label="Density" value={genome.spacing.density} values={['compact', 'balanced', 'airy']} onChange={(value) => set('spacing', 'density', value)} />
      <label>Section gap<input type="number" min={48} max={128} step={8} value={genome.spacing.sectionGap} onChange={(event) => set('spacing', 'sectionGap', Number(event.target.value))} /></label>
      <label>Section padding<input type="number" min={24} max={96} value={genome.spacing.sectionPadding} onChange={(event) => set('spacing', 'sectionPadding', Number(event.target.value))} /></label>
      <label>Component padding<input type="number" min={12} max={32} value={genome.spacing.componentPadding} onChange={(event) => set('spacing', 'componentPadding', Number(event.target.value))} /></label>
    </div></details>
    <details name={editorGroup}><summary>Components</summary><div className="trait-editor-grid">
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
  if (result.success) return <p className="validation-ok"><Check size={14} /> Your styles and text contrast look good.</p>;
  return <div className="validation-errors" role="alert"><strong>Fix these values before continuing:</strong>{result.error.issues.slice(0, 4).map((issue) => <p key={`${issue.path.join('.')}-${issue.message}`}>{issue.message}</p>)}</div>;
}

function OffspringCard({ child, content, index, selected, viewport, onInspect, onSelect }: { child: Child; content: ContentBrief; index: number; selected: boolean; viewport: 'desktop' | 'mobile'; onInspect: () => void; onSelect: () => void }) {
  return <article className={`offspring-card card-${index + 1} ${selected ? 'selected' : ''}`}>
    <div className="offspring-card-heading"><div><span className="offspring-index">0{index + 1} / G{child.generationNumber}</span><h3>{child.label}</h3></div>{selected && <span className="state-chip accepted">Selected</span>}</div>
    <div className={`offspring-frame ${viewport}`}><iframe title={`${child.label} live webpage preview`} sandbox="" srcDoc={renderPageDocument(content, child.genome)} loading="lazy" /></div>
    <div className="offspring-colors">{colorSwatches(child.genome).slice(0, 4).map((color, colorIndex) => <span key={`${color}-${colorIndex}`} style={{ backgroundColor: color }} />)}<span>{child.genome.typography.fontId.replace('system-', '')}</span></div>
    <p className="offspring-origin">{child.provenanceByTrait.layout.source.replace('parent A', 'reference A').replace('parent B', 'reference B')} layout · {child.provenanceByTrait.typography.source.replace('parent A', 'reference A').replace('parent B', 'reference B')} type</p>
    <div className="offspring-actions"><button className="button button-small button-outline" type="button" aria-label={`Inspect ${child.label}`} onClick={onInspect}><Sparkles size={14} /> Inspect</button><button className={`button button-small ${selected ? 'button-selected' : ''}`} type="button" aria-label={`${selected ? 'Deselect' : 'Select'} ${child.label}`} aria-pressed={selected} onClick={onSelect}>{selected ? <><Check size={14} /> Deselect design</> : 'Select design'}</button></div>
  </article>;
}

function SelectedChildPanel(props: {
  child: Child | null; content: ContentBrief; editDraft: Genome | null; editing: boolean; onBeginEdit: () => void; onCancelEdit: () => void; onEdit: (genome: Genome) => void; onSaveEdit: () => void;
  providers: ProviderOption[]; providerId: ProviderOption['id'] | ''; modelId: string; refinementInstruction: string; onInstructionChange: (value: string) => void; onRefine: () => void; refining: boolean; onCancelRefine: () => void; proposal: Proposal | null; onAcceptProposal: () => void; onDismissProposal: () => void; onExport: () => void;
}) {
  if (!props.child) return null;
  const validDraft = props.editDraft ? GenomeSchema.safeParse(props.editDraft).success : false;
  return <section className="panel selected-detail" aria-labelledby="selected-detail-title">
    <div className="panel-heading"><div><p className="section-kicker">Selected design</p><h2 id="selected-detail-title">{props.child.label}</h2></div><button className="button button-small button-outline" type="button" onClick={props.onExport}><Download size={14} /> Export React</button></div>
    <div className="detail-preview"><iframe title={`${props.child.label} selected live page`} sandbox="" srcDoc={renderPageDocument(props.content, props.child.genome)} loading="lazy" /></div>
    {!props.editing ? <div className="detail-actions"><button className="button button-outline" type="button" onClick={props.onBeginEdit}><Sparkles size={15} /> Edit style</button></div> : <div className="revision-editor"><div className="review-heading"><div><p className="section-kicker">New version</p><h3>Edit this design</h3></div><button className="icon-button" aria-label="Close editor" type="button" onClick={props.onCancelEdit}><X size={16} /></button></div><GenomeEditor genome={props.editDraft ?? props.child.genome} onChange={props.onEdit} /><GenomeValidation genome={props.editDraft ?? props.child.genome} /><div className="detail-actions"><button type="button" className="button button-outline" onClick={props.onCancelEdit}>Cancel</button><button type="button" className="button button-primary" disabled={!validDraft} onClick={props.onSaveEdit}><Check size={15} /> Save version</button></div></div>}
    <div className="refinement-box"><div className="review-heading"><div><p className="section-kicker">Edit with AI</p><h3>What would you like to change?</h3></div><Sparkles size={18} /></div><textarea aria-label="AI refinement instruction" value={props.refinementInstruction} maxLength={500} placeholder="For example: make the feature list more compact and keep the selected palette." onChange={(event) => props.onInstructionChange(event.target.value)} />
      <div className="detail-actions">{props.refining ? <button type="button" className="button button-outline" onClick={props.onCancelRefine}>Cancel request</button> : <button type="button" className="button button-outline" disabled={!props.providers.length || !props.providerId || !props.modelId || props.refinementInstruction.trim().length < 5} onClick={props.onRefine}><Sparkles size={15} /> Propose changes</button>}<span className="field-hint">AI suggests a change without altering locked styles.</span></div>
      {props.proposal && <div className="proposal-card"><p><strong>Suggestion from {props.proposal.providerId} · {props.proposal.model}</strong></p><p>{props.proposal.changeSummary}</p><GenomeValidation genome={props.proposal.genome} /><div className="detail-actions"><button className="button button-outline" type="button" onClick={props.onDismissProposal}>Discard</button><button className="button button-primary" type="button" onClick={props.onAcceptProposal}><Check size={15} /> Apply suggestion</button></div></div>}
    </div>
  </section>;
}

