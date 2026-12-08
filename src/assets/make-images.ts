// Draws the README banner (1280x400) and the link card GitHub shows for the repository
// (1280x640), each at twice that size: CHROME_BIN=<chrome> node src/assets/make-images.ts
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const here = dirname(resolve(process.argv[1]));
const fonts = join(here, '../otto/scripts/lib/fonts');
const chrome = process.env.CHROME_BIN
  ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');

const face = (weight: number) => {
  const data = readFileSync(join(fonts, `archivo-semi-condensed-${weight}.woff2`)).toString('base64');
  return `@font-face { font-family: Archivo; font-weight: ${weight}; src: url(data:font/woff2;base64,${data}) format('woff2'); }`;
};

const CHIPS = ['One chapter per criterion', 'Marks what changed', 'Checks on screen', 'Captions and a voice'];

// A strip of film: three frames, one per acceptance criterion, each ticked, and a cursor on the middle one.
function reel(): string {
  const holes = Array.from({ length: 14 }, (_, i) =>
    `<rect x="${14 + i * 30}" y="30" width="14" height="10" rx="3"/><rect x="${14 + i * 30}" y="160" width="14" height="10" rx="3"/>`).join('');
  const frames = [0, 1, 2].map((k) => {
    const x = 16 + k * 132;
    return `<rect x="${x}" y="50" width="122" height="100" rx="8" fill="#fff"/>
      <text x="${x + 12}" y="74" font-family="Archivo" font-weight="600" font-size="15" letter-spacing="2" fill="#e8491d">AC${k + 1}</text>
      <rect x="${x + 12}" y="88" width="70" height="7" rx="3.5" fill="#dadce0"/>
      <rect x="${x + 12}" y="102" width="48" height="7" rx="3.5" fill="#dadce0"/>
      <path d="M${x + 70} ${118} l11 11 l24 -28" fill="none" stroke="#e8491d" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join('');
  const cursor = '<path d="M196 118 l0 34 l9 -8 l7 15 l6 -3 l-7 -15 l12 0 Z" fill="#202124" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>';
  return `<svg viewBox="-12 -12 454 224" xmlns="http://www.w3.org/2000/svg">
    <g transform="rotate(-6 215 100)">
      <rect x="0" y="20" width="430" height="160" rx="14" fill="#202124"/>
      <g fill="#e8eaed">${holes}</g>
      ${frames}${cursor}
    </g>
  </svg>`;
}

function page(width: number, height: number, title: number, sub: number, chip: number, reelWidth: number): string {
  return `<!doctype html><meta charset="utf-8"><style>
    ${[400, 600].map(face).join('\n')}
    html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: transparent; }
    .card { box-sizing: border-box; width: 100%; height: 100%; border-radius: 24px; padding: 0 ${width * 0.055}px;
      background: linear-gradient(135deg, #f6f7f9, #e3e6ea); display: flex; align-items: center; gap: 40px;
      font-family: Archivo; color: #202124; }
    .text { flex: 1; min-width: 0; }
    h1 { margin: 0; font-size: ${title}px; font-weight: 600; line-height: 1; display: inline-block; position: relative; }
    h1 svg { position: absolute; left: -2%; bottom: -${title * 0.2}px; width: 104%; height: ${title * 0.22}px; overflow: visible; }
    p { margin: ${title * 0.38}px 0 0; font-size: ${sub}px; color: #5f6368; }
    ul { list-style: none; margin: ${sub * 0.9}px 0 0; padding: 0; display: grid; grid-template-columns: repeat(2, max-content); gap: ${chip * 0.6}px; }
    li { font-size: ${chip}px; color: #b8330f; border: 2px solid #e8491d55; background: #ffffffaa;
      border-radius: 999px; padding: ${chip * 0.35}px ${chip * 0.8}px; }
    .reel { width: ${reelWidth}px; flex: none; }
  </style>
  <div class="card">
    <div class="text">
      <h1>storyreel<svg viewBox="0 0 100 10" preserveAspectRatio="none"><path d="M1 6 C 25 2, 60 9, 99 4" fill="none" stroke="#e8491d" stroke-width="2.4" stroke-linecap="round" vector-effect="non-scaling-stroke" style="stroke-width:${title * 0.07}px"/></svg></h1>
      <p>Narrated demo videos of stories</p>
      <ul>${CHIPS.map((c) => `<li>${c}</li>`).join('')}</ul>
    </div>
    <div class="reel">${reel()}</div>
  </div>`;
}

const work = mkdtempSync(join(tmpdir(), 'storyreel-images-'));
try {
  for (const [name, width, height, html] of [
    ['readme-banner', 1280, 400, page(1280, 400, 96, 32, 20, 430)],
    ['social-preview', 1280, 640, page(1280, 640, 128, 40, 24, 470)],
  ] as const) {
    const file = join(work, `${name}.html`);
    writeFileSync(file, html);
    execFileSync(chrome, ['--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2',
      '--default-background-color=00000000', `--window-size=${width},${height}`,
      `--screenshot=${join(here, `${name}.png`)}`, `file://${file}`], { stdio: 'ignore' });
    console.log(`${name}.png`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
