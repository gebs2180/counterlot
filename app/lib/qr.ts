/**
 * QR codes drawn in-app (uqr, no dependencies, no third-party QR service): the module matrix becomes one SVG path, so
 * a page renders it as markup rather than injecting an SVG string.
 */
import { encode } from "uqr";

export interface QrPath {
  /** Width and height in modules, quiet zone included. */
  size: number;
  /** An SVG path drawing every dark module as a 1×1 square. */
  path: string;
}

/** A QR code for `text`, with medium error correction and the standard 4-module quiet zone. */
export function qrPath(text: string): QrPath {
  const { data, size } = encode(text, { ecc: "M", border: 4 });
  const squares: string[] = [];
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) squares.push(`M${x} ${y}h1v1h-1z`);
    });
  });
  return { size, path: squares.join("") };
}
