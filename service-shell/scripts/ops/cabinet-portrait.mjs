export const portraitLimit = 1024 * 1024;

export async function readCabinetPortrait(request) {
  if (request.headers.get("content-type") !== "image/jpeg") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const parts = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > portraitLimit) return null;
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return portraitDimensions(bytes) ? bytes.buffer : null;
}

function portraitDimensions(bytes) {
  if (
    bytes.length < 24 ||
    bytes[0] !== 255 ||
    bytes[1] !== 216 ||
    bytes.at(-2) !== 255 ||
    bytes.at(-1) !== 217
  )
    return null;
  const word = (offset) => (bytes[offset] << 8) | bytes[offset + 1];
  for (let i = 2; i + 8 < bytes.length;) {
    if (bytes[i] !== 255) return null;
    const marker = bytes[i + 1];
    const length = word(i + 2);
    if (length < 2 || i + 2 + length > bytes.length) return null;
    if ([192, 193, 194].includes(marker)) {
      if (length < 8) return null;
      const height = word(i + 5),
        width = word(i + 7);
      return width > 0 && height > 0 && width <= 1024 && height <= 1024;
    }
    if (marker === 218) return null;
    i += 2 + length;
  }
  return null;
}
