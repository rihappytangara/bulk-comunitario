/* =========================================================
   BULK COMUNITÁRIO V3 — app do cliente
   Etapas: login → deixar (sigla + número) → retirar (catálogo) → confirmar
   ========================================================= */
(() => {
  "use strict";
  const cfg = window.BULK_CONFIG || {};
  const $ = id => document.getElementById(id);
  const TCG = "https://api.tcgdex.net/v2/";
  const PAGE = 30;
  const TYPE_ORDER = ["Planta", "Fogo", "Água", "Raio", "Psíquico", "Lutador", "Sombrio", "Incolor", "Dragão", "Metal", "Fada", "Treinador", "Energia"];
  const TYPE_ICON = { Planta: "🌿", Fogo: "🔥", "Água": "💧", Raio: "⚡", "Psíquico": "🔮", Lutador: "👊", Sombrio: "🌑", Incolor: "⭐", "Dragão": "🐉", Metal: "⚙️", Fada: "✨", Treinador: "🧑", Energia: "🔋" };

  const state = {
    session: null, me: null,
    collections: [], bySigla: new Map(), bySetId: new Map(),
    stock: [], stockById: new Map(), stockReady: false, stockError: "",
    deposit: [], withdraw: new Map(),
    screen: "login", authMode: "login",
    filters: { name: "", sigla: "", type: "", sort: "set" }, limit: PAGE,
    preview: null, previewQty: 1
  };

  /* ---------- Utilidades ---------- */
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const plain = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const brl = v => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const digits = s => String(s || "").replace(/\D/g, "");
  const padLocal = n => { const v = String(n || "").trim().toUpperCase().replace(/\s+/g, ""); return /^\d+$/.test(v) ? String(Number(v)).padStart(3, "0") : v; };
  const shortNum = id => String(id || "").split("-").pop();
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(16).slice(2));
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  let toastTimer;
  function toast(text, error) {
    const t = $("toast");
    t.textContent = text; t.className = "toast" + (error ? " error" : ""); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }
  /* Telefone: sempre DDD + 9 + 8 dígitos. Aceita o que o celular preenche (+55, 0, operadora). */
  const DDDS = "11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99".split(" ");
  function phoneDigits(v) {
    let d = digits(v).replace(/^0+/, "");
    if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
    else if (d.length === 13) d = d.slice(2);
    return d;
  }
  function checkPhone(v, final) {
    const d = phoneDigits(v);
    if (!d) return { ok: false, msg: final ? "Informe o WhatsApp com DDD." : "" };
    if (d.length >= 2 && !DDDS.includes(d.slice(0, 2))) return { ok: false, msg: `O DDD ${d.slice(0, 2)} não existe.` };
    if (d.length >= 3 && "2345".includes(d[2])) return { ok: false, msg: "Esse parece um telefone fixo. Use o celular com WhatsApp." };
    if (d.length < 10 || (d.length === 10 && d[2] === "9" && !final)) return { ok: false, msg: final ? "Número incompleto. Use DDD + 9 dígitos." : "", partial: true };
    if (d.length === 10) return { ok: false, msg: `Faltou o 9 do celular: (${d.slice(0, 2)}) 9${d.slice(2, 6)}-${d.slice(6)}` };
    if (d.length !== 11) return { ok: false, msg: "Número com dígitos a mais. Digite só o DDD e o celular." };
    if (!DDDS.includes(d.slice(0, 2))) return { ok: false, msg: `O DDD ${d.slice(0, 2)} não existe.` };
    if (d[2] !== "9") return { ok: false, msg: "Use um celular com WhatsApp: depois do DDD vem o 9." };
    return { ok: true, value: d, msg: "" };
  }
  function maskPhone(v) {
    const d = digits(v).slice(0, 11);
    if (d.length <= 2) return d ? "(" + d : "";
    if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
  }
  function formatPhoneInput(el) {
    const raw = digits(el.value);
    // Enquanto pode ser um número com +55 (ou 0/operadora), não corta: mostra cru até dar para decidir.
    const d = raw.length > 11 || /^0/.test(raw) ? phoneDigits(raw) : raw;
    el.value = d.length > 11 ? "+" + raw : maskPhone(d);
    const c = checkPhone(el.value), hint = $("phone-check");
    hint.className = "phone-check" + (c.ok ? " ok" : c.msg ? " bad" : "");
    hint.textContent = c.ok ? `✓ WhatsApp: (${c.value.slice(0, 2)}) ${c.value.slice(2, 7)}-${c.value.slice(7)}` : (c.msg || "Só DDD + número. Não precisa colocar o 55.");
  }
  function imgTag(src, label, cls = "") {
    const ph = `<div class='thumb-ph ${cls}'>${esc(label)}</div>`;
    if (!src) return ph;
    // Se a imagem em português não existir, tenta a versão em inglês; depois mostra a etiqueta.
    return `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy" decoding="async" data-label="${esc(label)}" onerror="window.__bulkImgFail(this)">`;
  }
  window.__bulkImgFail = img => {
    if (img.src.includes("/pt/") && !img.dataset.tried) { img.dataset.tried = "1"; img.src = img.src.replace("/pt/", "/en/"); return; }
    const div = document.createElement("div");
    div.className = "thumb-ph " + img.className; div.textContent = img.dataset.label || "Carta";
    img.replaceWith(div);
  };

  /* ---------- Comunicação com o Apps Script ---------- */
  const pending = new Map();
  window.addEventListener("message", event => {
    const d = event.data;
    if (!d || !d.type) return;
    if (d.type === "BULK_MOVEMENT_RESPONSE" && pending.has(d.requestId)) {
      const p = pending.get(d.requestId); pending.delete(d.requestId); p.done(d);
    }
    if (d.type === "BULK_STOCK_RESPONSE" && d.requestId === state.stockRequestId) receiveStock(d);
  });

  function api(action, payload = {}) {
    return new Promise((resolve, reject) => {
      if (!cfg.APPS_SCRIPT_URL) return reject(new Error("Sistema não configurado."));
      const requestId = payload.requestId || uid();
      const name = "f" + requestId.replace(/[^a-z0-9]/gi, "");
      const frame = document.createElement("iframe");
      frame.name = name; frame.className = "hidden"; frame.setAttribute("aria-hidden", "true");
      const form = document.createElement("form");
      form.method = "post"; form.action = cfg.APPS_SCRIPT_URL; form.target = name; form.className = "hidden";
      const input = document.createElement("input");
      input.type = "hidden"; input.name = "payload";
      input.value = JSON.stringify(Object.assign({}, payload, { action, requestId }));
      form.appendChild(input);
      document.body.append(frame, form);
      const cleanup = () => { setTimeout(() => { frame.remove(); form.remove(); }, 500); };
      const timer = setTimeout(() => {
        if (!pending.has(requestId)) return;
        pending.delete(requestId); cleanup();
        reject(new Error("O servidor não respondeu. Verifique sua internet e tente de novo."));
      }, 30000);
      pending.set(requestId, {
        done: data => {
          clearTimeout(timer); cleanup();
          if (data.ok) resolve(data);
          else {
            const err = new Error(data.message || "Não foi possível concluir.");
            if (/Sessão expirada/i.test(err.message)) { logout(); toast("Sua sessão expirou. Entre novamente.", true); }
            reject(err);
          }
        }
      });
      form.submit();
    });
  }

  /* ---------- Estoque e coleções ---------- */
  function loadStock() {
    state.stockReady = false; state.stockError = "";
    state.stockRequestId = uid();
    const url = new URL(cfg.APPS_SCRIPT_URL);
    url.searchParams.set("action", "stock");
    url.searchParams.set("requestId", state.stockRequestId);
    url.searchParams.set("t", Date.now());
    $("stock-frame").src = url.toString();
    clearTimeout(state.stockTimer);
    state.stockTimer = setTimeout(() => {
      if (state.stockReady) return;
      state.stockError = "Não foi possível carregar o Bulk. Verifique sua internet.";
      renderStock(); renderDepositInputs();
    }, 30000);
  }

  function receiveStock(d) {
    clearTimeout(state.stockTimer);
    if (!d.ok) { state.stockError = d.message || "Erro ao carregar o Bulk."; renderStock(); return; }
    state.collections = (d.collections || []).map(c => ({ sigla: c[0], name: c[1], setId: c[2], serie: c[3], total: Number(c[4]) || 0 }));
    state.bySigla = new Map(); state.bySetId = new Map();
    state.collections.forEach(c => { if (!state.bySigla.has(c.sigla)) state.bySigla.set(c.sigla, c); if (!state.bySetId.has(c.setId)) state.bySetId.set(c.setId, c); });
    state.stock = (d.stock || []).map(s => Object.assign({}, s, { quantity: Number(s.quantity) || 0 }));
    state.stockById = new Map(state.stock.map(s => [s.id, s]));
    if (d.weeklyLimit) cfg.WEEKLY_LIMIT = d.weeklyLimit;
    state.stockReady = true;
    // Retiradas escolhidas que não estão mais disponíveis são ajustadas.
    for (const [id, q] of state.withdraw) {
      const s = state.stockById.get(id);
      if (!s) state.withdraw.delete(id); else if (q > s.quantity) state.withdraw.set(id, s.quantity);
    }
    fillSiglaFilter(); renderStock(); renderDepositInputs(); updateBar();
  }

  /* ---------- Navegação entre telas ---------- */
  const STEPS = ["deposit", "withdraw", "confirm"];
  function show(screen, push = true) {
    if (screen !== "login" && !state.session) screen = "login";
    state.screen = screen;
    document.querySelectorAll(".screen").forEach(s => { s.hidden = s.dataset.screen !== screen; });
    const inFlow = STEPS.includes(screen);
    $("stepper").hidden = !inFlow;
    $("actionbar").hidden = !inFlow;
    $("profile-button").hidden = !state.session || screen === "login";
    const idx = STEPS.indexOf(screen);
    document.querySelectorAll(".step-dot").forEach(dot => {
      const i = STEPS.indexOf(dot.dataset.step);
      dot.classList.toggle("active", i === idx);
      dot.classList.toggle("done", idx > -1 && i < idx);
    });
    if (screen === "withdraw") renderStock();
    if (screen === "confirm") renderConfirm();
    if (screen === "profile") loadProfile();
    updateBar();
    window.scrollTo(0, 0);
    if (push) history.pushState({ screen }, "", "#" + screen);
  }
  window.addEventListener("popstate", e => {
    const target = (e.state && e.state.screen) || (state.session ? "deposit" : "login");
    show(target, false);
  });

  function updateBar() {
    const info = $("actionbar-info"), next = $("next-button"), back = $("back-button");
    const dep = depositTotal(), wd = withdrawTotal(), allow = allowance();
    back.hidden = state.screen === "deposit";
    next.disabled = false;
    if (state.screen === "deposit") {
      info.innerHTML = `<strong>${dep} carta(s) para deixar</strong>${dep ? "Toque em Continuar para escolher" : "Adicione pelo menos uma carta"}`;
      next.textContent = "Continuar"; next.disabled = dep < 1;
    } else if (state.screen === "withdraw") {
      const over = wd > allow;
      info.innerHTML = `<strong>${wd} de ${allow} escolhida(s)</strong>` + (over ? `<span class="warn">Remova ${wd - allow} carta(s)</span>` : `Deixando ${dep} carta(s)`);
      next.textContent = wd ? "Continuar" : "Só deixar"; next.disabled = over;
    } else if (state.screen === "confirm") {
      info.innerHTML = `<strong>Deixar ${dep} · Retirar ${wd}</strong>Confira e envie`;
      next.textContent = "Enviar troca";
    }
  }

  $("next-button").addEventListener("click", () => {
    if (state.screen === "deposit") show("withdraw");
    else if (state.screen === "withdraw") show("confirm");
    else if (state.screen === "confirm") submit();
  });
  $("back-button").addEventListener("click", () => history.back());
  $("profile-button").addEventListener("click", () => show("profile"));

  /* ---------- Login e cadastro ---------- */
  function setAuthMode(mode) {
    state.authMode = mode;
    document.querySelectorAll("[data-auth]").forEach(t => t.classList.toggle("active", t.dataset.auth === mode));
    const signup = mode === "signup";
    $("field-name").hidden = !signup; $("field-pin2").hidden = !signup;
    $("pin-label").textContent = signup ? "Crie um PIN de 4 números" : "PIN de 4 números";
    $("auth-pin").autocomplete = signup ? "new-password" : "current-password";
    $("auth-submit").textContent = signup ? "Criar cadastro" : "Entrar";
    $("auth-hint").textContent = signup ? "Guarde seu PIN: ele será pedido sempre que você entrar em um aparelho novo." : "Esqueceu o PIN? Fale com a equipe da loja para liberar um novo.";
    $("auth-message").textContent = "";
  }
  document.querySelectorAll("[data-auth]").forEach(t => t.addEventListener("click", () => setAuthMode(t.dataset.auth)));
  $("auth-phone").addEventListener("input", e => formatPhoneInput(e.target));
  $("auth-phone").addEventListener("blur", e => {
    const c = checkPhone(e.target.value, true);
    if (c.ok) { e.target.value = maskPhone(c.value); formatPhoneInput(e.target); }
    else if (digits(e.target.value)) { $("phone-check").className = "phone-check bad"; $("phone-check").textContent = c.msg; }
  });
  ["auth-pin", "auth-pin2"].forEach(id => $(id).addEventListener("input", e => { e.target.value = digits(e.target.value).slice(0, 4); }));

  $("auth-form").addEventListener("submit", async e => {
    e.preventDefault();
    const msg = $("auth-message"); msg.className = "message"; msg.textContent = "";
    const pc = checkPhone($("auth-phone").value, true), phone = pc.value, pin = $("auth-pin").value, signup = state.authMode === "signup";
    const name = $("auth-name").value.trim().replace(/\s+/g, " ");
    if (signup && name.length < 3) return (msg.textContent = "Informe seu nome completo.");
    if (!pc.ok) return (msg.textContent = pc.msg || "Informe o WhatsApp com DDD e 9 dígitos, ex.: (65) 99999-9999.");
    if (!/^\d{4}$/.test(pin)) return (msg.textContent = "O PIN precisa ter 4 números.");
    if (signup && pin !== $("auth-pin2").value) return (msg.textContent = "Os dois PINs não são iguais.");
    const btn = $("auth-submit"); btn.disabled = true; btn.textContent = "Aguarde…";
    try {
      const r = await api(signup ? "signup" : "clientLogin", { phone, pin, name });
      state.session = { token: r.token, name: r.client.name, phone: r.client.phone };
      store.set("bulk_session", state.session);
      $("auth-pin").value = ""; $("auth-pin2").value = "";
      afterLogin();
    } catch (err) {
      msg.textContent = err.message;
    } finally {
      btn.disabled = false; setAuthMode(state.authMode);
    }
  });

  function afterLogin() {
    toast("Olá, " + state.session.name.split(" ")[0] + "!");
    show("deposit");
    refreshMe();
  }
  async function refreshMe() {
    try { state.me = await api("me", { token: state.session.token }); updateBar(); if (state.screen === "withdraw") renderStock(); }
    catch (e) { /* sessão inválida já leva ao login */ }
  }
  function logout() {
    state.session = null; state.me = null;
    store.del("bulk_session");
    clearCart();
    show("login");
  }
  $("logout").addEventListener("click", logout);

  /* ---------- Carrinho (fica salvo no aparelho) ---------- */
  function saveCart() { store.set("bulk_cart", { deposit: state.deposit, withdraw: [...state.withdraw] }); }
  function clearCart() { state.deposit = []; state.withdraw = new Map(); saveCart(); renderDepositList(); }
  function depositTotal() { return state.deposit.reduce((s, c) => s + c.quantity, 0); }
  function withdrawTotal() { let t = 0; state.withdraw.forEach(q => { t += q; }); return t; }
  function weeklyLeft() {
    const limit = cfg.WEEKLY_LIMIT || 7;
    const used = state.me ? Number(state.me.usedThisWeek) || 0 : 0;
    return Math.max(0, limit - used);
  }
  function allowance() { return Math.min(depositTotal(), weeklyLeft()); }

  /* ---------- 1. Deixar: sigla + número ---------- */
  let lookupTimer;
  function renderDepositInputs() {
    const raw = $("dep-sigla").value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if ($("dep-sigla").value !== raw) $("dep-sigla").value = raw;
    const box = $("sigla-suggestions");
    const exact = state.bySigla.get(raw);
    if (!raw || exact) { box.innerHTML = ""; }
    else {
      const list = state.collections.filter(c => c.sigla.startsWith(raw)).slice(0, 10);
      box.innerHTML = list.length
        ? list.map(c => `<button type="button" class="suggestion" data-sigla="${esc(c.sigla)}"><b>${esc(c.sigla)}</b> · ${esc(c.name)}</button>`).join("")
        : (state.stockReady ? `<span class="muted small">Nenhuma coleção com a sigla “${esc(raw)}”. Confira na carta ou abra a lista.</span>` : "");
      box.querySelectorAll("[data-sigla]").forEach(b => b.addEventListener("click", () => {
        $("dep-sigla").value = b.dataset.sigla; renderDepositInputs(); $("dep-number").focus();
      }));
    }
    clearTimeout(lookupTimer);
    lookupTimer = setTimeout(lookupCard, 350);
  }
  $("dep-sigla").addEventListener("input", renderDepositInputs);
  $("dep-number").addEventListener("input", e => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^0+(?=\d{3})/, "");
    clearTimeout(lookupTimer); lookupTimer = setTimeout(lookupCard, 350);
  });
  $("dep-number").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); if (state.preview) addPreview(); } });

  async function cardName(id) {
    const s = state.stockById.get(id);
    if (s && s.name) return s.name;
    const cached = store.get("bulk_name_" + id);
    if (cached) return cached;
    for (const lang of ["pt", "en"]) {
      try {
        const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 6000);
        const r = await fetch(TCG + lang + "/cards/" + encodeURIComponent(id), { signal: ctrl.signal });
        clearTimeout(t);
        if (r.ok) { const j = await r.json(); if (j && j.name) { store.set("bulk_name_" + id, j.name); return j.name; } }
      } catch (e) { /* tenta o próximo idioma */ }
    }
    return "";
  }

  async function lookupCard() {
    const msg = $("dep-message"), box = $("dep-preview");
    msg.textContent = "";
    const sigla = $("dep-sigla").value.trim().toUpperCase();
    const number = padLocal($("dep-number").value);
    const col = state.bySigla.get(sigla);
    if (!col || !number) { box.hidden = true; state.preview = null; return; }
    if (/^\d+$/.test(number) && col.total && Number(number) > col.total) {
      box.hidden = true; state.preview = null;
      msg.textContent = `${sigla} vai só até o número ${col.total}. Confira o número da carta.`;
      return;
    }
    const id = col.setId + "-" + number;
    const image = col.serie ? `https://assets.tcgdex.net/pt/${col.serie}/${col.setId}/${number}/low.webp` : "";
    const stockItem = state.stockById.get(id);
    state.preview = { id, sigla, number, setName: col.name, image, name: stockItem ? stockItem.name : "", value: stockItem ? stockItem.value : null };
    state.previewQty = 1;
    renderPreview(true);
    if (!state.preview.name) {
      const name = await cardName(id);
      if (state.preview && state.preview.id === id) { state.preview.name = name; renderPreview(false); }
    }
  }

  function renderPreview(loading) {
    const p = state.preview, box = $("dep-preview");
    if (!p) { box.hidden = true; return; }
    const label = `${p.sigla} ${p.number}`;
    const nameHtml = p.name ? esc(p.name) : (loading ? "Buscando nome…" : `Carta ${esc(label)}`);
    box.innerHTML = `${imgTag(p.image, label)}
      <div class="preview-info">
        <strong>${nameHtml}</strong>
        <small>${esc(p.setName)} · nº ${esc(p.number)}</small>
        ${p.value != null ? `<span class="value-tag">≈ ${brl(p.value)}</span>` : ""}
        <div class="qty"><button type="button" data-q="-1" aria-label="Diminuir">−</button><span>${state.previewQty}</span><button type="button" data-q="1" aria-label="Aumentar">+</button></div>
        <button type="button" class="btn-primary" id="add-preview">Adicionar</button>
      </div>`;
    box.hidden = false;
    box.querySelectorAll("[data-q]").forEach(b => b.addEventListener("click", () => {
      state.previewQty = Math.max(1, Math.min(20, state.previewQty + Number(b.dataset.q))); renderPreview(false);
    }));
    $("add-preview").addEventListener("click", addPreview);
  }

  function addPreview() {
    const p = state.preview; if (!p) return;
    const existing = state.deposit.find(c => c.id === p.id);
    if (existing) existing.quantity += state.previewQty;
    else state.deposit.push({ id: p.id, sigla: p.sigla, number: p.number, setName: p.setName, image: p.image, name: p.name || `Carta ${p.sigla} ${p.number}`, value: p.value, quantity: state.previewQty });
    saveCart();
    toast(`${p.name || p.sigla + " " + p.number} adicionada`);
    state.preview = null; $("dep-preview").hidden = true;
    $("dep-number").value = ""; $("dep-number").focus();
    renderDepositList(); updateBar();
  }

  function renderDepositList() {
    const box = $("dep-list");
    $("dep-count").textContent = depositTotal();
    if (!state.deposit.length) { box.innerHTML = '<div class="empty">Nenhuma carta adicionada ainda.</div>'; return; }
    box.innerHTML = state.deposit.map((c, i) => `
      <div class="card-row">
        ${imgTag(c.image, c.sigla + " " + c.number)}
        <div class="card-row-info"><strong>${esc(c.name)}</strong><small>${esc(c.sigla)} ${esc(c.number)} · ${esc(c.setName)}</small></div>
        <div class="row-qty"><button type="button" data-i="${i}" data-d="-1" aria-label="Diminuir">−</button><span>${c.quantity}</span><button type="button" data-i="${i}" data-d="1" aria-label="Aumentar">+</button></div>
      </div>`).join("");
    box.querySelectorAll("[data-d]").forEach(b => b.addEventListener("click", () => {
      const c = state.deposit[Number(b.dataset.i)];
      c.quantity += Number(b.dataset.d);
      if (c.quantity < 1) state.deposit.splice(Number(b.dataset.i), 1);
      saveCart(); renderDepositList(); updateBar();
    }));
  }

  // Lista completa de siglas
  $("open-siglas").addEventListener("click", () => { $("siglas-modal").hidden = false; renderSiglas(); $("siglas-filter").focus(); });
  $("close-siglas").addEventListener("click", () => { $("siglas-modal").hidden = true; });
  $("siglas-modal").addEventListener("click", e => { if (e.target.id === "siglas-modal") $("siglas-modal").hidden = true; });
  $("siglas-filter").addEventListener("input", renderSiglas);
  function renderSiglas() {
    const q = plain($("siglas-filter").value);
    const list = state.collections.filter(c => !q || plain(c.name).includes(q) || plain(c.sigla).includes(q));
    $("siglas-list").innerHTML = list.length ? list.map(c => `<button type="button" class="sigla-item" data-sigla="${esc(c.sigla)}"><b>${esc(c.sigla)}</b><span>${esc(c.name)}<br><small>${c.total ? c.total + " cartas" : ""}</small></span></button>`).join("")
      : `<div class="empty">${state.stockReady ? "Nenhuma coleção encontrada." : "Carregando coleções…"}</div>`;
    $("siglas-list").querySelectorAll("[data-sigla]").forEach(b => b.addEventListener("click", () => {
      $("dep-sigla").value = b.dataset.sigla; $("siglas-modal").hidden = true; renderDepositInputs(); $("dep-number").focus();
    }));
  }

  /* ---------- 2. Retirar: catálogo ---------- */
  function fillSiglaFilter() {
    const sel = $("f-sigla"), current = sel.value;
    const present = new Map();
    state.stock.forEach(s => { const key = s.sigla || s.setName; if (key && !present.has(key)) present.set(key, s.setName); });
    sel.innerHTML = '<option value="">Todas as coleções</option>' + [...present].sort((a, b) => String(a[1]).localeCompare(String(b[1]), "pt-BR"))
      .map(([key, name]) => `<option value="${esc(key)}">${esc(key === name ? name : key + " · " + name)}</option>`).join("");
    sel.value = current;
  }
  function filteredStock() {
    const f = state.filters, q = plain(f.name);
    const list = state.stock.filter(s => (!q || plain(s.name).includes(q)) && (!f.sigla || (s.sigla || s.setName) === f.sigla) && (!f.type || s.type === f.type));
    if (f.sort === "name") list.sort((a, b) => String(a.name).localeCompare(String(b.name), "pt-BR"));
    else if (f.sort === "value") list.sort((a, b) => (b.value || 0) - (a.value || 0));
    return list;
  }
  function renderChips() {
    const counts = new Map();
    state.stock.forEach(s => { if (s.type) counts.set(s.type, (counts.get(s.type) || 0) + 1); });
    const rank = t => { const i = TYPE_ORDER.indexOf(t); return i < 0 ? 99 : i; };
    const types = [...counts.keys()].sort((a, b) => rank(a) - rank(b));
    $("type-chips").innerHTML = types.length ? `<button type="button" class="chip${state.filters.type ? "" : " active"}" data-type="">Todos</button>` +
      types.map(t => `<button type="button" class="chip${state.filters.type === t ? " active" : ""}" data-type="${esc(t)}">${TYPE_ICON[t] || ""} ${esc(t)}</button>`).join("") : "";
    $("type-chips").querySelectorAll("[data-type]").forEach(b => b.addEventListener("click", () => {
      state.filters.type = b.dataset.type; state.limit = PAGE; renderStock();
    }));
  }
  let moreObserver;
  function renderStock() {
    const grid = $("stock-grid"), count = $("stock-count");
    const allow = allowance(), left = weeklyLeft();
    $("withdraw-allowance").innerHTML = left === 0
      ? "Você já atingiu o limite de 7 retiradas nesta semana. Pode continuar e só deixar as cartas."
      : `Você está deixando <b>${depositTotal()}</b> carta(s), então pode retirar até <b>${allow}</b>` + (left < 7 ? ` (restam ${left} na semana).` : ".");
    if (state.stockError) { count.textContent = ""; grid.innerHTML = `<div class="empty">${esc(state.stockError)}<br><button type="button" class="btn-ghost" id="retry-stock">Tentar de novo</button></div>`; $("retry-stock").onclick = loadStock; return; }
    if (!state.stockReady) { count.textContent = "Carregando cartas do Bulk…"; grid.innerHTML = ""; return; }
    renderChips();
    const list = filteredStock();
    count.textContent = `${list.length} carta(s) disponível(is)` + (list.length !== state.stock.length ? ` de ${state.stock.length}` : "");
    const full = withdrawTotal() >= allow;
    grid.innerHTML = list.length ? list.slice(0, state.limit).map(s => {
      const q = state.withdraw.get(s.id) || 0;
      const label = (s.sigla || "") + " " + shortNum(s.id);
      return `<article class="stock-card${q ? " chosen" : ""}">
        ${q ? `<span class="badge-chosen">${q}</span>` : ""}
        ${imgTag(s.image, label)}
        <strong>${esc(s.name)}</strong>
        <small>${esc(label.trim())} · ${esc(s.setName)}</small>
        <div class="stock-meta"><span class="avail">${s.quantity} disp.</span>${s.value != null ? `<span>≈ ${brl(s.value)}</span>` : ""}</div>
        ${q ? `<div class="chosen-controls"><button type="button" data-id="${esc(s.id)}" data-d="-1" aria-label="Diminuir">−</button><span>${q} na troca</span><button type="button" data-id="${esc(s.id)}" data-d="1" aria-label="Aumentar" ${full || q >= s.quantity ? "disabled" : ""}>+</button></div>`
          : `<button type="button" class="add" data-id="${esc(s.id)}" data-d="1" ${full ? "disabled" : ""}>${full ? (allow ? "Limite atingido" : "Deixe cartas antes") : "Escolher"}</button>`}
      </article>`;
    }).join("") : '<div class="empty">Nenhuma carta com esses filtros.</div>';
    const more = $("stock-more");
    more.hidden = list.length <= state.limit;
    more.textContent = `Mostrar mais cartas (${Math.max(0, list.length - state.limit)})`;
    grid.querySelectorAll("[data-d]").forEach(b => b.addEventListener("click", () => {
      const id = b.dataset.id, s = state.stockById.get(id), d = Number(b.dataset.d);
      const q = (state.withdraw.get(id) || 0) + d;
      if (q <= 0) state.withdraw.delete(id);
      else if (d < 0) state.withdraw.set(id, q);
      else if (q <= s.quantity && withdrawTotal() < allowance()) state.withdraw.set(id, q);
      else toast(q > s.quantity ? "Não há mais unidades dessa carta." : "Você já escolheu o máximo de cartas.", true);
      saveCart(); renderStock(); updateBar();
    }));
    if ("IntersectionObserver" in window && !more.hidden) {
      if (moreObserver) moreObserver.disconnect();
      moreObserver = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { moreObserver.disconnect(); state.limit += PAGE; renderStock(); } }, { rootMargin: "400px" });
      moreObserver.observe(more);
    }
  }
  $("stock-more").addEventListener("click", () => { state.limit += PAGE; renderStock(); });
  let nameTimer;
  $("f-name").addEventListener("input", e => { clearTimeout(nameTimer); nameTimer = setTimeout(() => { state.filters.name = e.target.value; state.limit = PAGE; renderStock(); }, 200); });
  $("f-sigla").addEventListener("change", e => { state.filters.sigla = e.target.value; state.limit = PAGE; renderStock(); });
  $("f-sort").addEventListener("change", e => { state.filters.sort = e.target.value; state.limit = PAGE; renderStock(); });

  /* ---------- 3. Confirmar e enviar ---------- */
  function thumbs(items) {
    return items.map(c => `<div class="thumb"><span class="q">${c.quantity}</span>${imgTag(c.image, c.label)}<small>${esc(c.name)}</small></div>`).join("");
  }
  function sumValue(items) {
    let total = 0, missing = 0;
    items.forEach(c => { if (c.value != null) total += c.value * c.quantity; else missing += c.quantity; });
    if (!total && missing) return "";
    return `Valor de referência ≈ <b>${brl(total)}</b>` + (missing ? ` · ${missing} sem valor` : "");
  }
  function withdrawItems() {
    return [...state.withdraw].map(([id, quantity]) => {
      const s = state.stockById.get(id) || { name: id };
      return { id, quantity, name: s.name, image: s.image, value: s.value, label: (s.sigla || "") + " " + shortNum(id), sigla: s.sigla };
    });
  }
  function renderConfirm() {
    const dep = state.deposit.map(c => Object.assign({ label: c.sigla + " " + c.number }, c));
    const wd = withdrawItems();
    $("sum-dep-count").textContent = depositTotal();
    $("sum-wd-count").textContent = withdrawTotal();
    $("sum-dep").innerHTML = thumbs(dep);
    $("sum-wd").innerHTML = wd.length ? thumbs(wd) : '<div class="empty" style="grid-column:1/-1">Nenhuma carta para retirar — você está só deixando cartas. Obrigado! 💛</div>';
    $("sum-dep-value").innerHTML = sumValue(dep);
    $("sum-wd-value").innerHTML = sumValue(wd);
    $("confirm-message").textContent = "";
  }

  async function submit() {
    const msg = $("confirm-message"); msg.textContent = "";
    if (!$("declaration").checked) { msg.textContent = "Marque a declaração para enviar."; return; }
    if (withdrawTotal() > allowance()) { msg.textContent = "Você escolheu mais cartas do que pode retirar."; return; }
    const btn = $("next-button"); btn.disabled = true; btn.textContent = "Enviando…";
    const requestId = state.pendingRequestId || (state.pendingRequestId = uid());
    try {
      const r = await api("register", {
        requestId, token: state.session.token, declaration: true,
        deposits: state.deposit.map(c => ({ sigla: c.sigla, number: c.number, quantity: c.quantity, name: c.name })),
        withdrawals: [...state.withdraw].map(([id, quantity]) => ({ id, quantity }))
      });
      state.pendingRequestId = null;
      const wd = withdrawItems(), depCount = depositTotal();
      $("success-protocol").textContent = r.protocol;
      setupWhatsApp(r.protocol, wd, depCount);
      clearCart(); $("declaration").checked = false;
      show("success");
      loadStock(); refreshMe();
    } catch (err) {
      msg.textContent = err.message;
      if (/estoque|não está mais/i.test(err.message)) loadStock();
    } finally {
      btn.disabled = false; updateBar();
    }
  }

  function setupWhatsApp(protocol, wd, depCount) {
    const link = $("success-whatsapp");
    const number = digits(cfg.STORE_WHATSAPP);
    if (!number) { link.hidden = true; return; }
    const lines = wd.map(c => `• ${c.quantity}x ${c.name} (${c.label.trim()})`).join("\n");
    const text = [
      `Olá! Fiz uma solicitação no Bulk Comunitário da ${cfg.STORE_NAME || "loja"}.`,
      `Nome: ${state.session.name}`,
      `Protocolo: ${protocol}`,
      wd.length ? `\nCartas que vou retirar:\n${lines}` : "\nNão vou retirar cartas, só deixar.",
      `\nCartas que vou deixar: ${depCount}`,
      wd.length ? "\nPodem separar as cartas para mim? Obrigado!" : "\nObrigado!"
    ].join("\n");
    link.href = `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
    link.hidden = false;
  }
  $("success-new").addEventListener("click", () => show("deposit"));
  $("success-history").addEventListener("click", () => show("profile"));
  $("profile-new").addEventListener("click", () => show("deposit"));

  /* ---------- Perfil e histórico ---------- */
  async function loadProfile() {
    $("profile-name").textContent = state.session ? state.session.name : "Minha conta";
    $("profile-phone").textContent = state.session ? maskPhone(state.session.phone) : "";
    if (state.me) renderHistory();
    else $("history").innerHTML = '<div class="empty">Carregando…</div>';
    try { state.me = await api("me", { token: state.session.token }); renderHistory(); }
    catch (e) { if (state.session) $("history").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  function statusOf(m) {
    if (m.status === "Aprovada") return ["ok", "Troca concluída"];
    if (m.status === "Recusada") return ["no", "Recusada"];
    if (m.separatedAt) return ["sep", "📦 Cartas separadas — pode retirar"];
    return ["", "Aguardando a loja"];
  }
  function renderHistory() {
    const me = state.me;
    $("profile-week").textContent = `${me.usedThisWeek || 0}/${me.weeklyLimit || 7}`;
    const box = $("history");
    if (!me.movements || !me.movements.length) { box.innerHTML = '<div class="empty">Você ainda não fez nenhuma troca.</div>'; return; }
    box.innerHTML = me.movements.map(m => {
      const [cls, label] = statusOf(m);
      const conv = c => ({ quantity: c.quantity, name: c.name, image: c.image, label: (c.sigla || "") + " " + shortNum(c.id) });
      const out = m.cards.filter(c => c.operation === "Retirada").map(conv);
      const inn = m.cards.filter(c => c.operation === "Entrada").map(conv);
      return `<div class="h-item">
        <div class="h-head"><div><strong>${esc(m.protocol)}</strong><small>${new Date(m.date).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })}</small></div><span class="status ${cls}">${label}</span></div>
        ${out.length ? `<div class="h-label">RETIRANDO (${m.withdrawals})</div><div class="thumb-grid">${thumbs(out)}</div>` : ""}
        ${inn.length ? `<div class="h-label">DEIXANDO (${m.deposits})</div><div class="thumb-grid">${thumbs(inn)}</div>` : ""}
        ${m.status === "Recusada" && m.note ? `<p class="muted small">Motivo: ${esc(m.note)}</p>` : ""}
      </div>`;
    }).join("");
  }

  /* ---------- Início ---------- */
  function start() {
    const saved = store.get("bulk_session");
    const cart = store.get("bulk_cart");
    if (cart) { state.deposit = cart.deposit || []; state.withdraw = new Map(cart.withdraw || []); }
    setAuthMode("login");
    renderDepositList();
    loadStock();
    if (saved && saved.token) {
      state.session = saved;
      const wanted = (location.hash || "").slice(1);
      const first = ["deposit", "withdraw", "confirm", "profile"].includes(wanted) ? wanted : "deposit";
      history.replaceState({ screen: "deposit" }, "", "#deposit");
      show(first, first !== "deposit");
      refreshMe();
    } else {
      history.replaceState({ screen: "login" }, "", "#login");
      show("login", false);
    }
  }
  start();
})();
