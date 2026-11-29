import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { breedGeneration } from '../breeding/engine.js';
import { defaultControls, sampleContent, sampleGenomeA, sampleGenomeB } from '../domain/samples.js';
import type { Child } from '../domain/schema.js';
import { createWebsiteArchive } from './website.js';

let exportDirectory = '';

afterAll(async () => {
  if (exportDirectory) await rm(exportDirectory, { recursive: true, force: true });
});

describe('independent Crossbreed website export', () => {
  it('unzips, installs, and builds without a Crossbreed service', async () => {
    const result = breedGeneration({
      parents: [{ id: 'fixture-a', genome: sampleGenomeA }, { id: 'fixture-b', genome: sampleGenomeB }],
      content: sampleContent,
      controls: defaultControls,
      seed: 'export-independent-build',
      generationNumber: 1,
    });
    expect(result.children.length).toBeGreaterThan(0);
    const child = { schemaVersion: 1 as const, ...result.children[0], label: 'Export verification child', createdAt: new Date().toISOString() } as Child;
    const blob = await createWebsiteArchive(child, sampleContent);
    const archive = await JSZip.loadAsync(blob);
    const entries = Object.keys(archive.files).filter((name) => !archive.files[name].dir);
    expect(entries).toContain('src/rendering/PageRenderer.tsx');
    expect(entries).toContain('src/domain/schema.ts');
    expect(entries).not.toContain('server/index.ts');
    expect(entries.some((name) => /\.env|api[-_]?key/i.test(name))).toBe(false);

    exportDirectory = await mkdtemp(path.join(os.tmpdir(), 'crossbreed-export-'));
    for (const entry of entries) {
      const file = archive.file(entry);
      if (!file) continue;
      const destination = path.join(exportDirectory, entry);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, await file.async('nodebuffer'));
    }
    const cacheDirectory = process.env.npm_config_cache ?? path.resolve('.npm-cache');
    const runNpm = (args: string[]) => {
      const npmCli = process.env.npm_execpath;
      const command = process.platform === 'win32' && npmCli ? process.execPath : 'npm';
      const commandArgs = process.platform === 'win32' && npmCli ? [npmCli, ...args] : args;
      return execFileSync(command, commandArgs, {
        cwd: exportDirectory,
        timeout: 180_000,
        stdio: 'pipe',
        env: { ...process.env, npm_config_cache: cacheDirectory },
      });
    };
    runNpm(['install', '--offline']);
    runNpm(['run', 'build', '--offline']);
  }, 240_000);
});
