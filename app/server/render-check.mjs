/**
 * Mechanical checks on an encoded render. These do not replace watching the
 * video: they catch truncated files, missing streams and metadata errors.
 */
export function verifyRender({ media, expected, report }) {
  const problems = [];
  if (!media?.video) problems.push('Không có luồng video.');
  if (!media?.audio) problems.push('Không có luồng âm thanh.');
  if (expected && Number.isFinite(media?.duration) && Math.abs(media.duration - expected) > 0.15) {
    problems.push(`Thời lượng ${media.duration.toFixed(2)}s lệch so với ${expected.toFixed(2)}s.`);
  }
  if (Number.isFinite(media?.size) && media.size < 50 * 1024) {
    problems.push(`File quá nhỏ (${media.size} byte).`);
  }
  if (media?.video && media.video.pix_fmt !== 'yuv420p') {
    problems.push(`Pixel format ${media.video.pix_fmt} không phổ quát.`);
  }
  if (report && report.full_decode !== 'pass') problems.push('Decode toàn bộ file không pass.');
  if (report && Number.isFinite(report.frames) && report.frames <= 0) problems.push('Số frame bằng 0.');
  return { ok: problems.length === 0, problems };
}
