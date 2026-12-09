import assert from "node:assert/strict";
import fs from "node:fs";
import { detect, check, extOf, uniqueNames, HEAD_BYTES, bashScript } from "./core.js";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
let n = 0;
const t = (name, fn) => {
  try {
    fn();
    n++;
  } catch (e) {
    console.log("FAIL:", name);
    console.log(e);
    process.exit(1);
  }
};
const S = process.env.SAMPLES;
if (S)
  t("real files made by macOS sips / ffmpeg / Pillow are detected correctly", () => {
    const exp = {
      "a.jpg": "jpeg",
      "a.png": "png",
      "a.gif": "gif",
      "a.tiff": "tiff",
      "a.bmp": "bmp",
      "a.heic": "heic",
      "a.avif": "avif",
      "a.webp": "webp",
      "a.mp4": "isomedia",
      "a.mov": "mov",
    };
    for (const [f, k] of Object.entries(exp)) {
      const head = fs.readFileSync(`${S}/${f}`).subarray(0, HEAD_BYTES);
      assert.equal(detect(head), k, f);
      assert.equal(check(f, head).status, "ok", f);
    }
    const heic = fs.readFileSync(`${S}/a.heic`).subarray(0, HEAD_BYTES);
    assert.deepEqual(check("IMG_5654.jpg", heic), {
      status: "mismatch",
      ext: "jpg",
      kind: "heic",
      suggested: "IMG_5654.heic",
    });
    assert.equal(check("IMG.JPG", fs.readFileSync(`${S}/a.png`).subarray(0, 64)).suggested, "IMG.png");
    assert.equal(check("clip.mp4", fs.readFileSync(`${S}/a.mov`).subarray(0, 64)).status, "ok");
  });
t("unknown extensions are not checked; unknown content is reported", () => {
  assert.equal(check("notes.txt", Uint8Array.from([0xff, 0xd8, 0xff])).status, "not-checked");
  assert.equal(check("x.jpg", Uint8Array.from([1, 2, 3, 4])).status, "unknown-content");
  assert.equal(check("noext", Uint8Array.from([0xff, 0xd8, 0xff])).status, "not-checked");
});
t("camera raw extensions are fine for TIFF-based content; a JPEG named .dng is a mismatch", () => {
  assert.equal(check("a.DNG", Uint8Array.from([0x49, 0x49, 0x2a, 0])).status, "ok");
  assert.equal(check("a.dng", Uint8Array.from([0xff, 0xd8, 0xff, 0xe1])).status, "mismatch");
});
t("extOf and uniqueNames", () => {
  assert.equal(extOf("a.b/c"), "");
  assert.equal(extOf("x.tar.GZ"), "gz");
  assert.deepEqual(uniqueNames(["a.heic", "A.heic", "a.heic"]), ["a.heic", "A (1).heic", "a (2).heic"]);
});
t("truncated / tiny inputs never throw", () => {
  for (let i = 0; i < 16; i++) detect(new Uint8Array(i));
  detect(Uint8Array.from([0, 0, 0, 200, 102, 116, 121, 112, 109, 105, 102, 49]));
});

t(
  "EXT-01: truncated/odd ftyp is uncertain; ambiguous ISO media under an image extension gets no suggested name",
  () => {
    const ftyp = (size, major, len) => {
      const b = new Uint8Array(len);
      new DataView(b.buffer).setUint32(0, size);
      b.set(Buffer.from("ftyp" + major), 4);
      return b;
    };
    assert.equal(detect(ftyp(100, "heic", 64)), "uncertain");
    assert.equal(detect(ftyp(18, "heic", 64)), "uncertain");
    assert.equal(check("a.jpg", ftyp(16, "heic", 64)).kind, "heic");
    const m4a = check("song.jpg", ftyp(16, "M4A ", 64));
    assert.equal(m4a.status, "mismatch");
    assert.equal(m4a.suggested, null);
    assert.equal(check("song.m4a", ftyp(16, "M4A ", 64)).status, "ok");
    assert.equal(check("x.jpg", ftyp(100, "isom", 64)).status, "uncertain");
  },
);
t("EXT-02: TIFF-based content under a non-TIFF extension gets no suggested name", () => {
  const r = check("a.jpg", Uint8Array.from([0x49, 0x49, 0x2a, 0]));
  assert.equal(r.status, "mismatch");
  assert.equal(r.suggested, null);
});
t(
  "EXT-03/04: bash commands run for real on a temp copy: rename, skip existing file/folder/symlink, skip missing source, odd names",
  () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "extcheck-"));
    const w = (p, c = "x") => {
      fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true });
      fs.writeFileSync(path.join(d, p), c);
    };
    w("sub/IMG 1.jpg", "heic1");
    w("it's.jpg", "heic2");
    w("dirclash.jpg", "heic3");
    fs.mkdirSync(path.join(d, "dirclash.heic"));
    w("fileclash.jpg", "heic4");
    w("fileclash.heic", "keep");
    w("linkclash.jpg", "heic5");
    fs.symlinkSync("nowhere", path.join(d, "linkclash.heic"));
    const ms = [
      ["sub/IMG 1.jpg", "sub/IMG 1.heic"],
      ["it's.jpg", "it's.heic"],
      ["dirclash.jpg", "dirclash.heic"],
      ["fileclash.jpg", "fileclash.heic"],
      ["linkclash.jpg", "linkclash.heic"],
      ["gone.jpg", "gone.heic"],
      ["-dash.jpg", "-dash.heic"],
    ].map(([p, t]) => ({ path: p, target: t }));
    w("-dash.jpg", "heic6");
    const out = execFileSync("bash", ["-c", bashScript(ms)], { cwd: d }).toString();
    const rd = (p) => fs.readFileSync(path.join(d, p), "utf8");
    assert.equal(rd("sub/IMG 1.heic"), "heic1");
    assert.equal(rd("it's.heic"), "heic2");
    assert.equal(rd("-dash.heic"), "heic6");
    assert.equal(rd("dirclash.jpg"), "heic3");
    assert.deepEqual(fs.readdirSync(path.join(d, "dirclash.heic")), []);
    assert.equal(rd("fileclash.heic"), "keep");
    assert.equal(rd("fileclash.jpg"), "heic4");
    assert.equal(rd("linkclash.jpg"), "heic5");
    assert.ok(fs.lstatSync(path.join(d, "linkclash.heic")).isSymbolicLink());
    assert.match(out, /source missing/);
    assert.equal((out.match(/target exists/g) || []).length, 3);
    fs.rmSync(d, { recursive: true });
  },
);

t("EXT-R2-01: unknown or generic ftyp brands are uncertain with no suggestion", () => {
  const ftyp = (major, compat = []) => {
    const b = new Uint8Array(64);
    new DataView(b.buffer).setUint32(0, 16 + 4 * compat.length);
    b.set(Buffer.from("ftyp" + major), 4);
    compat.forEach((c, i) => b.set(Buffer.from(c), 16 + 4 * i));
    return b;
  };
  for (const [major, compat] of [
    ["jp2 ", []],
    ["xyz1", []],
    ["mif1", ["heic"]],
    ["msf1", ["hevc"]],
    ["mif1", ["avif"]],
  ]) {
    const r = check("photo.jpg", ftyp(major, compat));
    assert.equal(r.status, "uncertain", major);
    assert.equal(r.suggested, undefined);
  }
  assert.equal(check("v.jpg", ftyp("mp42", ["isom"])).status, "mismatch");
});
console.log(`ALL OK (${n} tests)`);
