import { count, statsAllowed, setStatsAllowed, onStatsChange } from "./count.js";
import { check, uniqueNames, TYPES, HEAD_BYTES, bashScript } from "./core.js";

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const MAX_FILES = 100000;
let req = 0,
  mismatches = [];

async function run(files, fromFolder) {
  const my = ++req;
  $("out").hidden = true;
  $("status").innerHTML = "";
  mismatches = [];
  if (!files.length) return;
  if (files.length > MAX_FILES) {
    $("status").innerHTML =
      `<div class="error" role="alert">Too many files (${files.length}); choose at most ${MAX_FILES}.</div>`;
    return;
  }
  $("status").innerHTML = `<div class="empty" role="status">Checking ${files.length} file(s)…</div>`;
  const tally = { ok: 0, mismatch: 0, uncertain: 0, "unknown-content": 0, "not-checked": 0, unreadable: 0 };
  const root = fromFolder && files[0].webkitRelativePath ? files[0].webkitRelativePath.split("/")[0] : null;
  const found = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i],
      path = fromFolder && f.webkitRelativePath ? f.webkitRelativePath.split("/").slice(1).join("/") : f.name;
    let head;
    try {
      head = new Uint8Array(await f.slice(0, HEAD_BYTES).arrayBuffer());
    } catch {
      tally.unreadable++;
      continue;
    }
    if (my !== req) return;
    const r = check(f.name, head);
    tally[r.status]++;
    if (r.status === "mismatch" || r.status === "unknown-content" || r.status === "uncertain")
      found.push({ path, ...r });
    if (i % 200 === 199) {
      $("status").innerHTML = `<div class="empty" role="status">Checked ${i + 1} of ${files.length}…</div>`;
      await new Promise((res) => setTimeout(res, 0));
      if (my !== req) return;
    }
  }
  const mm = found.filter((x) => x.status === "mismatch" && x.suggested);
  const dir = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "");
  const targets = uniqueNames(mm.map((m) => dir(m.path) + m.suggested));
  mismatches = mm.map((m, i) => ({ path: m.path, target: targets[i] }));
  $("sum").innerHTML =
    `<div><b>${files.length}</b>file(s)</div><div><b>${tally.mismatch}</b>likely extension mismatch</div><div><b>${tally.ok}</b>header matches extension</div><div><b>${tally.uncertain + tally["unknown-content"]}</b>uncertain or not recognised</div><div><b>${tally["not-checked"] + tally.unreadable}</b>not checked</div>`;
  $("rows").innerHTML = found.length
    ? found
        .map(
          (x) =>
            `<tr><td>${esc(x.path)}</td><td>.${esc(x.ext)}</td><td>${x.kind ? esc(TYPES[x.kind].label) : "not recognised"}</td><td>${x.suggested ? esc(x.suggested.split("/").pop()) : x.status === "mismatch" ? "not suggested (exact format unknown)" : "—"}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="4">No mismatches found.</td></tr>`;
  $("cmds").hidden = !(mismatches.length && root);
  if (mismatches.length && root) {
    $("where").textContent = root;
    $("plan").innerHTML = mismatches.map((m) => `<li>${esc(m.path)} → ${esc(m.target)}</li>`).join("");
    $("script").value = bashScript(mismatches);
  }
  $("nocmd").hidden = !(mismatches.length && !root);
  $("out").hidden = false;
  $("status").innerHTML =
    `<div class="empty" role="status">Done: ${tally.mismatch} mismatch(es) in ${files.length} file(s).</div>`;
  count("extcheck", tally.mismatch ? "run-found" : "run-ok");
}
$("files").addEventListener("change", () => run([...$("files").files], false));
$("dir").addEventListener("change", () => run([...$("dir").files], true));
const statsBox = $("stats");
if (statsBox) {
  statsBox.checked = statsAllowed();
  onStatsChange((v) => {
    statsBox.checked = v;
  });
  statsBox.addEventListener("change", () => {
    setStatsAllowed(statsBox.checked);
    if (statsBox.checked) count("extcheck", "view");
  });
}
count("extcheck", "view");
