'use client';

/**
 * FileBrowser — client-side code browser for preloaded engine sources.
 * Receives static source entries from the Server Component so production
 * `output: "standalone"` builds work with zero `/api/files` runtime fetches.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, FileCode2, FolderOpen } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { THIN_SCROLL } from '@/lib/utils';
import type { SourceFileEntry } from '@/lib/sourceFiles';

function extColor(path: string): string {
  if (/\.(ts|tsx)$/i.test(path)) return 'text-emerald-400';
  if (/\.css$/i.test(path)) return 'text-cyan-400';
  if (/\.(json|mjs|js)$/i.test(path)) return 'text-amber-400';
  return 'text-stone-400';
}

function fmtKB(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} kB`;
}

/** Split a line into code + trailing line comment, ignoring URLs like https://. */
function splitLineComment(line: string, filePath: string): [string, string | null] {
  if (!/\.(ts|tsx|js|mjs)$/i.test(filePath)) return [line, null];
  const match = line.match(/(^|\s)(\/\/.*)$/);
  if (!match || match.index === undefined) return [line, null];
  const commentStart = match.index + match[1].length;
  return [line.slice(0, commentStart), line.slice(commentStart)];
}

export default function FileBrowser({ files }: { files: SourceFileEntry[] }) {
  const defaultFile = useMemo(
    () => files.find((f) => f.path.includes('demoShader')) ?? files[0] ?? null,
    [files],
  );
  const [selectedPath, setSelectedPath] = useState<string | null>(defaultFile?.path ?? null);
  const [copied, setCopied] = useState(false);
  const [renderLines, setRenderLines] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const copyTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      const id = requestAnimationFrame(() => setRenderLines(true));
      return () => cancelAnimationFrame(id);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setRenderLines(true);
          io.disconnect();
        }
      },
      { rootMargin: '300px 0px', threshold: 0.01 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  const active = useMemo(
    () => files.find((f) => f.path === selectedPath) ?? defaultFile,
    [files, selectedPath, defaultFile],
  );

  const lines = useMemo(() => {
    if (!active || !renderLines) return [];
    return active.content.split('\n').map((l) => splitLineComment(l, active.path));
  }, [active, renderLines]);

  const copy = async () => {
    if (!active) return;
    try {
      await navigator.clipboard.writeText(active.content);
      setCopied(true);
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
      copyTimeoutRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard API unavailable — silently ignore */
    }
  };

  return (
    <Card ref={rootRef} className="gap-0 overflow-hidden border-stone-800 bg-stone-900/30 p-0">
      <div className="grid lg:grid-cols-[280px_1fr]">
        {/* LEFT — file tree */}
        <div className="border-b border-stone-800 lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between gap-2 border-b border-stone-800/70 px-3 py-2">
            <span className="flex min-w-0 items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-stone-400">
              <FolderOpen className="size-3.5 shrink-0 text-amber-400" />
              <span className="truncate">src</span>
            </span>
            <span className="shrink-0 font-mono text-[10px] text-stone-400">
              {files.length} files
            </span>
          </div>

          <div className={`max-h-96 overflow-y-auto ${THIN_SCROLL}`}>
            {files.length === 0 ? (
              <p className="p-4 font-mono text-xs text-stone-400">no files found</p>
            ) : (
              files.map((f) => {
                const isSel = active?.path === f.path;
                return (
                  <button
                    key={f.path}
                    type="button"
                  onClick={() => {
                      setRenderLines(true);
                      setSelectedPath(f.path);
                    }}
                    aria-current={isSel ? 'true' : undefined}
                    className={`flex min-h-9 w-full items-center gap-2 border-l-2 px-3 py-2 text-left transition-colors ${
                      isSel
                        ? 'border-emerald-500 bg-emerald-950/40'
                        : 'border-transparent hover:bg-stone-800/40'
                    }`}
                  >
                    <FileCode2 className={`size-3.5 shrink-0 ${extColor(f.path)}`} />
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate text-xs ${
                          isSel ? 'text-emerald-200' : 'text-stone-300'
                        }`}
                        title={f.path}
                      >
                        {f.path}
                      </span>
                      <span className="block font-mono text-[10px] text-stone-400">
                        {fmtKB(f.size)} · {f.lines} lines
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT — viewer */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/70 px-3 py-2">
            <span
              className="min-w-0 truncate font-mono text-[11px] text-emerald-300"
              title={active?.path}
            >
              {active?.path ?? '—'}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {active && (
                <>
                  <Badge
                    variant="outline"
                    className="border-stone-700 bg-transparent font-mono text-[10px] text-stone-400"
                  >
                    {active.lines} lines
                  </Badge>
                  <Badge
                    variant="outline"
                    className="border-stone-700 bg-transparent font-mono text-[10px] text-stone-400"
                  >
                    {fmtKB(active.size)}
                  </Badge>
                </>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copy()}
                disabled={!active}
                className="h-7 gap-1.5 border-stone-700 bg-transparent px-2 font-mono text-[10px] text-stone-300 hover:bg-stone-800 hover:text-emerald-300"
              >
                {copied ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
                {copied ? 'copied' : 'copy'}
              </Button>
            </div>
          </div>

          <div className={`max-h-[560px] overflow-auto bg-stone-950 ${THIN_SCROLL}`}>
            {!active ? (
              <p className="p-6 font-mono text-xs text-stone-400">no source selected</p>
            ) : !renderLines ? (
              <pre
                className="w-max min-w-full px-4 py-3 font-mono text-[11px] leading-relaxed text-stone-300"
                style={{ tabSize: 4 }}
              >
                {active.content}
              </pre>
            ) : (
              <pre
                className="w-max min-w-full py-3 font-mono text-[11px] leading-relaxed text-stone-300 [&>span]:flex [&>span>span:first-child]:sticky [&>span>span:first-child]:left-0 [&>span>span:first-child]:z-10 [&>span>span:first-child]:w-12 [&>span>span:first-child]:shrink-0 [&>span>span:first-child]:select-none [&>span>span:first-child]:border-r [&>span>span:first-child]:border-stone-800/70 [&>span>span:first-child]:bg-stone-950 [&>span>span:first-child]:pr-2 [&>span>span:first-child]:text-right [&>span>span:first-child]:text-stone-400 [&>span>span:last-child]:whitespace-pre [&>span>span:last-child]:pl-3 [&>span>span:last-child]:pr-4"
                style={{ tabSize: 4 }}
              >
                {lines.map(([code, comment], i) => (
                  <span key={i}>
                    <span aria-hidden="true">{i + 1}</span>
                    <span>
                      {code.length === 0 && !comment ? '\u00A0' : code}
                      {comment !== null && <span className="text-stone-400">{comment}</span>}
                    </span>
                  </span>
                ))}
              </pre>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}
