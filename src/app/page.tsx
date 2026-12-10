import { Fragment } from 'react';
import Link from 'next/link';
import {
  ArrowDownToLine,
  CloudFog,
  Compass,
  Cpu,
  FileCode2,
  Gauge,
  Hash,
  Layers,
  Mountain,
  Move,
  Radar,
  Sigma,
  Sun,
  TreePine,
  Waves,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import TerrainConsole from '@/components/terrain/TerrainConsole';
import WorkedExample from '@/components/terrain/WorkedExample';
import FileBrowser from '@/components/FileBrowser';
import {
  BIOME_ANCHORS,
  PARAM_TABLE,
  type ParamRow,
} from '@/lib/constants';
import { getSourceFiles } from '@/lib/sourceFiles';
import { THIN_SCROLL, oklabToHex } from '@/lib/utils';

export const dynamic = 'force-static';

function SectionHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="max-w-3xl">
      <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-emerald-400">
        {eyebrow}
      </div>
      <h2 className="mt-2 text-2xl font-semibold tracking-tight text-stone-100 sm:text-3xl">
        {title}
      </h2>
      {description && (
        <p className="mt-3 text-sm leading-relaxed text-stone-400">{description}</p>
      )}
    </div>
  );
}

const FORMULAS: { icon: LucideIcon; tag: string; title: string; formula: string; note: string }[] = [
  {
    icon: Hash,
    tag: '§4',
    title: 'Hash',
    formula: 'h = fmix32(x ⊕ (y·0x27D4EB2F) ⊕ (s·0x9E3779B9))',
    note: 'Strict uint32 everywhere: identical lattice on GPU (GLSL uint) and CPU (TypeScript Math.imul + >>> 0).',
  },
  {
    icon: Sigma,
    tag: '§5',
    title: 'Value noise',
    formula: 'S(t) = 6t⁵ − 15t⁴ + 10t³',
    note: 'C²-continuous quintic; bilinear corners hashed to [−1,1].',
  },
  {
    icon: Radar,
    tag: '§5',
    title: 'Nyquist weighting',
    formula: 'Δp(t) = t·2tan(FOV/2)/Res_y\nwᵢ = clamp(2 − fᵢ·Δp/0.5, 0, 1)',
    note: 'Ridged octaves use 2f; fBm renormalised ×(Σa/Σa·w). Octaves fade cleanly before sub-pixel aliasing.',
  },
  {
    icon: Mountain,
    tag: '§6',
    title: 'Ridged mountains',
    formula: '(1 − |N|)² multifractal',
    note: 'Lacunarity 2.17, gated by a 1/8192 macro mask, domain-warped (§14, ±620 m).',
  },
  {
    icon: Waves,
    tag: '§7/§8',
    title: 'Valleys & water',
    formula: 'F₂ − F₁ Worley edge carve',
    note: '48 m carve depth; water plane at 5 m with 0.18 edge-space shore softness.',
  },
  {
    icon: Compass,
    tag: '§16',
    title: 'March',
    formula: 'tᵢ₊₁ = tᵢ + max(0.05, (P.y−E)/√(‖∇E‖²+1) · 0.8)',
    note: '6-step bisection; horizon clamp caps every step at ≤ 6%·t + 2 m.',
  },
  {
    icon: Sun,
    tag: '§17/§18',
    title: 'Normals & shadows',
    formula: 'n = (−∇E, 1) / ‖·‖,  ε = Δp',
    note: 'Shadow rays sample a 4×Δp field — free penumbra.',
  },
  {
    icon: CloudFog,
    tag: '§19',
    title: 'Atmosphere',
    formula: 'T = exp(−σ·t·exp(−h/900)),  σ = 9e-4',
    note: 'Beer–Lambert hides the 6 km march cutoff.',
  },
  {
    icon: TreePine,
    tag: '§10/§11/§21',
    title: 'Biomes',
    formula: 'wₖ = exp(−Σⱼ((xⱼ−cⱼₖ)/σⱼₖ)²)',
    note: 'RBF over (T, M, E, slope); colours blended in OKLab.',
  },
];

const PARITY_ROWS: { impl: string; precision: string; hash: string; role: string }[] = [
  {
    impl: 'src/lib/terrainMath.ts',
    precision: 'double (fp64 globals)',
    hash: 'Math.imul (strict uint32)',
    role: 'CPU mathematical twin & physics loop',
  },
  {
    impl: 'src/components/terrain/demoShader.ts',
    precision: 'fp32 chunk-local + fp32-exact origin',
    hash: 'GLSL uint',
    role: 'WebGL2 raymarcher (interpolates constants.ts)',
  },
  {
    impl: 'src/lib/engine/useTerrainEngine.ts',
    precision: 'fp64 physics / fp32 uniforms',
    hash: 'strict uint32',
    role: 'Unified WebGL2 loop, sync pacing & locomotion',
  },
  {
    impl: 'src/components/terrain/HillshadePanel.tsx',
    precision: 'double globals',
    hash: 'Math.imul',
    role: '2D relief and elevation mapper',
  },
];

const ENGINE_ARCH_CARDS: { icon: LucideIcon; title: string; note: string }[] = [
  {
    icon: Layers,
    title: 'Fullscreen Triangle Pipeline',
    note: 'Zero vertex buffer allocation; gl_VertexID generates clip-space triangle directly on the GPU without mesh overhead.',
  },
  {
    icon: Gauge,
    title: 'WebGLSync Frame Pacing',
    note: 'GPU fence syncing (clientWaitSync / fenceSync) prevents command queue congestion and drops overlapped frames cleanly.',
  },
  {
    icon: Move,
    title: 'Toroidal Origin Rebasing',
    note: 'Double-precision chunk origin rebasing at 8192 m (2^13) combined with dyadic frequencies (n/2^20) eliminates fp32 jitter.',
  },
  {
    icon: ArrowDownToLine,
    title: 'Adaptive Dynamic Resolution',
    note: 'Frametime EMA auto-adjusts render target resolution scale alongside Low / Medium / High presets.',
  },
  {
    icon: Sun,
    title: 'Central-Difference Normals',
    note: 'Analytic 4-tap central differences at the pixel footprint provide Nyquist-consistent shading in a single fragment pass.',
  },
  {
    icon: CloudFog,
    title: 'OKLab & Beer-Lambert Atmosphere',
    note: '5-biome RBF blending in OKLab with Beer-Lambert extinction fog hiding the 6 km cutoff distance seamlessly.',
  },
];

function groupParamRows(): [string, ParamRow[]][] {
  const map = new Map<string, ParamRow[]>();
  for (const row of PARAM_TABLE) {
    const arr = map.get(row.group);
    if (arr) arr.push(row);
    else map.set(row.group, [row]);
  }
  return Array.from(map.entries());
}

export default async function Home() {
  const sourceFiles = await getSourceFiles();
  const paramGroups = groupParamRows();
  const biomeRows = BIOME_ANCHORS.map((b) => ({
    ...b,
    hex: oklabToHex(...b.oklab),
  }));

  return (
    <div className="flex min-h-screen flex-col bg-stone-950 text-stone-200 antialiased selection:bg-emerald-500/30">
      {/* 1 — sticky header */}
      <header className="sticky top-0 z-40 border-b border-stone-800 bg-stone-950/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <a href="#top" className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-10 shrink-0 items-center justify-center rounded-md bg-emerald-500 font-mono text-[10px] font-bold tracking-tighter text-stone-950">
              W(x,y)
            </span>
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-sm font-semibold tracking-tight text-stone-100">
                Continuous World Engine
              </span>
              <span className="hidden font-mono text-[10px] text-stone-400 sm:block">
                procedural terrain · pure math · zero assets
              </span>
            </span>
          </a>
          <nav className="hidden items-center gap-6 md:flex">
            {[
              ['#demo', 'Demo'],
              ['#math', 'Math'],
              ['#parity', 'Parity'],
              ['#files', 'Files'],
            ].map(([href, label]) => (
              <a
                key={href}
                href={href}
                className="font-mono text-xs uppercase tracking-wider text-stone-400 transition-colors hover:text-emerald-300"
              >
                {label}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <Link
              href="/game"
              prefetch={false}
              className="flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 font-mono text-xs font-bold text-stone-950 shadow-lg transition-all hover:bg-emerald-400 hover:shadow-emerald-500/20 active:scale-95"
            >
              🎮 Fullscreen Game
            </Link>
            <Badge
              variant="outline"
              className="border-stone-700 bg-stone-900/60 font-mono text-[10px] text-stone-300"
            >
              WebGL2 · Pure Math
            </Badge>
          </div>
        </div>
      </header>

      <main className="flex-1">
      {/* 2 & 3 — interactive hero + live demo */}
      <TerrainConsole />

      {/* 4 — worked example */}
      <section className="border-b border-stone-800/60">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
          <SectionHeading
            eyebrow="§30 · instrumented march"
            title="Worked numerical example — the march, instrumented (§30)"
            description="One camera ray from the tuned spawn, followed step by step through the Lipschitz stepper: per-step pixel footprint Δp(t), Nyquist weights, gradient denominators and the 6-step bisection that pins the hit distance t*."
          />
          <div className="mt-8 overflow-x-auto">
            <WorkedExample />
          </div>
        </div>
      </section>

      {/* 5 — math */}
      <section id="math" className="scroll-mt-20 border-b border-stone-800/60">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
          <SectionHeading
            eyebrow="§4 – §21 · the spec, one card per subsystem"
            title="The specification, distilled"
            description="Every constant below traces to the §29 parameter table and is shared directly from src/lib/constants.ts into both the TypeScript CPU twin and the WebGL2 GLSL shader."
          />

          <div className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {FORMULAS.map((f) => (
              <Card key={f.title} className="gap-3 border-stone-800 bg-stone-900/30 p-5">
                <div className="flex items-center gap-2">
                  <f.icon className="size-4 text-emerald-400" />
                  <span className="font-mono text-[10px] uppercase tracking-wider text-stone-400">
                    {f.tag} · {f.title}
                  </span>
                </div>
                <div className="whitespace-pre-line break-words font-mono text-xs leading-relaxed text-emerald-300">
                  {f.formula}
                </div>
                <p className="text-xs leading-relaxed text-stone-400">{f.note}</p>
              </Card>
            ))}
          </div>

          <Card className="mt-4 gap-4 border-stone-800 bg-stone-900/30 p-5">
            <CardHeader className="gap-1 px-0">
              <CardTitle className="flex items-center gap-2 text-sm font-medium tracking-tight text-stone-200">
                <TreePine className="size-4 text-emerald-400" />
                Biome RBF anchors — OKLab space
              </CardTitle>
              <CardDescription className="font-mono text-[11px] text-stone-400">
                wₖ = exp(−Σ((xⱼ−cⱼₖ)/σⱼₖ)²) over (T, M, E, slope) — centres
                below; colours blend in OKLab
              </CardDescription>
            </CardHeader>
            <CardContent className="min-w-0 px-0">
              <div className={`overflow-x-auto ${THIN_SCROLL}`}>
                <table className="w-full min-w-[560px] border-collapse font-mono text-[11px]">
                  <thead>
                    <tr className="border-b border-stone-800 text-left text-stone-400">
                      <th className="px-3 py-2 font-normal">biome</th>
                      <th className="px-3 py-2 text-right font-normal">L</th>
                      <th className="px-3 py-2 text-right font-normal">a</th>
                      <th className="px-3 py-2 text-right font-normal">b</th>
                      <th className="px-3 py-2 text-right font-normal">T (°C)</th>
                      <th className="px-3 py-2 text-right font-normal">M</th>
                      <th className="px-3 py-2 text-right font-normal">E (m)</th>
                      <th className="px-3 py-2 text-right font-normal">slope</th>
                    </tr>
                  </thead>
                  <tbody className="text-stone-300">
                    {biomeRows.map((b) => (
                      <tr key={b.name} className="border-b border-stone-800/60">
                        <td className="px-3 py-2">
                          <span className="flex items-center gap-2">
                            <span
                              aria-hidden
                              className="inline-block size-3 shrink-0 rounded-sm border border-stone-700"
                              style={{ backgroundColor: b.hex }}
                            />
                            {b.name}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right text-stone-400">
                          {b.oklab[0].toFixed(2)}
                        </td>
                        <td className="px-3 py-2 text-right text-stone-400">
                          {b.oklab[1].toFixed(3)}
                        </td>
                        <td className="px-3 py-2 text-right text-stone-400">
                          {b.oklab[2].toFixed(3)}
                        </td>
                        <td className="px-3 py-2 text-right text-amber-300">{b.t}</td>
                        <td className="px-3 py-2 text-right text-amber-300">
                          {b.m.toFixed(2)}
                        </td>
                        <td className="px-3 py-2 text-right text-amber-300">{b.e}</td>
                        <td className="px-3 py-2 text-right text-amber-300">
                          {b.slope.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* 6 — parameter table */}
      <section className="border-b border-stone-800/60">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
          <SectionHeading
            eyebrow="§29 · auditable constants"
            title="Parameter table (§29) — CPU/GPU auditable"
            description={`${PARAM_TABLE.length} constants across ${paramGroups.length} groups. The cpu and gpu columns name the exact symbol in the TypeScript twin and the shader, so every value is checkable against the sources in the file browser below.`}
          />
          <div
            className={`mt-8 max-h-[480px] overflow-auto rounded-xl border border-stone-800 bg-stone-950 ${THIN_SCROLL}`}
          >
            <table className="w-full min-w-[760px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-stone-900 text-xs text-stone-400">
                <tr>
                  <th className="px-3 py-2.5 font-normal">symbol</th>
                  <th className="px-3 py-2.5 font-normal">name</th>
                  <th className="px-3 py-2.5 font-normal">value</th>
                  <th className="px-3 py-2.5 font-normal">cpu</th>
                  <th className="px-3 py-2.5 font-normal">gpu</th>
                  <th className="px-3 py-2.5 font-normal">spec</th>
                </tr>
              </thead>
              <tbody>
                {paramGroups.map(([group, rows]) => (
                  <Fragment key={group}>
                    <tr className="bg-stone-900/60">
                      <td
                        colSpan={6}
                        className="border-y border-stone-800 px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-emerald-500"
                      >
                        {group}
                      </td>
                    </tr>
                    {rows.map((r) => (
                      <tr
                        key={`${group}-${r.symbol}-${r.name}`}
                        className="border-b border-stone-800/50 hover:bg-stone-900/30"
                      >
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-emerald-300">
                          {r.symbol}
                        </td>
                        <td className="px-3 py-2 text-xs text-stone-300">{r.name}</td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-amber-300">
                          {r.value}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-stone-400">
                          {r.cpu}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-stone-400">
                          {r.gpu}
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            variant="outline"
                            className="border-stone-700 bg-transparent font-mono text-[10px] text-stone-400"
                          >
                            {r.spec}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 7 — parity + WebGL2 architecture */}
      <section id="parity" className="scroll-mt-20 border-b border-stone-800/60">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
          <SectionHeading
            eyebrow="§27 · §31 · mathematical invariance"
            title="Parity contract & precision architecture"
            description="The procedural equations run across both the TypeScript CPU twin and the WebGL2 GLSL shader from one shared constants contract: double globals, fp32 chunk-locals, strict uint32 hashing."
          />

          <div className="mt-8 grid gap-4 lg:grid-cols-5">
            <Card className="min-w-0 gap-4 border-stone-800 bg-stone-900/30 p-5 lg:col-span-3">
              <CardHeader className="gap-1 px-0">
                <CardTitle className="flex items-center gap-2 text-sm font-medium tracking-tight text-stone-200">
                  <Cpu className="size-4 text-emerald-400" />
                  The parity table
                </CardTitle>
                <CardDescription className="font-mono text-[11px] text-stone-400">
                  implementation / precision / hash math / role
                </CardDescription>
              </CardHeader>
              <CardContent className="min-w-0 px-0">
                <div className={`overflow-x-auto ${THIN_SCROLL}`}>
                  <table className="w-full min-w-[560px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-stone-800 text-xs text-stone-400">
                        <th className="px-3 py-2 font-normal">implementation</th>
                        <th className="px-3 py-2 font-normal">precision</th>
                        <th className="px-3 py-2 font-normal">hash math</th>
                        <th className="px-3 py-2 font-normal">role</th>
                      </tr>
                    </thead>
                    <tbody>
                      {PARITY_ROWS.map((r) => (
                        <tr key={r.impl} className="border-b border-stone-800/60">
                          <td className="px-3 py-2.5">
                            <span className="flex items-center gap-2">
                              <FileCode2 className="size-3.5 shrink-0 text-emerald-400" />
                              <span className="font-mono text-xs text-emerald-300">
                                {r.impl}
                              </span>
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-xs text-stone-300">
                            {r.precision}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-xs text-amber-300">
                            {r.hash}
                          </td>
                          <td className="px-3 py-2.5 text-xs text-stone-400">
                            {r.role}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>

            <Card className="min-w-0 gap-3 border-amber-900/40 bg-amber-950/20 p-5 lg:col-span-2">
              <div className="flex items-center gap-2">
                <Gauge className="size-4 text-amber-400" />
                <span className="font-mono text-[10px] uppercase tracking-wider text-amber-500/90">
                  divergence budget
                </span>
              </div>
              <p className="text-sm leading-relaxed text-stone-300">
                fp32 GPU vs fp64 CPU differ{' '}
                <span className="font-mono text-amber-300">&lt; 1 mm</span> on a{' '}
                <span className="font-mono">700 m</span> peak — absorbed by{' '}
                <span className="font-mono text-amber-300">GROUND_BIAS = 0.08 m</span>.
              </p>
              <p className="text-sm leading-relaxed text-stone-400">
                Frequencies are dyadic{' '}
                <span className="font-mono">n/2^20</span> with chunk{' '}
                <span className="font-mono">2^13</span> so{' '}
                <span className="font-mono">origin·f</span> is exact in fp32: zero
                lattice jitter at rebasing.
              </p>
            </Card>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {ENGINE_ARCH_CARDS.map((c) => (
              <Card key={c.title} className="gap-2.5 border-stone-800 bg-stone-900/30 p-4">
                <div className="flex items-center gap-2">
                  <c.icon className="size-4 shrink-0 text-emerald-400" />
                  <span className="font-mono text-xs text-emerald-300">{c.title}</span>
                </div>
                <p className="text-xs leading-relaxed text-stone-400">{c.note}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* 8 — files */}
      <section id="files" className="scroll-mt-20">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
          <SectionHeading
            eyebrow="§34 · deliverable"
            title="Browser Engine Sources"
            description="Every file below is bundled from src/ at build time — the WebGL2 raymarch shader, the TypeScript procedural mathematics engine, and the first-person locomotion controller."
          />
          <div className="mt-8">
            <FileBrowser files={sourceFiles} />
          </div>
        </div>
      </section>
      </main>

      {/* 9 — footer */}
      <footer className="mt-auto border-t border-stone-800 bg-stone-950">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 font-mono text-[10px] leading-relaxed text-stone-400 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>
            W(x,y) Continuous World Engine — WebGL2 Browser Engine
          </span>
          <span className="text-stone-400">
            CPU twin: fp64 · GPU: fp32 + dyadic origin · GROUND_BIAS 0.08 m
          </span>
        </div>
      </footer>
    </div>
  );
}
