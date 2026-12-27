export interface Size {
  width: number;
  height: number;
}

// The scale an image opens at: whole, or for a page-long screenshot as wide as
// the stage, to read down. Never blown up.
export function fitScale(image: Size, stage: Size): number {
  if (!image.width || !image.height || !stage.width || !stage.height) return 1;
  const byWidth = stage.width / image.width;
  const byHeight = stage.height / image.height;
  const isLong = image.height / image.width > 2.5 * (stage.height / stage.width);
  return Math.min(1, isLong ? byWidth : Math.min(byWidth, byHeight));
}
