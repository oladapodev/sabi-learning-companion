/** MediaRecorder writes a streaming WebM with an unknown Segment length and no Duration.
 * Insert Duration into its Info element, preserving the stream and making downloaded videos seekable.
 * No re-encoding, dependencies, server upload, or paid service is needed. */
export function withWebmDuration(bytes: Uint8Array, durationMs: number): Uint8Array {
  const vint = (at: number, id = false) => {
    const first = bytes[at]; if (!first) throw new Error('Invalid WebM header');
    let width = 1, mask = 0x80; while (!(first & mask)) { width++; mask >>= 1; }
    if (width > 8 || at + width > bytes.length) throw new Error('Invalid WebM element');
    let value = id ? first : first & (mask - 1);
    let unknown = !id && value === mask - 1;
    for (let i = 1; i < width; i++) { value = value * 256 + bytes[at + i]; unknown = unknown && bytes[at + i] === 255; }
    return { width, value, unknown };
  };
  const element = (at: number) => { const id = vint(at, true), size = vint(at + id.width); return { id: id.value, size, sizeAt: at + id.width, start: at + id.width + size.width }; };
  let segment: ReturnType<typeof element> | undefined;
  for (let at = 0; at < bytes.length;) { const e = element(at); if (e.id === 0x18538067) { segment = e; break; } at = e.start + e.size.value; }
  if (!segment) throw new Error('Video is not a WebM segment');
  let info: ReturnType<typeof element> | undefined;
  for (let at = segment.start; at < bytes.length;) { const e = element(at); if (e.id === 0x1549a966) { info = e; break; } if (e.size.unknown) break; at = e.start + e.size.value; }
  if (!info || info.size.unknown) throw new Error('Video has no WebM Info element');
  let scale = 1000000, existing = -1;
  for (let at = info.start; at < info.start + info.size.value;) {
    const e = element(at);
    if (e.id === 0x2ad7b1) { scale = 0; for (let i = 0; i < e.size.value; i++) scale = scale * 256 + bytes[e.start + i]; }
    if (e.id === 0x4489 && e.size.value === 8) existing = e.start;
    at = e.start + e.size.value;
  }
  const ticks = durationMs * 1000000 / scale;
  if (existing >= 0) { const copy = bytes.slice(); new DataView(copy.buffer).setFloat64(existing, ticks); return copy; }
  // Browser MediaRecorder outputs unknown-length segments, without an index whose offsets need rewriting.
  if (!segment.size.unknown) throw new Error('This browser produced a video format that cannot be finalised. Try Chrome or Edge.');
  const newSize = info.size.value + 11;
  if (newSize >= 2 ** (7 * info.size.width) - 1) throw new Error('WebM Info header is too large');
  const end = info.start + info.size.value, result = new Uint8Array(bytes.length + 11);
  result.set(bytes.subarray(0, end)); result.set([0x44, 0x89, 0x88], end);
  new DataView(result.buffer).setFloat64(end + 3, ticks);
  result.set(bytes.subarray(end), end + 11);
  let n = newSize;
  for (let i = info.size.width - 1; i >= 0; i--) { result[info.sizeAt + i] = n % 256; n = Math.floor(n / 256); }
  result[info.sizeAt] |= 1 << (8 - info.size.width);
  return result;
}
