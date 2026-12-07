import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import type { ReaderOptions } from "zxing-wasm/reader";
import zxingWasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

// Reads the QR code on a photo the phone just took. Browsers allow the live
// camera only on encrypted (https) pages, which the till's page isn't; a
// photo taken through a file input works everywhere.
//
// ZXing reads codes on real photos far more reliably than lighter readers:
// small in the picture, a little blurred, and with the narrow white border
// the labels print around the code. Its WebAssembly file comes from the till
// like the rest of the page (by default it would be fetched from the
// internet, which the till's network may not have).

prepareZXingModule({
  overrides: {
    locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? zxingWasmUrl : prefix + path),
  },
  // Loaded while the page opens, so the first photo is read at once.
  fireImmediately: true,
});

const READER_OPTIONS: ReaderOptions = {
  formats: ["QRCode"],
  tryHarder: true,
  tryRotate: true,
  tryInvert: false,
  tryDownscale: true,
  maxNumberOfSymbols: 1,
};

interface DetectedBarcode {
  rawValue: string;
}

/** Built into Chrome on Android, not in Safari. */
interface BarcodeDetectorLike {
  detect(image: ImageBitmapSource): Promise<DetectedBarcode[]>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options: { formats: string[] }) => BarcodeDetectorLike;
  }
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Das Foto kann nicht gelesen werden"));
    };
    image.src = url;
  });
}

/**
 * The photo, or its middle part (`crop` of width and height), as pixels with
 * the longer side at most `maxSide`: a photo of 12 megapixels is more than
 * needed and slow; the middle is where the label usually is.
 */
function pixels(image: HTMLImageElement, maxSide: number, crop = 1): ImageData | null {
  const sourceWidth = image.naturalWidth * crop;
  const sourceHeight = image.naturalHeight * crop;
  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(
    image,
    (image.naturalWidth - sourceWidth) / 2,
    (image.naturalHeight - sourceHeight) / 2,
    sourceWidth,
    sourceHeight,
    0,
    0,
    width,
    height,
  );
  return context.getImageData(0, 0, width, height);
}

async function readWithZxing(data: ImageData | null): Promise<string | null> {
  if (!data) return null;
  const results = await readBarcodes(data, READER_OPTIONS);
  return results.find((result) => result.isValid && result.text)?.text ?? null;
}

/** The text of the QR code on the photo, or null if none is found. */
export async function readQrCode(file: File): Promise<string | null> {
  const image = await loadImage(file);
  if (window.BarcodeDetector) {
    try {
      const found = await new window.BarcodeDetector({ formats: ["qr_code"] }).detect(image);
      if (found[0]?.rawValue) return found[0].rawValue;
    } catch {
      // Not supported after all: read it below.
    }
  }
  // The whole photo first, then its middle at full resolution: phones don't
  // focus closer than 15 to 20 cm, so the code on a label is often small in
  // the picture, and shrinking the whole photo would lose it.
  const attempts: [maxSide: number, crop: number][] = [
    [2000, 1],
    [1200, 1],
    [2000, 0.5],
  ];
  for (const [maxSide, crop] of attempts) {
    const text = await readWithZxing(pixels(image, maxSide, crop));
    if (text) return text;
  }
  return null;
}
