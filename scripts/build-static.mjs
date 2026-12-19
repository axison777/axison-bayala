import {execFileSync} from 'node:child_process';
import {cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';

const root = process.cwd();
const stage = await mkdtemp(join(tmpdir(), 'portfolio-static-'));
const source = process.env.PORTFOLIO_SOURCE_URL;
const mediaPath = /^\/media\/[a-f0-9-]{36}\.(png|jpg|webp|pdf)$/;

async function fetchPublished() {
  if (!source) {
    return JSON.parse(await readFile('lib/portfolio/initial-content.json', 'utf8'));
  }
  const response = await fetch(new URL('/api/public/content', source), {
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Le contenu publié est indisponible. Relance le déploiement lorsque le service est prêt.');
  }
  return response.json();
}

async function copyMedia(content) {
  if (!source) return;
  const assets = new Set([content.profile.photo, content.profile.cv]);
  for (const project of content.projects) {
    if (project.confidential) continue;
    for (const image of [...(project.images ?? []), ...(project.mobileImages ?? []), project.loginImage]) {
      assets.add(image);
    }
  }
  for (const asset of assets) {
    if (!mediaPath.test(asset)) continue;
    const response = await fetch(new URL(asset, source), {signal: AbortSignal.timeout(30_000)});
    if (!response.ok || !response.headers.get('content-type')?.match(/^(image\/|application\/pdf)/)) {
      throw new Error(`Média publié indisponible : ${asset}`);
    }
    const target = join(stage, 'public', asset);
    await mkdir(dirname(target), {recursive: true});
    await writeFile(target, Buffer.from(await response.arrayBuffer()));
  }
}

try {
  const files = ['app/page.tsx', 'app/layout.tsx', 'app/globals.css', 'app/projets', 'components', 'public', 'lib/portfolio', 'package.json', 'tsconfig.json', 'postcss.config.mjs'];
  await Promise.all(files.map(file => cp(file, join(stage, file), {recursive: true})));
  await symlink(join(root, 'node_modules'), join(stage, 'node_modules'), 'dir');

  const content = await fetchPublished();
  // Only the published, public projection is copied from the service.
  await writeFile(join(stage, 'lib/portfolio/static-content.json'), JSON.stringify(content));
  await writeFile(join(stage, 'lib/portfolio/static-content.ts'), `
import {contentSchema, publicContent} from './schema';
import snapshot from './static-content.json';
export async function readPublished() {
  return publicContent(contentSchema.parse(snapshot));
}
`);
  await copyMedia(content);

  for (const file of ['app/page.tsx', 'app/projets/[id]/page.tsx']) {
    const path = join(stage, file);
    const page = (await readFile(path, 'utf8'))
      .replace('@/lib/server/content-store', '@/lib/portfolio/static-content')
      .replace(/^export const (?:dynamic|runtime).*\n/gm, '');
    const params = file === 'app/page.tsx' ? '' : `
export const dynamicParams = false;
export async function generateStaticParams() {
  return (await readPublished()).projects.map(({id}) => ({id}));
}
`;
    await writeFile(path, page + params);
  }
  const viewFile = join(stage, 'components/portfolio-view.tsx');
  if (source) {
    const admin = new URL('/admin', source).href;
    const view = (await readFile(viewFile, 'utf8')).replace('href="/admin"', `href={${JSON.stringify(admin)}}`);
    await writeFile(viewFile, view);
  }
  await writeFile(join(stage, 'next.config.mjs'), "export default {output:'export', trailingSlash:true};\n");
  execFileSync(process.execPath, [join(root, 'node_modules/next/dist/bin/next'), 'build', '--webpack'], {
    cwd: stage, stdio: 'inherit',
  });
  await rm(join(root, 'out'), {recursive: true, force: true});
  await cp(join(stage, 'out'), join(root, 'out'), {recursive: true});
} finally {
  await rm(stage, {recursive: true, force: true});
}
