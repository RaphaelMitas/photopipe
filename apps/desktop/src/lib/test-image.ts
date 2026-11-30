import {
  type ImageFile,
  identityAdjust,
  identityEdit,
  type Mask,
  noRemovals,
} from "./core";

export function makeImage(
  rel: string,
  overrides: Partial<ImageFile> = {},
): ImageFile {
  return {
    path: `/r/s/${rel}`,
    rel,
    size: 1,
    mtime: 1,
    rating: 0,
    flag: 0,
    edit: { ...identityEdit },
    removals: noRemovals,
    width: 3000,
    height: 2000,
    score: null,
    captured: null,
    taken: overrides.captured ?? 1,
    exif: {},
    stack: null,
    enriched: true,
    isRaw: /\.(arw|dng)$/i.test(rel),
    ...overrides,
  };
}

export const makeClickMask = (id: string): Mask => ({
  id,
  source: "click",
  points: [{ x: 0.5, y: 0.5, include: true }],
  inverted: false,
  hidden: false,
  adjust: identityAdjust,
});

export const rels = (images: { rel: string }[]) =>
  images.map((image) => image.rel);
