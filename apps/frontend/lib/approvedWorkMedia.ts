/** 逐件核對後，才把該作品已核准公開展示的實拍網址登錄在這裡。 */
export const approvedWorkMedia: Readonly<Record<string, {
  images: readonly string[];
  video?: string;
} | undefined>> = {};
