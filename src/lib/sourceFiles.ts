import { promises as fs } from 'fs';
import path from 'path';

export type SourceFileEntry = {
  path: string;
  content: string;
  lines: number;
  size: number;
};

const SRC_ROOT = path.join(process.cwd(), 'src');
const SKIP_DIRS = new Set(['.next', 'node_modules', '.git', '.DS_Store']);

async function walkSrc(dir: string, base = ''): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...(await walkSrc(path.join(dir, entry.name), rel)));
    } else {
      out.push(rel);
    }
  }
  return out;
}

/**
 * Read all engine source files under `src/` at build / static-render time so
 * FileBrowser works inside `output: "standalone"` builds with zero runtime API calls.
 */
export async function getSourceFiles(): Promise<SourceFileEntry[]> {
  const files = (await walkSrc(SRC_ROOT)).sort();
  return Promise.all(
    files.map(async (relPath) => {
      const fullPath = path.join(SRC_ROOT, relPath);
      const content = await fs.readFile(fullPath, 'utf-8');
      return {
        path: relPath,
        content,
        lines: content.length === 0 ? 0 : content.split('\n').length,
        size: Buffer.byteLength(content, 'utf-8'),
      };
    }),
  );
}
