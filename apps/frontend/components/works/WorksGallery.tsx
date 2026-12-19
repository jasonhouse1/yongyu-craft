import Link from 'next/link'
import type { WorkSnapshot } from '@/lib/api'
import { categoryLabel } from '@/lib/categories'
import { workOffer } from '@/lib/workOffer'
import { workImagesFor } from '@/lib/standInImages'
import WorkThumbnail from './WorkThumbnail'
import './catalogue.css'

// 在建立 React 元素前投影，開發模式的 Flight 除錯資料也不應含原始作品或影片。
export function galleryCard(work: WorkSnapshot) {
  const { id, categoryId, titleZh, isAvailable, materials } = work
  return { id, categoryId, titleZh, isAvailable, materials, images: workImagesFor(work), summary: workOffer(work).summary }
}

export default function WorksGallery({ works }: { works: ReturnType<typeof galleryCard>[] }) {
  return (
    <div className="works-grid">
      {works.map(work => (
        <Link key={work.id} className="works-card" href={`/works/${work.categoryId}/${work.id}`}>
          <div className="works-card-thumb"><WorkThumbnail title={work.titleZh} images={work.images} /></div>
          <h2>{work.titleZh}</h2>
          <p className="works-card-offer">{work.summary}</p>
          {work.isAvailable === true && <p className="works-card-status">供應中</p>}
          {work.materials.some(material => material.trim()) && (
            <p>{work.materials.filter(material => material.trim()).join(' · ')}</p>
          )}
          <p>{categoryLabel(work.categoryId)}</p>
        </Link>
      ))}
    </div>
  )
}
