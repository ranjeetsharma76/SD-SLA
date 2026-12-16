// Production build: produces ONE self-contained HTML file with no external requests.
//   - Tailwind compiled + minified (no cdn.tailwindcss.com)
//   - Chart.js, PapaParse, PptxGenJS inlined from pinned npm versions
//   - Only the Lucide icons the page uses (tree-shaken)
//   - Inter / Plus Jakarta Sans self-hosted as base64 woff2 (no Google Fonts call)
//   - Content-Security-Policy that blocks all network access (ticket data cannot leave the browser)
// Usage: npm run build   ->  dist/Indozuki-ServicePulse.html
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const r = p => path.join(ROOT, p);
const nm = p => path.join(ROOT, 'node_modules', p);
const read = p => readFileSync(p, 'utf8');
const pkg = name => JSON.parse(read(nm(`${name}/package.json`))).version;

const src = read(r('src/index.html'));
const MARK = '<!-- @@BUILD_HEAD@@ -->';
const MOD_MARK = '<!-- @@BUILD_MODULES@@ -->';
if (!src.includes(MARK)) throw new Error('Build marker missing in src/index.html');
if (!src.includes(MOD_MARK)) throw new Error('Module build marker missing in src/index.html');
if (/<script[^>]+src=|<link[^>]+href="https?:/i.test(src)) throw new Error('src/index.html must not reference external scripts/styles (CDN). Remove them.');

const MODULE_FILES = [
    'src/modules/sanitizeAndAggregate.js',
    'src/modules/dataWorker.js',
    'src/modules/chartBoundary.js',
    'src/modules/ticketDrilldown.js',
    'src/modules/standupReportView.js',
    'src/modules/escalationHierarchy.js',
    'src/modules/escalationSnapshot.js',
    'src/modules/escalationView.js',
    'src/modules/findingsEngine.js',
    'src/modules/leadershipBriefView.js',
    'src/modules/scorecardChartsView.js',
    'src/modules/orgPerformanceView.js',
    'src/modules/starPerformersView.js'
];
const modules = MODULE_FILES.map(rel => [rel, read(r(rel))]);
const allSourceForIcons = [src, ...modules.map(([, code]) => code)].join('\n');

// 1) Tailwind (compiled, purged, minified)
mkdirSync(r('dist'), { recursive: true });
const tailwindCss = execFileSync(process.execPath, [
    nm('tailwindcss/lib/cli.js'), '-c', r('tailwind.config.cjs'), '-i', r('src/input.css'), '--minify'
], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }).trim();

// 2) Fonts (latin subset, base64)
const font = (pkgName, family, weight) => {
    const f = nm(`@fontsource/${pkgName}/files/${pkgName}-latin-${weight}-normal.woff2`);
    const b64 = readFileSync(f).toString('base64');
    return `@font-face{font-family:'${family}';font-style:normal;font-display:swap;font-weight:${weight};src:url(data:font/woff2;base64,${b64}) format('woff2')}`;
};
const fontCss = [400, 500, 600, 700].map(w => font('inter', 'Inter', w)).join('') +
    [500, 600, 700, 800].map(w => font('plus-jakarta-sans', 'Plus Jakarta Sans', w)).join('');

// 3) Lucide: only icons referenced in the page and modules
const lucide = require('lucide');
const toPascal = n => n.split('-').map(x => x.charAt(0).toUpperCase() + x.slice(1)).join('');
const used = new Set();
for (const m of allSourceForIcons.matchAll(/data-lucide="([a-z0-9-]+)"/g)) used.add(m[1]);
for (const m of allSourceForIcons.matchAll(/\bicon:\s*'([a-z0-9-]+)'/g)) used.add(m[1]);
const iconSubset = {};
const missing = [];
for (const name of used) {
    const node = lucide.icons[toPascal(name)];
    // lucide >= 0.4xx exports ['svg', attrs, children]; keep only the child nodes
    if (node) iconSubset[name] = node[0] === 'svg' ? node[2] : node; else missing.push(name);
}
if (missing.length) throw new Error('Unknown Lucide icons: ' + missing.join(', '));
const lucideLite = `/* Lucide ${pkg('lucide')} (ISC) — ${Object.keys(iconSubset).length} icons used by this page */
window.lucide=(function(){var I=${JSON.stringify(iconSubset)},NS='http://www.w3.org/2000/svg';
function el(t,a){var e=document.createElementNS(NS,t);for(var k in a)e.setAttribute(k,a[k]);return e}
function createIcons(){document.querySelectorAll('[data-lucide]').forEach(function(n){var name=n.getAttribute('data-lucide'),node=I[name];if(!node)return;
var svg=el('svg',{xmlns:NS,width:24,height:24,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':2,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'});
svg.setAttribute('class',('lucide lucide-'+name+' '+(n.getAttribute('class')||'')).trim());
node.forEach(function(c){svg.appendChild(el(c[0],c[1]))});n.parentNode&&n.parentNode.replaceChild(svg,n)})}
return{createIcons:createIcons,icons:I}})();`;

// 4) Libraries (pinned, from node_modules)
const libs = [
    [`Chart.js ${pkg('chart.js')} (MIT)`, read(nm('chart.js/dist/chart.umd.js'))],
    [`PapaParse ${pkg('papaparse')} (MIT)`, read(nm('papaparse/papaparse.min.js'))],
    [`JSZip ${pkg('jszip')} (MIT)`, read(nm('jszip/dist/jszip.min.js'))],
    [`PptxGenJS ${pkg('pptxgenjs')} (MIT, bundles JSZip MIT/GPLv3 dual)`, read(nm('pptxgenjs/dist/pptxgen.bundle.js'))]
];
const safeScript = js => js.replace(/<\/script/gi, '<\\/script');

// 5) CSP: everything inline, no network. Blob/data needed for downloads, canvas PNGs and the .pptx writer.
const csp = [
    "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
    "img-src data: blob:", "font-src data:", "connect-src data: blob:", "worker-src blob:",
    "base-uri 'none'", "form-action 'none'", "object-src 'none'"
].join('; ');

const head = `<meta http-equiv="Content-Security-Policy" content="${csp}">
    <meta name="referrer" content="no-referrer">
    <meta name="generator" content="indozuki-servicepulse build ${new Date().toISOString()}">
    <style>/* Fonts: Inter & Plus Jakarta Sans (SIL OFL 1.1) */${fontCss}</style>
    <style>/* Tailwind CSS ${pkg('tailwindcss')} (MIT) — compiled */${tailwindCss}</style>
${libs.map(([name, js]) => `    <script>/* ${name} */\n${safeScript(js)}\n</script>`).join('\n')}
    <script>${safeScript(lucideLite)}</script>`;

const moduleScripts = modules.map(([rel, js]) => `    <script>/* Module: ${rel} */\n${safeScript(js)}\n    </script>`).join('\n');

const out = src
    .replace(MARK, () => head)
    .replace(MOD_MARK, () => moduleScripts);
const outFile = r('dist/Indozuki-ServicePulse.html');
writeFileSync(outFile, out);
const kb = (Buffer.byteLength(out) / 1024).toFixed(0);
console.log(`Built ${path.relative(ROOT, outFile)}  (${kb} KB, ${Object.keys(iconSubset).length} icons, ${modules.length} modules, Tailwind ${(tailwindCss.length / 1024).toFixed(0)} KB)`);
if (process.argv.includes('--check')) {
    const ext = out.match(/(src|href)=["']https?:\/\/[^"']+/gi) || [];
    if (ext.length) { console.error('External references found:', ext); process.exit(1); }
    console.log('Check passed: no external references.');
}
