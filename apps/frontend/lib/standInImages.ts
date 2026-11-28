// Temporary stand-in imagery for works that have no uploaded photo yet.
// Source: Pexels (Pexels License — free for commercial use, no attribution required).
// These are placeholders ONLY: any work with a real `coverImage` overrides them.
// Replace with real product photography when available.
const STAND_IN: Record<string, string> = {
  ring: "/images/standin/ring.jpg",
  necklace: "/images/standin/necklace.jpg",
  bracelet: "/images/standin/bracelet.jpg",
  earring: "/images/standin/earring.jpg",
};

/** Returns a category stand-in image path, or null when none exists. */
export function standInImage(categoryId: string | null | undefined): string | null {
  if (!categoryId) return null;
  return STAND_IN[categoryId] ?? null;
}
