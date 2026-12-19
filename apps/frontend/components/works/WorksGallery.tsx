import Link from 'next/link'
import type { WorkSnapshot } from '@/lib/api'
import { categoryLabel } from '@/lib/categories'
import { workOffer } from '@/lib/workOffer'
import WorkThumbnail from './WorkThumbnail'
import './catalogue.css'

export default function WorksGallery({ works }: { works: WorkSnapshot[] }) {
  return (
    <div className="works-grid">
      {works.map(work => (
        <Link key={work.id} className="works-card" href={`/works/${work.categoryId}/${work.id}`}>
          <div className="works-card-thumb"><WorkThumbnail work={work} /></div>
          <h2>{work.titleZh}</h2>
          <p className="works-card-offer">{workOffer(work).summary}</p>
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
