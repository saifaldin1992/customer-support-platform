// Turns any picture this device can open into a JPEG small enough to send. Redrawing it also leaves behind
// where it was taken and which phone took it. Used by the staff screen and by the chat bubble.
export async function toJpeg(file) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) });
  const pen = canvas.getContext('2d'); pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height); // JPEG has no transparency
  pen.drawImage(image, 0, 0, canvas.width, canvas.height); image.close();
  for (const quality of [0.82, 0.6, 0.4]) {
    const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', quality));
    if (blob && blob.size <= 2 * 1024 * 1024) return blob;
  }
  throw new Error('BODY_TOO_LARGE');
}
