import "server-only";
import QRCode from "qrcode";

/*
 * QR codes for rep links, made on the server (plan 6.6, the qrcode package).
 * Dark on white with a quiet zone, which every phone camera reads. Medium
 * error correction keeps the code small enough to print at business card size.
 */

const OPTIONS = { errorCorrectionLevel: "M" as const, margin: 2, color: { dark: "#0a0b0fff", light: "#ffffffff" } };

export interface QrCodes {
  /** SVG markup, for display and the SVG download. */
  svg: string;
  /** A 1024px PNG as a data: URL, for the PNG download. */
  pngDataUrl: string;
}

export async function qrCodesFor(url: string): Promise<QrCodes> {
  const [svg, pngDataUrl] = await Promise.all([
    QRCode.toString(url, { ...OPTIONS, type: "svg" }),
    QRCode.toDataURL(url, { ...OPTIONS, width: 1024 }),
  ]);
  return { svg, pngDataUrl };
}

/** The SVG as a data: URL (for <img> and the download link). */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
