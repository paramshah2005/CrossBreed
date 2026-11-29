import JSZip from 'jszip';
import type { Child, ContentBrief, ProjectSnapshot } from '../domain/schema.js';
import rendererSource from '../rendering/PageRenderer.tsx?raw';
import siteCssSource from '../rendering/siteCss.ts?raw';
import schemaSource from '../domain/schema.ts?raw';

export async function createWebsiteArchive(child: Child, content: ContentBrief): Promise<Blob> {
  const archive = new JSZip();
  const files: Record<string, string> = {
    'package.json': JSON.stringify({
      name: 'crossbreed-export',
      private: true,
      version: '1.0.0',
      type: 'module',
      scripts: { dev: 'vite', build: 'tsc --noEmit && vite build', preview: 'vite preview' },
      dependencies: { react: '19.3.1', 'react-dom': '19.3.1', zod: '4.6.7' },
      devDependencies: { '@types/react': '19.3.3', '@types/react-dom': '19.3.0', '@vitejs/plugin-react': '6.3.0', typescript: '7.0.2', vite: '8.4.0' },
    }, null, 2),
    'index.html': '<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Generated page</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
    'vite.config.ts': "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\nexport default defineConfig({ plugins: [react()] });\n",
    'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2022', useDefineForClassFields: true, lib: ['ES2022', 'DOM', 'DOM.Iterable'], module: 'ESNext', skipLibCheck: true, moduleResolution: 'Bundler', allowImportingTsExtensions: true, resolveJsonModule: true, isolatedModules: true, verbatimModuleSyntax: true, noEmit: true, jsx: 'react-jsx', strict: true }, include: ['src'] }, null, 2),
    'src/main.tsx': "import { createRoot } from 'react-dom/client';\nimport { ExportedPage } from './Page.js';\ncreateRoot(document.getElementById('root')!).render(<ExportedPage />);\n",
    'src/Page.tsx': "import { PageRenderer } from './rendering/PageRenderer.js';\nimport { content, genome } from './data.js';\nexport function ExportedPage() { return <PageRenderer content={content} genome={genome} />; }\n",
    'src/data.ts': `import type { Child, ContentBrief } from './domain/schema.js';\nexport const content: ContentBrief = ${JSON.stringify(content, null, 2)};\nexport const selectedChild: Child = ${JSON.stringify(child, null, 2)};\nexport const genome = selectedChild.genome;\n`,
    'src/rendering/PageRenderer.tsx': rendererSource,
    'src/rendering/siteCss.ts': siteCssSource,
    'src/domain/schema.ts': schemaSource,
    'README.md': `# Crossbreed export\n\nAn independent React page exported from Crossbreed.\n\n## Run locally\n\n\`npm install\`\n\n\`npm run dev\`\n\n\`npm run build\`\n\nThis page uses the approved local system font stacks and includes its content, genome, and renderer. It has no Crossbreed server or AI requirement.\n`,
  };
  for (const [path, source] of Object.entries(files)) archive.file(path, source);
  return archive.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

export async function createProjectArchive(project: ProjectSnapshot): Promise<Blob> {
  const archive = new JSZip();
  archive.file('crossbreed-project.json', JSON.stringify({ backupFormat: 'crossbreed-project', schemaVersion: 1, projects: [project] }, null, 2));
  archive.file('README.txt', 'Crossbreed project backup. Restore this JSON through the Crossbreed workspace. Uploaded references, accepted genomes, generations, selections, and lineage are stored in crossbreed-project.json.');
  return archive.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}
