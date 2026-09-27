/*
 * Seeding, the page half — DEV SERVER ONLY. In Vite dev a page-side
 * `await import("/src/…")` resolves to the SAME module instances the running app
 * uses, so the bench writes through the app's own stores and storage adapter:
 *
 *   project.create / project.enter   the commands the project gate runs
 *   getStorage().setPoster(key, b)   the blob store (posters, thumbnails AND clip bytes)
 *   getStorage().saveCanvas(doc)     a canvas document, exactly the saved shape
 *   defaultGenData / resultEdge / refEdge / GRID_COLS+CELL_W/H / newId
 *   the Studio's own document helpers for a sequence card's timeline
 *
 * SEED v2 (every node type): media cards (generated results in batches beside
 * their generator, imported assets on the drop grid), generators with text notes
 * attached (note edges) and a reference image wired into each (ref / frameFirst /
 * frameLast edges), stacked image batches (piles), and one "extras" band per
 * canvas: a sequence card with its timeline, an Audio card, a Transcribe card, a
 * Word-timeline card, an audio asset, a note on the transcript, and a card whose
 * plugin is gone (the I20 placeholder).
 *
 * Everything is deterministic (a seeded PRNG): card types, layout, prompts and
 * the poster pictures. Each card gets its OWN poster JPEG (1280 px long side,
 * quality 0.9 — POSTER_MAX in src/media/probe.ts), so 400 cards = 400 distinct
 * images for the browser to decode, like a real canvas. Each poster also gets its
 * card thumbnail under `thumb:<posterKey>` (480 px long side, WebP q0.8 — the
 * media standard's picture tier), like a canvas whose thumbnails were already
 * made; the bench's j_backfill scenario deletes them to measure the back-fill.
 *
 * Installs window.__benchSeed = { makeMedia(), chunk(), seedAll(opts) }.
 */
(() => {
  if (window.__benchSeed) return;

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const PALETTES = [
    ["#1d3557", "#457b9d", "#e63946", "#f1faee"],
    ["#264653", "#2a9d8f", "#e9c46a", "#f4a261"],
    ["#3d2c8d", "#916bbf", "#c996cc", "#1c0c5b"],
    ["#0b3d20", "#2d6a4f", "#95d5b2", "#d8f3dc"],
    ["#5f0f40", "#9a031e", "#fb8b24", "#e36414"],
    ["#22223b", "#4a4e69", "#9a8c98", "#f2e9e4"],
    ["#003049", "#d62828", "#f77f00", "#fcbf49"],
    ["#2b2d42", "#8d99ae", "#edf2f4", "#ef233c"],
  ];

  /** a photo-ish picture: gradient sky, soft blobs, fine grain — JPEG size close to a real frame */
  function paintScene(ctx, w, h, rnd, pal) {
    const g = ctx.createLinearGradient(0, 0, w * rnd(), h);
    g.addColorStop(0, pal[0]);
    g.addColorStop(0.55, pal[1]);
    g.addColorStop(1, pal[3]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const x = rnd() * w;
      const y = rnd() * h;
      const r = 20 + rnd() * Math.min(w, h) * 0.25;
      const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, pal[Math.floor(rnd() * 4)] + "cc");
      rg.addColorStop(1, pal[Math.floor(rnd() * 4)] + "00");
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    for (let i = 0; i < 40; i++) {
      ctx.lineWidth = 1 + rnd() * 3;
      ctx.beginPath();
      ctx.moveTo(rnd() * w, rnd() * h);
      ctx.bezierCurveTo(rnd() * w, rnd() * h, rnd() * w, rnd() * h, rnd() * w, rnd() * h);
      ctx.stroke();
    }
    // grain: real frames carry sensor / compression noise; without it a JPEG is unrealistically small
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rnd() - 0.5) * 22;
      d[i] += n;
      d[i + 1] += n;
      d[i + 2] += n;
    }
    ctx.putImageData(img, 0, 0);
  }

  function avgColorOf(ctx, w, h) {
    const d = ctx.getImageData(0, 0, w, h).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let i = 0; i < d.length; i += 4 * 97) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
      n++;
    }
    const hx = (v) => Math.round(v / n).toString(16).padStart(2, "0");
    return `#${hx(r)}${hx(g)}${hx(b)}`;
  }

  /** base scenes (8 landscape + 8 portrait) as ImageBitmaps; each card's poster = a base + its own overlay */
  async function makeBases(seed) {
    const rnd = mulberry32(seed);
    const out = { land: [], port: [] };
    for (const [key, w, h] of [["land", 1280, 720], ["port", 720, 1280]]) {
      for (let i = 0; i < 8; i++) {
        const c = new OffscreenCanvas(w, h);
        const ctx = c.getContext("2d", { willReadFrequently: true });
        paintScene(ctx, w, h, rnd, PALETTES[i]);
        out[key].push({ bmp: await createImageBitmap(c), avg: avgColorOf(ctx, w, h) });
      }
    }
    return out;
  }

  /** the media standard's card tier: 480 px on the long edge, WebP q0.8 (JPEG where WebP cannot be encoded) */
  const THUMB_EDGE = 480;

  async function posterFor(bases, i, portrait, rnd) {
    const [w, h] = portrait ? [720, 1280] : [1280, 720];
    const base = (portrait ? bases.port : bases.land)[i % 8];
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext("2d");
    // shift + mirror the base so neighbouring cards differ, then a subject block and the card number
    const dx = Math.floor(rnd() * w * 0.3);
    ctx.drawImage(base.bmp, -dx, 0);
    ctx.drawImage(base.bmp, w - dx, 0);
    ctx.fillStyle = `hsla(${Math.floor(rnd() * 360)}, 70%, 55%, 0.55)`;
    const bw = w * (0.2 + rnd() * 0.3);
    const bh = h * (0.2 + rnd() * 0.3);
    ctx.fillRect(rnd() * (w - bw), rnd() * (h - bh), bw, bh);
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = `bold ${Math.round(Math.min(w, h) * 0.18)}px sans-serif`;
    ctx.fillText(`#${i}`, w * 0.08, h * 0.9);
    const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    const s = THUMB_EDGE / Math.max(w, h);
    const tc = new OffscreenCanvas(Math.round(w * s), Math.round(h * s));
    const tctx = tc.getContext("2d");
    tctx.imageSmoothingQuality = "high";
    tctx.drawImage(c, 0, 0, tc.width, tc.height);
    let thumb = await tc.convertToBlob({ type: "image/webp", quality: 0.8 });
    if (thumb.type !== "image/webp") thumb = await tc.convertToBlob({ type: "image/jpeg", quality: 0.8 });
    return { blob, thumb, avg: base.avg, w, h };
  }

  /** real clips (MediaRecorder on a canvas stream, 6 s, H.264 MP4 at 8 Mbps where supported) — the hover preview needs decodable video */
  async function recordClip(w, h, seed, ms = 6000) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    const rnd = mulberry32(seed);
    const pal = PALETTES[seed % PALETTES.length];
    const stream = c.captureStream(30);
    // what a provider hands back: H.264 MP4 when this browser can record it, else WebM
    const mime = ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m));
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((r) => (recorder.onstop = r));
    const balls = Array.from({ length: 12 }, () => ({ x: rnd() * w, y: rnd() * h, vx: (rnd() - 0.5) * 14, vy: (rnd() - 0.5) * 14, r: 30 + rnd() * 90, c: pal[Math.floor(rnd() * 4)] }));
    // a few noise tiles blended over each frame: real footage is never flat
    const grain = [];
    for (let g = 0; g < 4; g++) {
      const t = new OffscreenCanvas(w / 4, h / 4);
      const tc = t.getContext("2d");
      const id = tc.createImageData(t.width, t.height);
      for (let i = 0; i < id.data.length; i += 4) {
        const v = Math.floor(rnd() * 255);
        id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
        id.data[i + 3] = 28;
      }
      tc.putImageData(id, 0, 0);
      grain.push(t);
    }
    let running = true;
    const draw = () => {
      if (!running) return;
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, pal[0]);
      g.addColorStop(1, pal[2]);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      for (const b of balls) {
        b.x = (b.x + b.vx + w) % w;
        b.y = (b.y + b.vy + h) % h;
        ctx.fillStyle = b.c;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#fff";
      ctx.font = "bold 96px sans-serif";
      ctx.fillText(`clip ${seed}`, 60, 160);
      if (grain) ctx.drawImage(grain[Math.floor(rnd() * grain.length)], 0, 0, w, h);
      setTimeout(draw, 33); // timers, not rAF: keeps recording in a hidden/headless page
    };
    draw();
    recorder.start(250);
    await new Promise((r) => setTimeout(r, ms));
    running = false;
    recorder.stop();
    await done;
    stream.getTracks().forEach((t) => t.stop());
    return new Blob(chunks, { type: mime.split(";")[0] });
  }

  async function blobToB64(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s);
  }

  /** the media files the bench serves from scripts/perf/out/media/ (made once, then reused): 2 portrait + 2 landscape clips, 4 images (the WAV is written by Node) */
  async function makeMedia() {
    const clips = await Promise.all([
      recordClip(1080, 1920, 1),
      recordClip(1080, 1920, 2),
      recordClip(1920, 1080, 3),
      recordClip(1920, 1080, 4),
    ]);
    const bases = await makeBases(4242);
    const rnd = mulberry32(99);
    const images = [];
    for (let i = 0; i < 4; i++) images.push((await posterFor(bases, 100 + i, false, rnd)).blob);
    const ext = (b) => (b.type.includes("mp4") ? "mp4" : "webm");
    const manifest = {
      portrait: [0, 1].map((k) => `clip-port-${k}.${ext(clips[k])}`),
      landscape: [0, 1].map((k) => `clip-land-${k}.${ext(clips[k + 2])}`),
      images: images.map((_, i) => `image-${i}.jpg`),
      clipType: clips[0].type,
      clipSeconds: 6,
    };
    // the bytes stay here; Node pulls them in chunks (one CDP message per chunk — a 30 MB reply kills the socket)
    const names = [...manifest.portrait, ...manifest.landscape, ...manifest.images];
    const blobs = [...clips, ...images];
    held.clear();
    names.forEach((n, i) => held.set(n, blobs[i]));
    return { files: names.map((n, i) => ({ name: n, bytes: blobs[i].size })), manifest };
  }

  const held = new Map();
  /** base64 of bytes [offset, offset + len) of a held media file */
  async function chunk(name, offset, len) {
    return blobToB64(held.get(name).slice(offset, offset + len));
  }

  async function mods() {
    const [ui, storage, canvasStoreM, gridM, edgeRules, ids, types, genNodeTypes, catalog, projects, pyTypes, pyCommands, pyTranscript, seqManifest, seqCommands, studioStore, canvasSeqs, tlOps, tlModel] = await Promise.all([
      import("/src/commands/ui.ts"),
      import("/src/storage/storage.ts"),
      import("/src/state/canvasStore.ts"),
      import("/src/media/gridPlace.ts"),
      import("/src/canvas/edgeRules.ts"),
      import("/src/utils/ids.ts"),
      import("/src/types.ts"),
      import("/src/plugins/gen-kit/nodeTypes.ts"),
      import("/src/plugins/gen-kit/catalog.ts"),
      import("/src/projects/projectsStore.ts"),
      import("/src/plugins/python-models/nodeTypes.ts"),
      import("/src/plugins/python-models/commands.ts"),
      import("/src/plugins/python-models/transcript.ts"),
      import("/src/plugins/sequence-node/manifest.ts"),
      import("/src/plugins/sequence-node/commands.tsx"),
      import("/src/plugins/studio/store.ts"),
      import("/src/plugins/studio/canvasSequences.ts"),
      import("/src/plugins/studio/timeline/ops.ts"),
      import("/src/plugins/studio/timeline/model.ts"),
    ]);
    return { ui, storage, canvasStoreM, gridM, edgeRules, ids, types, genNodeTypes, catalog, projects, pyTypes, pyCommands, pyTranscript, seqManifest, seqCommands, studioStore, canvasSeqs, tlOps, tlModel };
  }

  const PROMPTS = [
    "Handheld UGC shot of a young woman unboxing a skincare serum in a sunlit bathroom, natural window light, shallow depth of field, she smiles at the camera and holds the bottle up close, 9:16 vertical, realistic phone footage",
    "Close-up of hands pouring iced coffee into a glass on a wooden kitchen counter, morning light, slow motion droplets, cozy lifestyle b-roll, warm color grade",
    "Man in a gym hoodie talking to camera about his protein shake routine, casual selfie framing, slight handheld shake, bright commercial gym background",
    "Top-down flat lay of a laptop, notebook and a ceramic mug on a linen desk, a hand slides a phone into frame, soft daylight, minimal aesthetic",
  ];
  const NOTES = [
    "Brief: keep it under 8 seconds, hook in the first second, no text on screen.",
    "Client wants warmer skin tones. Try the golden-hour variant next.",
    "Reference: the bottle must face the camera at the end.",
    "Use these for the Tuesday cut. Pick two, drop the rest.",
  ];
  const WORDS = "so this is the serum I have been using every single morning and honestly my skin has never looked this good you have to try it".split(" ");

  /** a note edge: text "note-out" -> any card's "note" anchor */
  function noteEdge(m, noteId, targetId) {
    return { id: m.ids.newId("edge"), type: "flow", source: noteId, sourceHandle: "note-out", target: targetId, targetHandle: "note", data: { kind: "note" } };
  }
  /** a plugin's system ref edge "out" -> "in" (the python cards) */
  function inEdge(m, source, target) {
    return { id: m.ids.newId("edge"), type: "flow", source, sourceHandle: "out", target, targetHandle: "in", data: { kind: "ref", deletable: true, tone: "normal" } };
  }

  /** a sequence card's timeline document (the Studio's own helpers), persisted in broll-studio */
  async function makeSequenceDoc(m, canvasId, nodeId, name, clipCards) {
    const st = m.studioStore;
    await st.initStudio();
    let doc = m.canvasSeqs.buildCanvasSequence({ projectId: st.studioProjectId(), canvasId, name });
    doc = { ...doc, origin: { canvasId, nodeId } };
    const main = m.tlModel.mainTrack(doc);
    for (const c of clipCards) {
      const input = m.canvasSeqs.clipInputOfCard({ id: c.id, type: c.type, data: c.data });
      if (input) doc = m.tlOps.addClip(doc, main.id, input).doc;
    }
    await st.insertSequenceDoc(doc);
    return doc.id;
  }

  /**
   * Seed every canvas the bench needs in one go. `sizes` = the card counts (e.g. [100, 400]).
   * Canvas `bench-<n>`: half generated results (batches of 4 beside their generator, 1 in 4
   * batches images), half imported assets (a drop grid; 1 in 4 an image), plus the seed-v2
   * wiring (notes, references, piles) and the extras band. Plus `bench-empty`, and for
   * n >= 100 the same cards as a WIDE grid of bands (`bench-<n>g`).
   */
  async function seedAll({ sizes, media, projectName = "perf-bench", seed = 1234, viewportZoom = 0.6, grid = true, version = 2 }) {
    const v2 = version >= 2; // version 1 = the first bench's canvases exactly (media cards + generators + result edges; no thumbnails)
    const t0 = performance.now();
    const m = await mods();
    const P = m.projects.useProjects;
    // wait for boot
    for (let i = 0; i < 600 && !P.getState().ready; i++) await new Promise((r) => setTimeout(r, 100));
    let pid = Object.values(P.getState().projects).find((p) => p.name === projectName)?.id;
    if (!pid) {
      const r = await m.ui.run("project.create", { name: projectName, category: "Ai UGC" });
      if (!r.ok) throw new Error(`project.create failed: ${JSON.stringify(r.error)}`);
      pid = r.value.projectId;
    }
    if (P.getState().activeId !== pid) {
      const r = await m.ui.run("project.enter", { projectId: pid });
      if (!r.ok) throw new Error(`project.enter failed: ${JSON.stringify(r.error)}`);
    }
    const st = m.storage.getStorage();
    const maxN = Math.max(...sizes);
    const rnd = mulberry32(seed);
    const bases = await makeBases(seed);

    // ---- the per-card plan (deterministic), shared by every size: canvas bench-n uses cards [0, n)
    const plan = [];
    for (let i = 0; i < maxN; i++) {
      const generated = i % 2 === 0;
      const slot = Math.floor(i / 2); // index within its half
      if (generated) {
        const batch = Math.floor(slot / 4);
        const image = batch % 4 === 3;
        plan.push({ i, generated, batch, inBatch: slot % 4, kind: image ? "image" : "video", portrait: true });
      } else {
        plan.push({ i, generated, kind: slot % 4 === 3 ? "image" : "video", portrait: false });
      }
    }

    // ---- posters, their thumbnails and the clip bytes into the blob store
    let posterBytes = 0;
    let thumbBytes = 0;
    const posterKeys = [];
    const clipPort = await Promise.all(media.portrait.map(async (f) => (await fetch(`/scripts/perf/out/media/${f}`)).blob()));
    let clipBytes = 0;
    const writes = [];
    const flush = async () => {
      await Promise.all(writes.splice(0));
    };
    for (const p of plan) {
      const poster = await posterFor(bases, p.i, p.portrait, rnd);
      posterBytes += poster.blob.size;
      const key = `poster:bench:${p.i}`;
      posterKeys.push({ key, avg: poster.avg, w: poster.w, h: poster.h });
      writes.push(st.setPoster(key, poster.blob));
      if (v2) {
        writes.push(st.setPoster(`thumb:${key}`, poster.thumb));
        thumbBytes += poster.thumb.size;
      }
      if (p.generated && p.kind === "video") {
        const clip = clipPort[p.i % 2];
        clipBytes += clip.size;
        writes.push(st.setPoster(`genvid:bench:${p.i}`, clip));
      }
      if (writes.length >= 24) await flush();
    }
    await flush();

    const videoType = m.genNodeTypes.generatorTypeId("video");
    const imageType = m.genNodeTypes.generatorTypeId("image");
    const card916 = { w: 176, h: 313 }; // a 9:16 result card (the genImage / genVideo manifests' RESULT_BOX; the load re-derives it anyway)
    const assetCard = { width: 272, height: 189 }; // controller.cardSizeFor(1280, 720)
    const made = [];
    const counts = {};

    for (const n of sizes) {
      const nodes = [];
      const edges = [];
      const kinds = {};
      const add = (node) => {
        nodes.push(node);
        kinds[node.type] = (kinds[node.type] ?? 0) + 1;
        return node;
      };
      const cards = plan.slice(0, n);
      // generated half: rows of 2 blocks, a block = generator + its 4 results
      const genCards = cards.filter((p) => p.generated);
      const batches = new Map();
      for (const p of genCards) {
        if (!batches.has(p.batch)) batches.set(p.batch, []);
        batches.get(p.batch).push(p);
      }
      // BANDS, so any view holds both kinds: band b = one row of two generator blocks (8 results),
      // then one row of 8 imported cards on the drop grid's cell size (CELL_W x CELL_H)
      const BLOCK_W = 380 + 64 + 4 * (card916.w + 24) + 120;
      const ROW_H = card916.h + 90;
      const BAND_H = ROW_H + m.gridM.CELL_H;
      const genIdOfBatch = new Map();
      for (const [b, items] of batches) {
        const col = b % 2;
        const row = Math.floor(b / 2);
        const gx = col * BLOCK_W;
        const gy = row * BAND_H;
        const kind = items[0].kind;
        const typeId = kind === "image" ? imageType : videoType;
        const genId = m.ids.newId(typeId.split(".").pop());
        genIdOfBatch.set(b, { genId, kind, row, col });
        const gdata = { ...m.canvasStoreM.defaultGenData(typeId), prompt: PROMPTS[b % PROMPTS.length], batch: 4 };
        add({ id: genId, type: typeId, position: { x: gx, y: gy }, data: gdata, width: 380 });
        // seed v2: a text note under every generator, attached to it (a note edge)
        if (v2) {
          const noteId = m.ids.newId("text");
          add({ id: noteId, type: "text", position: { x: gx, y: gy + 285 }, data: { text: NOTES[b % NOTES.length] } });
          edges.push(noteEdge(m, noteId, genId));
        }
        const batchId = m.ids.newId("batch");
        // seed v2: image batches from the 4th band row on are PILED (the app's collapsed pile: a cascade, the top card wears the count)
        const piled = v2 && kind === "image" && row >= 3;
        for (const p of items) {
          const pk = posterKeys[p.i];
          const pos = piled ? { x: gx + 380 + 64 + p.inBatch * 10, y: gy + p.inBatch * 10 } : { x: gx + 380 + 64 + p.inBatch * (card916.w + 24), y: gy };
          const id = m.ids.newId(kind === "image" ? "genimg" : "genvid");
          const common = { status: "ready", genId, batchId, prompt: gdata.prompt, name: `${kind === "image" ? "Image" : "Video"} ${p.i}`, picked: false, width: pk.w, height: pk.h, avgColor: pk.avg, ...(piled ? { stacked: true } : {}) };
          const data =
            kind === "image"
              ? { ...common, model: m.catalog.defaultImageModelId(), aspect: "9:16", blobKey: pk.key }
              : { ...common, videoModel: m.catalog.defaultVideoModelId(), durationSec: media.clipSeconds, aspect: "9:16", blobKey: `genvid:bench:${p.i}`, posterKey: pk.key };
          add({ id, type: kind === "image" ? "genImage" : "genVideo", position: pos, data, width: card916.w, height: card916.h });
          edges.push(m.edgeRules.resultEdge(genId, id));
        }
      }
      // imported half: 8 per row on the drop grid cell (GRID_COLS x CELL_W), under each generated row
      const assetCards = cards.filter((p) => !p.generated);
      const spots = assetCards.map((_, k) => ({ x: (k % m.gridM.GRID_COLS) * m.gridM.CELL_W, y: Math.floor(k / m.gridM.GRID_COLS) * BAND_H + ROW_H }));
      const assetNodes = [];
      assetCards.forEach((p, k) => {
        const pk = posterKeys[p.i];
        const video = p.kind === "video";
        assetNodes.push(
          add({
            id: m.ids.newId("asset"),
            type: "asset",
            position: spots[k],
            width: assetCard.width,
            height: assetCard.height,
            data: {
              path: `/scripts/perf/out/media/${video ? media.landscape[p.i % 2] : media.images[p.i % 4]}`,
              name: `${video ? "clip" : "photo"}_${String(p.i).padStart(4, "0")}.${video ? "mp4" : "jpg"}`,
              kind: p.kind,
              status: "ready",
              origin: "uploaded",
              durationSec: video ? media.clipSeconds : undefined,
              width: pk.w,
              height: pk.h,
              posterKey: pk.key,
              avgColor: pk.avg,
            },
          }),
        );
      });
      // seed v2: every generator gets a reference picture from its band's asset row (asset slots 3 and 7 of a row are images):
      // an image generator on its "ref" port, a video generator on "ref" / "frameFirst" / "frameLast" in turn
      let refs = 0;
      for (const [, g] of v2 ? genIdOfBatch : []) {
        const k = g.row * m.gridM.GRID_COLS + (g.col === 0 ? 3 : 7);
        const src = assetNodes[k];
        if (!src || src.data.kind !== "image") continue;
        const slot = g.kind === "image" ? undefined : [undefined, "first", "last"][g.row % 3];
        edges.push(m.edgeRules.refEdge(src.id, g.genId, slot));
        refs++;
      }
      // the extras band, under everything: one of every other node type (seed v2)
      let seqId = null;
      let seqClips = [];
      if (v2) {
        const bands = 1 + Math.max(...nodes.map((nd) => Math.floor(nd.position.y / BAND_H)));
        const ey = bands * BAND_H;
        const videoAssets = assetNodes.filter((a) => a.data.kind === "video");
        const src = videoAssets[0];
        seqId = m.ids.newId("seq");
        seqClips = videoAssets.slice(0, 3);
        // the box an older save holds (the retired SEQ_SIZE, 264 x 420); loadDoc derives the declared 280 x 360, as for the py cards below
        add({ id: seqId, type: m.seqManifest.NODE_SEQUENCE, position: { x: 0, y: ey }, width: 264, height: 420, data: { name: "Sequence 01", sequenceId: "", status: "ready" } });
        const audioId = m.ids.newId("audio");
        add({ id: audioId, type: m.pyTypes.NODE_AUDIO, position: { x: 360, y: ey }, width: 300, height: 150, data: m.pyCommands.audioCardData(src, `${src.data.name} · audio`) });
        edges.push(inEdge(m, src.id, audioId));
        const trId = m.ids.newId("transcribe");
        add({ id: trId, type: m.pyTypes.NODE_TRANSCRIBE, position: { x: 720, y: ey }, width: 290, height: 214, data: { model: "auto", language: "auto", separateVocals: "auto", status: "idle" } });
        edges.push(inEdge(m, audioId, trId));
        const words = WORDS.map((text, w) => ({ text, start: Math.round(w * 0.22 * 100) / 100, end: Math.round((w * 0.22 + 0.2) * 100) / 100, prob: 0.9 }));
        const tsId = m.ids.newId("transcript");
        const tsH = Math.round(320 * Math.min(src.data.height / src.data.width, 1.2)) + 64;
        add({
          id: tsId,
          type: m.pyTypes.NODE_TRANSCRIPT,
          position: { x: 1070, y: ey },
          width: 320,
          height: tsH,
          data: { ...m.pyTranscript.mirrorMedia(src.data), name: `${src.data.name} · words`, status: "ready", sourceNodeId: src.id, transcriberId: trId, language: "en", languageProb: 0.99, model: "base", device: "cpu", vocalsSeparated: false, words, segments: [{ start: 0, end: words[words.length - 1].end, text: WORDS.join(" ") }], transcribedAt: 1 },
        });
        edges.push(m.edgeRules.resultEdge(trId, tsId));
        const tsNote = m.ids.newId("text");
        add({ id: tsNote, type: "text", position: { x: 1070, y: ey + tsH + 40 }, data: { text: "Subtitles: burn these in for the TikTok cut." } });
        edges.push(noteEdge(m, tsNote, tsId));
        const soundId = m.ids.newId("asset");
        add({ id: soundId, type: "asset", position: { x: 1450, y: ey }, width: 300, height: 150, data: { path: `/scripts/perf/out/media/${media.audio[0]}`, name: "voiceover_take2.wav", kind: "audio", status: "ready", origin: "uploaded", durationSec: media.audioSeconds } });
        const ghostId = m.ids.newId("ghost");
        add({ id: ghostId, type: "bench.retiredPlugin", position: { x: 1810, y: ey }, width: 240, height: 120, data: { name: "A card from a removed plugin", payload: { keep: [1, 2, 3] } } });
      }
      const doc = {
        schemaVersion: m.types.SCHEMA_VERSION,
        id: m.ids.newId("canvas"),
        name: `bench-${n}`,
        projectId: pid,
        viewport: { x: 60, y: 60, zoom: viewportZoom },
        nodes,
        edges,
        updatedAt: Date.now(),
      };
      if (seqId) nodes.find((x) => x.id === seqId).data.sequenceId = await makeSequenceDoc(m, doc.id, seqId, "Sequence 01", seqClips);
      await st.saveCanvas(doc);
      counts[`bench-${n}`] = kinds;
      made.push({ id: doc.id, name: doc.name, nodes: nodes.length, edges: edges.length, generators: batches.size, results: genCards.length, assets: assetCards.length, refs, kinds });
      // the same cards as a WIDE grid of bands (`bench-<n>g`), so a zoomed-out view holds as many as possible
      if (grid && n >= 100) {
        const BAND_W = Math.max(2 * BLOCK_W, m.gridM.GRID_COLS * m.gridM.CELL_W) + 200;
        const nb = 1 + Math.max(...nodes.map((nd) => Math.floor(nd.position.y / BAND_H)));
        let C = 1;
        let best = Infinity;
        for (let c = 1; c <= nb; c++) {
          const aspect = (c * BAND_W) / (Math.ceil(nb / c) * BAND_H);
          const err = Math.abs(Math.log(aspect / 1.92));
          if (err < best) {
            best = err;
            C = c;
          }
        }
        const idOf = (id) => `${id}g`;
        const REF_FIELDS = ["genId", "sourceNodeId", "transcriberId"];
        const gdocId = m.ids.newId("canvas");
        const gnodes = nodes.map((nd) => {
          const band = Math.floor(nd.position.y / BAND_H);
          const col = band % C;
          const row = Math.floor(band / C);
          const data = { ...nd.data };
          for (const f of REF_FIELDS) if (typeof data[f] === "string" && data[f]) data[f] = idOf(data[f]);
          return { ...nd, id: idOf(nd.id), data, position: { x: nd.position.x + col * BAND_W, y: nd.position.y - band * BAND_H + row * BAND_H } };
        });
        const gseq = seqId ? gnodes.find((x) => x.id === idOf(seqId)) : null;
        if (gseq) gseq.data = { ...gseq.data, sequenceId: await makeSequenceDoc(m, gdocId, gseq.id, "Sequence 01", seqClips.map((c) => ({ ...c, id: idOf(c.id) }))) };
        const gedges = edges.map((e) => ({ ...e, id: idOf(e.id), source: idOf(e.source), target: idOf(e.target) }));
        const gdoc = { ...doc, id: gdocId, name: `bench-${n}g`, nodes: gnodes, edges: gedges, updatedAt: Date.now() };
        await st.saveCanvas(gdoc);
        const rows = Math.ceil(nb / C);
        made.push({ id: gdoc.id, name: gdoc.name, nodes: gnodes.length, edges: gedges.length, grid: { cols: C, rows, worldW: C * BAND_W, worldH: rows * BAND_H } });
      }
    }

    // the project's first canvas (made by project.enter) becomes bench-empty and the one that opens on entry
    const metas = (await st.listCanvases()).filter((x) => x.projectId === pid);
    let empty = metas.find((x) => x.name === "bench-empty") ?? metas.find((x) => !made.some((mm) => mm.id === x.id));
    if (empty) {
      const cs = m.canvasStoreM.canvasStore.getState();
      if (cs.id === empty.id) {
        // it is the OPEN canvas: rename through the controller so the in-memory store and storage agree
        const controller = await import("/src/state/controller.ts");
        if (cs.name !== "bench-empty") controller.renameActiveCanvas("bench-empty");
        await controller.saveNow();
      } else {
        const doc = await st.loadCanvas(empty.id);
        if (doc.name !== "bench-empty") await st.saveCanvas({ ...doc, name: "bench-empty", nodes: [], edges: [], updatedAt: Date.now() });
      }
    }
    const ix = await st.getIndex();
    const order = [...ix.order.filter((id) => !made.some((mm) => mm.id === id))];
    if (empty && !order.includes(empty.id)) order.push(empty.id);
    for (const mm of made) order.push(mm.id);
    await st.setIndex({ order, activeId: empty ? empty.id : ix.activeId });

    return {
      seedVersion: v2 ? 2 : 1,
      projectId: pid,
      canvases: made,
      posters: plan.length,
      posterAvgKb: Math.round(posterBytes / plan.length / 1024),
      thumbAvgKb: Math.round(thumbBytes / plan.length / 1024),
      clipBytesMb: Math.round(clipBytes / 1048576),
      ms: Math.round(performance.now() - t0),
    };
  }

  window.__benchSeed = { makeMedia, chunk, seedAll };
})();
