import { mediaService } from '@/lib/server/media/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ filename: string }> }

export async function GET(request: Request, context: Context) {
  return mediaService.preview(request, (await context.params).filename)
}
export const HEAD = GET
