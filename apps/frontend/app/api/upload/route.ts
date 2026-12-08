import { mediaService } from '@/lib/server/media/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  return mediaService.upload(request)
}