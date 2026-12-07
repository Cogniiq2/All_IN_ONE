import { cookies } from 'next/headers';
import { demoSvg } from '@/lib/gallery/demo';
import { hasPreviewAccess, PREVIEW_COOKIE } from '@/lib/gallery/preview';

/** Generated demonstration images ("demo-07-1280.svg"), for preview holders only. */
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: { file: string } }) {
  if (!(await hasPreviewAccess(cookies().get(PREVIEW_COOKIE)?.value))) return new Response(null, { status: 404 });
  const m = /^(demo-\d{2})-(\d{2,4})\.svg$/.exec(params.file);
  const svg = m ? demoSvg(m[1], Number(m[2])) : null;
  if (!svg) return new Response(null, { status: 404 });
  return new Response(svg, {
    headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'private, max-age=3600', 'X-Robots-Tag': 'noindex, nofollow' },
  });
}
