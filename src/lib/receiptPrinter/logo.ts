import type { ReceiptLine } from "../../types/receiptPrinter";

/** Logos taller than this would waste paper on every receipt. */
const MAX_HEIGHT_DOTS = 160;

/**
 * Turns a logo (data URL) into a black-and-white picture for the receipt
 * printer, at most `maxWidthDots` wide. Transparency prints as paper, grey
 * tones are dithered.
 */
export async function logoImageLine(dataUrl: string, maxWidthDots: number): Promise<ReceiptLine> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Das Logo konnte nicht gelesen werden"));
    img.src = dataUrl;
  });
  const naturalWidth = image.naturalWidth || maxWidthDots;
  const naturalHeight = image.naturalHeight || MAX_HEIGHT_DOTS;
  const scale = Math.min(1, maxWidthDots / naturalWidth, MAX_HEIGHT_DOTS / naturalHeight);
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Das Logo konnte nicht verarbeitet werden");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  const { data: rgba } = context.getImageData(0, 0, width, height);

  const grey = new Float32Array(width * height);
  for (let i = 0; i < grey.length; i++) {
    grey[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  }

  // Floyd-Steinberg: thermal paper knows only black and white.
  const bytesPerRow = Math.ceil(width / 8);
  const data = new Array<number>(bytesPerRow * height).fill(0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const black = grey[i] < 128;
      if (black) data[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
      const error = grey[i] - (black ? 0 : 255);
      if (x + 1 < width) grey[i + 1] += (error * 7) / 16;
      if (y + 1 < height) {
        if (x > 0) grey[i + width - 1] += (error * 3) / 16;
        grey[i + width] += (error * 5) / 16;
        if (x + 1 < width) grey[i + width + 1] += error / 16;
      }
    }
  }
  return { kind: "image", width, height, data };
}
