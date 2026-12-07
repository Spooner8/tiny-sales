import jsQR from "jsqr";

// Reads the QR code on a photo the phone just took. Browsers allow the live
// camera only on encrypted (https) pages, which the till's page isn't; a
// photo taken through a file input works everywhere.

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

/** Tries the photo at a size where the code's squares are a few pixels wide. */
function decodeAt(image: HTMLImageElement, maxSide: number): string | null {
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  return jsQR(data, width, height, { inversionAttempts: "dontInvert" })?.data ?? null;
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
  for (const maxSide of [1200, 800, 2000]) {
    const text = decodeAt(image, maxSide);
    if (text) return text;
  }
  return null;
}
