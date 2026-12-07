import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";

import { DOTS_PER_CHARACTER } from "../../../types/receiptPrinter";
import type { PrintedLine, ReceiptPreview } from "../../../types/receiptPrinter";

export interface ReceiptSlipProps {
  preview: ReceiptPreview;
}

/**
 * A receipt as it comes out of the receipt printer: the lines the backend laid
 * out for the paper, in a monospaced font one character wide per printed character.
 */
export function ReceiptSlip({ preview }: ReceiptSlipProps) {
  return (
    <div
      className="receipt-slip"
      style={{ "--slip-characters": preview.charactersPerLine } as CSSProperties}
      aria-label="Vorschau der Quittung auf dem Bondrucker"
    >
      {preview.lines.map((line, index) =>
        line.kind === "text" ? (
          <div
            key={index}
            className={[
              "receipt-slip-line",
              line.bold && "receipt-slip-bold",
              line.large && "receipt-slip-large",
            ]
              .filter(Boolean)
              .join(" ")}
            style={{ textAlign: line.align }}
          >
            {/* An empty line still takes its height on paper. */}
            {line.text || " "}
          </div>
        ) : (
          <SlipImage key={index} line={line} />
        ),
      )}
    </div>
  );
}

function SlipImage({ line }: { line: Extract<PrintedLine, { kind: "image" }> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const context = canvasRef.current?.getContext("2d");
    if (!context) return;
    const { width, height, data } = line;
    const image = context.createImageData(width, height);
    const bytesPerRow = Math.ceil(width / 8);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const black = (data[y * bytesPerRow + (x >> 3)] >> (7 - (x & 7))) & 1;
        const offset = (y * width + x) * 4;
        const value = black ? 0 : 255;
        image.data[offset] = value;
        image.data[offset + 1] = value;
        image.data[offset + 2] = value;
        image.data[offset + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
  }, [line]);

  return (
    <canvas
      ref={canvasRef}
      className="receipt-slip-image"
      width={line.width}
      height={line.height}
      // As wide on screen as the characters it spans on paper.
      style={{ width: `${line.width / DOTS_PER_CHARACTER}ch` }}
    />
  );
}
