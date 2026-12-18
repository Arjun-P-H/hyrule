// Renders every costume's inventory portrait to public/armor/<kind>.png (kind: the pouch's ARMOR index), from the
// real shader: the game in headless Chrome (WebGPU), the inventory open (the camera's wardrobe view), each costume
// put on in turn, the page's UI hidden, the hero cropped head to knees.
//   bun scripts/armor-portraits.ts        (needs the dev server: node scripts/dev-server.mjs, on :3100)
// Re-run it after a costume's look changes.
import { writeFileSync, mkdirSync } from 'fs';
import { launchChrome, connectToPage } from '../bench/lib/chrome';
import { ARMORS } from '../src/lib/combat/weapons';

const URL = 'http://localhost:3100/game?solo=1&foes=0&kit=1&time=11';
const OUT = 'public/armor';
const SIZE = 256;
// the hero in the wardrobe view at 1280×720: head to knees (CSS px)
const CROP = { x: 590, y: 250, width: 230, height: 230 };

if (!(await fetch(URL).then((r) => r.ok, () => false))) {
  console.error(`No dev server at ${URL}: start it with  node scripts/dev-server.mjs`);
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const chrome = await launchChrome({ url: 'about:blank', remoteDebugging: true, width: 1280, height: 720, extraArgs: ['--enable-unsafe-webgpu'] });
try {
  const cdp = await connectToPage(chrome.wsEndpoint!);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.navigate', { url: URL });
  const ev = async (e: string) => ((await cdp.send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })) as { result?: { value?: unknown } }).result?.value;
  let ready = false;
  for (let i = 0; i < 160 && !ready; i++) {
    ready = !!(await ev(`!!(document.querySelector('[data-engine-mode]')?.getAttribute('data-engine-mode') === 'hero' && window.__hyrule)`));
    if (!ready) await sleep(500);
  }
  if (!ready) throw new Error(`the game never reached the hero: ${JSON.stringify(await ev(`[location.href, document.querySelector('[data-engine-mode]')?.getAttribute('data-engine-mode'), !!window.__hyrule, document.body.innerText.slice(0, 200)]`))}`);
  await sleep(5000); // (the land and the hero's shaders settle)
  // the inventory open: the camera swings round to the wardrobe view
  for (const type of ['keyDown', 'keyUp'] as const) await cdp.send('Input.dispatchKeyEvent', { type, code: 'KeyI', key: 'i', windowsVirtualKeyCode: 73 });
  await sleep(2500);
  // only the canvas shows
  await ev(`(() => { const s = document.createElement('style'); s.textContent = 'body * { visibility: hidden !important } canvas { visibility: visible !important }'; document.head.appendChild(s); })()`);
  const written: string[] = [];
  for (const kind of ARMORS.keys()) {
    const on = await ev(`(() => { const c = __hyrule.combat; c.armorOn = c.armors.findIndex((a) => a.kind === ${kind}); return c.armorOn; })()`);
    if (typeof on !== 'number' || on < 0) throw new Error(`the kit has no ${ARMORS[kind].name} (kind ${kind})`);
    await sleep(900);
    const shot = (await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...CROP, scale: SIZE / CROP.width } })) as { data: string };
    const path = `${OUT}/${kind}.png`;
    writeFileSync(path, Buffer.from(shot.data, 'base64'));
    written.push(path);
  }
  console.log(written.join('\n'));
} finally {
  await chrome.close();
}
