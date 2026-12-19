import {z} from 'zod';
import {checkOrigin,requireAdmin} from '@/lib/server/auth';
import {readDocument,writeDocument} from '@/lib/server/content-store';
import {contentSchema} from '@/lib/portfolio/schema';
import {failure,json,readJson} from '@/lib/server/http';

export const runtime = 'nodejs';

async function deployStaticSite() {
  const hook = process.env.RENDER_STATIC_DEPLOY_HOOK;
  if (!hook) return 'disabled';

  try {
    const url = new URL(hook);
    if (url.origin !== 'https://api.render.com' || !url.pathname.startsWith('/deploy/')) {
      return 'failed';
    }
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok ? 'queued' : 'failed';
  } catch {
    return 'failed';
  }
}

export async function GET() {
  try {
    await requireAdmin();
    return json(await readDocument());
  } catch (error) {
    return failure(error);
  }
}

export async function PUT(request: Request) {
  try {
    checkOrigin(request);
    await requireAdmin();
    const data = z.object({
      content: contentSchema,
      revision: z.number().int().positive(),
      publish: z.boolean(),
    }).parse(await readJson(request));
    const document = await writeDocument(data.content, data.revision, data.publish);
    const staticDeploy = data.publish ? await deployStaticSite() : 'disabled';
    return json({...document, staticDeploy});
  } catch (error) {
    return failure(error);
  }
}
