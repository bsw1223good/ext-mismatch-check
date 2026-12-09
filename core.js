// extcheck core — find photo/video files whose extension does not match their actual content (e.g. HEIC data in a .jpg).
// Reads only the first bytes of each file. Never modifies files.
export const VERSION = "0.1.0";

// content type -> canonical extension and the extensions that are correct for it
export const TYPES = {
  jpeg: { ext: "jpg", ok: ["jpg", "jpeg", "jpe", "jfif"], label: "JPEG" },
  png: { ext: "png", ok: ["png"], label: "PNG" },
  gif: { ext: "gif", ok: ["gif"], label: "GIF" },
  webp: { ext: "webp", ok: ["webp"], label: "WebP" },
  heic: { ext: "heic", ok: ["heic", "heif", "hif"], label: "HEIC" },
  heif: { ext: "heif", ok: ["heif", "heic", "hif"], label: "HEIF" },
  avif: { ext: "avif", ok: ["avif"], label: "AVIF" },
  tiff: {
    ext: null,
    ok: [
      "tif",
      "tiff",
      "dng",
      "nef",
      "nrw",
      "cr2",
      "arw",
      "srf",
      "sr2",
      "pef",
      "orf",
      "rw2",
      "raw",
      "3fr",
      "erf",
      "mef",
      "mos",
      "iiq",
      "srw",
      "x3f",
      "gpr",
    ],
    label: "TIFF-based (TIFF or a camera raw format; exact format not determined)",
  },
  isomedia: {
    ext: null,
    ok: ["mp4", "m4v", "m4a", "mov", "3gp", "3g2", "f4v"],
    label: "MP4-family container (video or audio; exact type not determined)",
  },
  mov: { ext: "mov", ok: ["mov", "qt", "mp4", "m4v"], label: "QuickTime MOV" },
  uncertain: { ext: null, ok: [], label: "ISO media file with an incomplete or unusual header" },
  bmp: { ext: "bmp", ok: ["bmp", "dib"], label: "BMP" },
};
// extensions this tool knows how to judge (anything else is reported as "not checked")
export const KNOWN_EXT = new Set(Object.values(TYPES).flatMap((t) => t.ok));
export const HEAD_BYTES = 64;

const str = (b, a, n) => String.fromCharCode(...b.subarray(a, a + n));
export function detect(b) {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    str(b, 1, 3) === "PNG" &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  )
    return "png";
  if (b.length >= 6 && (str(b, 0, 6) === "GIF87a" || str(b, 0, 6) === "GIF89a")) return "gif";
  if (b.length >= 12 && str(b, 0, 4) === "RIFF" && str(b, 8, 4) === "WEBP") return "webp";
  if (
    b.length >= 4 &&
    ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) ||
      (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a))
  )
    return "tiff";
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d && b.length >= 14) return "bmp";
  if (b.length >= 12 && str(b, 4, 4) === "ftyp") {
    const size = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
    // the whole ftyp box must be inside the bytes read and well-formed: 8-byte header + major + minor + whole brands
    if (size < 16 || size > b.length || (size - 16) % 4 !== 0) return "uncertain";
    const brands = [str(b, 8, 4)];
    for (let p = 16; p + 4 <= size; p += 4) brands.push(str(b, p, 4));
    const major = brands[0];
    if (major === "avif" || major === "avis") return "avif";
    if (["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"].includes(major)) return "heic";
    if (major === "qt  ") return "mov";
    if (/^(isom|iso[2-9]|mp41|mp42|M4V |M4A |M4P |M4B |avc1|dash|3gp\d|3g2\w|mmp4|f4v )$/.test(major))
      return "isomedia";
    // generic HEIF brands (mif1/msf1) do not say which codec is inside; unknown brands may be other formats (e.g. JPEG 2000)
    return "uncertain";
  }
  return null;
}

export function extOf(name) {
  const m = /\.([^./\\]+)$/.exec(name);
  return m ? m[1].toLowerCase() : "";
}

// classify one file from its header: { status: "ok" (header matches extension) | "mismatch" | "uncertain" | "unknown-content" | "not-checked", kind, suggested|null }
export function check(name, head) {
  const ext = extOf(name),
    kind = detect(head);
  if (!KNOWN_EXT.has(ext)) return { status: "not-checked", ext, kind };
  if (!kind) return { status: "unknown-content", ext, kind: null };
  const t = TYPES[kind];
  if (kind === "uncertain") return { status: "uncertain", ext, kind };
  if (t.ok.includes(ext)) return { status: "ok", ext, kind };
  // only suggest a new name when the content type is determined exactly
  return {
    status: "mismatch",
    ext,
    kind,
    suggested: t.ext ? name.replace(/\.[^./\\]+$/, "") + "." + t.ext : null,
  };
}

// make unique names inside one output set
export function uniqueNames(names) {
  const used = new Set(),
    out = [];
  for (const n of names) {
    let c = n,
      i = 1;
    while (used.has(c.toLowerCase())) {
      const m = /^(.*?)(\.[^.]+)?$/.exec(n);
      c = `${m[1]} (${i++})${m[2] || ""}`;
    }
    used.add(c.toLowerCase());
    out.push(c);
  }
  return out;
}

// rename commands for bash, run inside the chosen folder
export const shq = (s) => "'" + s.replace(/'/g, "'\\''") + "'";
// bash: skip when the target exists in any form (file, folder, symlink) or the source is gone; never overwrite
export function bashScript(mismatches) {
  return mismatches
    .map(
      (m) =>
        `if [ -e ${shq(m.target)} ] || [ -L ${shq(m.target)} ]; then echo "skipped (target exists): "${shq(m.target)}; elif [ ! -f ${shq(m.path)} ]; then echo "skipped (source missing): "${shq(m.path)}; else mv -n -- ${shq(m.path)} ${shq(m.target)}; fi`,
    )
    .join("\n");
}
