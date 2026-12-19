import {readPublished} from '@/lib/server/content-store';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await readPublished(), {
    headers: {'Cache-Control': 'no-store'},
  });
}
