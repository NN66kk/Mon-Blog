export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// Use the same file signatures for upload, ZIP export and restoration.
export function identifyImage(bytes: Uint8Array) {
  if (bytes.length < 12 || bytes.length > MAX_IMAGE_BYTES) return null;
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte))
    return { ext: 'png', mime: 'image/png' };
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return { ext: 'jpg', mime: 'image/jpeg' };
  const ascii = new TextDecoder();
  if (/^GIF8[79]a$/.test(ascii.decode(bytes.subarray(0, 6))))
    return { ext: 'gif', mime: 'image/gif' };
  if (
    ascii.decode(bytes.subarray(0, 4)) === 'RIFF' &&
    ascii.decode(bytes.subarray(8, 12)) === 'WEBP'
  )
    return { ext: 'webp', mime: 'image/webp' };
  return null;
}
