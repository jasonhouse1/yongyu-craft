import { WorkRepository, FindWorksOptions } from "./work.repository";
import { publicMedia } from "./media-access";
import { WorkSnapshot } from "./work-snapshot";
import { outboxProcessor } from "../../shared/outbox/outbox-processor";

export class WorkService {
  constructor(private readonly repo: WorkRepository) {}

  async findDetail(id: string) {
    const work = await this.repo.findById(id);
    if (!work) return this.repo.findBySlug(id);

    await outboxProcessor.publish({
      aggregateType: "work",
      aggregateId: id,
      eventType: "WORK_VIEWED",
      payload: { workId: id },
    });

    return work;
  }

  async getWorks(options?: FindWorksOptions): Promise<{
    items: WorkSnapshot[];
    total: number;
    page: number;
    limit: number;
  }> {
    const result = await this.repo.findAll(options);
    const project = await publicMedia.projector();
    return {
      ...result,
      items: result.items.map((w) => this.repo.toSnapshot(w, project)),
    };
  }

  async getFeaturedWorks(limit = 3): Promise<WorkSnapshot[]> {
    const result = await this.repo.findAll({ isFeatured: true, limit });
    const project = await publicMedia.projector();
    return result.items.map((w) => this.repo.toSnapshot(w, project));
  }
}
