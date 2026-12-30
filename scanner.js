/* =========================================================
   LEITOR DE CARTAS POKÉMON POR CÂMERA (módulo reutilizável)
   - Lê o rodapé esquerdo: "G MEG PT 001/132" -> sigla, número e total
   - Lê o nome no topo e confere com o nome oficial (TCGdex)
   - Para cartas sem sigla impressa (antes de Escarlate e Violeta),
     usa o total impresso (/202) para achar a coleção e o nome para desempatar
   Uso:
     await CardScanner.init({ collections, onProgress })
     const r = await CardScanner.readCard(canvasDaCarta)
   collections = [[sigla, nome, setId, serie, total], ...]  (mesmo formato do Bulk)
   ========================================================= */
window.CardScanner = (() => {
  "use strict";
  const TESSERACT = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  const API = "https://api.tcgdex.net/v2/";
  const LANG_CODES = ["PT", "EN", "P", "PI", "P7", "FT", "ES", "FR", "DE", "IT"];

  let codeWorker = null, nameWorker = null, ready = null;
  let cols = [], bySigla = new Map(), byId = new Map(), official = new Map();
  const nameCache = new Map();

  const plain = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

  function loadScript(src) {
    return new Promise((res, rej) => {
      if (window.Tesseract) return res();
      const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Não foi possível carregar o leitor (sem internet?)."));
      document.head.appendChild(s);
    });
  }

  function setCollections(list) {
    cols = (list || []).map(c => Array.isArray(c) ? { sigla: String(c[0] || "").toUpperCase(), name: c[1], setId: c[2], serie: c[3], total: Number(c[4]) || 0 } : c);
    bySigla = new Map(cols.map(c => [c.sigla, c]));
    byId = new Map(cols.map(c => [c.setId, c]));
  }

  async function loadOfficialCounts() {
    for (const lang of ["en", "pt"]) {
      try {
        const r = await fetch(API + lang + "/sets");
        if (!r.ok) continue;
        (await r.json()).forEach(s => { if (s.cardCount && s.cardCount.official && !official.has(s.id)) official.set(s.id, Number(s.cardCount.official)); });
      } catch (e) { /* segue sem os totais */ }
    }
  }

  function init(opts = {}) {
    if (opts.collections) setCollections(opts.collections);
    if (ready) return ready;
    const progress = opts.onProgress || (() => {});
    ready = (async () => {
      progress("Baixando o leitor…");
      await loadScript(TESSERACT);
      const logger = m => { if (m.status && m.progress != null) progress(m.status + " " + Math.round(m.progress * 100) + "%"); };
      const counts = loadOfficialCounts();
      codeWorker = await Tesseract.createWorker("eng", 1, { logger });
      await codeWorker.setParameters({ tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/ ", tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });
      nameWorker = await Tesseract.createWorker("por", 1, { logger });
      await nameWorker.setParameters({ tessedit_pageseg_mode: "6" });
      await counts;
      progress("");
    })();
    ready.catch(() => { ready = null; });
    return ready;
  }

  /* ---------- Imagem ---------- */
  // Recorta uma região (frações da carta), amplia e passa para tons de cinza com contraste.
  function crop(card, r, targetW, invertAuto = true) {
    const sx = Math.round(r.x * card.width), sy = Math.round(r.y * card.height);
    const sw = Math.round(r.w * card.width), sh = Math.round(r.h * card.height);
    const scale = Math.max(1, Math.min(4, targetW / sw));
    const c = document.createElement("canvas");
    c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
    const g = c.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingQuality = "high";
    g.drawImage(card, sx, sy, sw, sh, 0, 0, c.width, c.height);
    const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
    let min = 255, max = 0, sum = 0;
    const gray = new Uint8ClampedArray(d.length / 4);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      const v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      gray[j] = v; sum += v; if (v < min) min = v; if (v > max) max = v;
    }
    const mean = sum / gray.length, invert = invertAuto && mean < 110; // texto claro em fundo escuro (cartas full art)
    const span = Math.max(1, max - min);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      let v = (gray[j] - min) * 255 / span;
      if (invert) v = 255 - v;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  // Regiões na carta (proporções do padrão atual da Pokémon Company)
  const CODE_BOXES = [
    { x: 0.00, y: 0.885, w: 0.56, h: 0.105 },
    { x: 0.00, y: 0.845, w: 0.70, h: 0.155 }
  ];
  const NAME_BOX = { x: 0.04, y: 0.02, w: 0.68, h: 0.10 };

  /* ---------- Texto ---------- */
  const digitFix = s => s.replace(/[OQD]/g, "0").replace(/[IL|]/g, "1").replace(/S/g, "5").replace(/B/g, "8").replace(/Z/g, "2").replace(/G/g, "6");

  function parseCode(text) {
    const lines = String(text || "").toUpperCase().split(/\n/);
    for (const raw of lines) {
      const line = raw.replace(/[^A-Z0-9/ ]/g, " ").replace(/\s+/g, " ").trim();
      const m = line.match(/([0-9OQDILSBZG]{1,3})\s?\/\s?([0-9OQDILSBZG]{2,3})(?![0-9])/);
      if (!m) continue;
      const number = digitFix(m[1]), total = digitFix(m[2]);
      if (!/^\d+$/.test(number) || !/^\d+$/.test(total)) continue;
      const before = line.slice(0, m.index).trim().split(" ").filter(Boolean);
      let sigla = "";
      for (let i = before.length - 1; i >= 0; i--) {
        const t = before[i];
        if (LANG_CODES.includes(t)) continue;
        if (/^[A-Z][A-Z0-9]{1,3}$/.test(t) && !/^\d+$/.test(t)) { sigla = t; break; }
      }
      return { sigla, number: String(Number(number)).padStart(3, "0"), total: Number(total), line };
    }
    return null;
  }

  function lev(a, b) {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  // Quanto o nome oficial aparece dentro do texto lido (0 a 1)
  function nameScore(expected, text) {
    const e = plain(expected), t = plain(text);
    if (!e || !t) return 0;
    if (t.includes(e)) return 1;
    let best = 0;
    for (let len = Math.max(1, e.length - 2); len <= e.length + 2; len++) {
      for (let i = 0; i + len <= t.length; i++) best = Math.max(best, 1 - lev(e, t.slice(i, i + len)) / e.length);
    }
    return Math.max(0, best);
  }

  async function cardName(id) {
    if (nameCache.has(id)) return nameCache.get(id);
    const p = (async () => {
      for (const lang of ["pt", "en"]) {
        try { const r = await fetch(API + lang + "/cards/" + encodeURIComponent(id)); if (r.ok) { const j = await r.json(); return { name: j.name, lang, image: j.image ? j.image + "/low.webp" : "" }; } } catch (e) {}
      }
      return null;
    })();
    nameCache.set(id, p);
    return p;
  }

  // Coleções possíveis para o que foi lido no rodapé
  function candidates(code) {
    let list = [];
    if (code.sigla) {
      const exact = bySigla.get(code.sigla);
      if (exact) list = [exact];
      else list = cols.filter(c => c.sigla.length === code.sigla.length && lev(c.sigla, code.sigla) === 1);
    }
    const fitsTotal = c => !official.has(c.setId) || official.get(c.setId) === code.total;
    if (list.length) {
      const ok = list.filter(fitsTotal);
      if (ok.length) list = ok;
    } else {
      list = cols.filter(c => official.get(c.setId) === code.total);
    }
    return list.filter(c => !c.total || Number(code.number) <= c.total).slice(0, 6);
  }

  async function ocr(worker, canvas) {
    const r = await worker.recognize(canvas);
    return { text: r.data.text || "", conf: r.data.confidence || 0 };
  }

  /**
   * Lê uma carta já recortada (canvas com a carta inteira, em pé).
   * Retorna { ok, card:{ id, sigla, number, name, image }, nameScore, code, nameText, debug }
   */
  async function readCard(card, opts = {}) {
    await init();
    const debug = { crops: [], code: [], t0: performance.now() };
    let code = null;
    for (const box of CODE_BOXES) {
      const c = crop(card, box, 1500);
      debug.crops.push(c);
      const r = await ocr(codeWorker, c);
      debug.code.push(r.text.trim());
      code = parseCode(r.text);
      if (code) break;
    }
    if (!code) return { ok: false, reason: "Não achei o número da carta no canto inferior esquerdo.", debug };

    const nameCrop = crop(card, NAME_BOX, 1200);
    debug.crops.push(nameCrop);
    const nameText = (await ocr(nameWorker, nameCrop)).text.replace(/\s+/g, " ").trim();
    debug.nameText = nameText;

    const cands = candidates(code);
    if (!cands.length) return { ok: false, reason: `Li "${code.line}", mas não reconheci a coleção.`, code, nameText, debug };
    const found = [];
    for (const c of cands) {
      const id = c.setId + "-" + code.number;
      const info = await cardName(id);
      if (info) found.push({ id, sigla: c.sigla, setName: c.name, number: code.number, name: info.name, image: info.image, score: nameScore(info.name, nameText) });
    }
    if (!found.length) return { ok: false, reason: `A carta ${code.sigla || ""} ${code.number} não foi encontrada no catálogo.`, code, nameText, debug };
    found.sort((a, b) => b.score - a.score);
    const best = found[0];
    debug.ms = Math.round(performance.now() - debug.t0);
    return {
      ok: true, card: best, nameScore: best.score,
      nameMatch: best.score >= 0.7, others: found.slice(1), code, nameText, debug
    };
  }

  return { init, setCollections, readCard, parseCode, nameScore, crop, get officialCount() { return official.size; } };
})();
