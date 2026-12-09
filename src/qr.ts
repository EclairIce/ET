import QRCode from 'qrcode';
import jsQR from 'jsqr';

export async function decodeQr(source: string | Blob) {
  const bitmap = await createImageBitmap(typeof source === 'string' ? await (await fetch(source)).blob() : source);
  try {
    const ratio = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio)); canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.fillStyle = 'white'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const found = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const result = jsQR(data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
      if (!result) break;
      found.add(result.data);
      const { topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner } = result.location;
      context.fillStyle = 'white'; context.beginPath();
      const corners = [topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner];
      for (const [j, corner] of corners.entries()) {
        if (j === 0) context.moveTo(corner.x, corner.y); else context.lineTo(corner.x, corner.y);
      }
      context.closePath(); context.fill();
    }
    return [...found];
  } finally { bitmap.close(); }
}
export const generateQr = (text: string) => QRCode.toDataURL(text, {
  margin: 4, errorCorrectionLevel: 'M', scale: 6, color: { dark: '#000000', light: '#ffffff' }
});
