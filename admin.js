/* =========================================================
   BULK COMUNITÁRIO V3 — painel administrativo
   ========================================================= */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const cfg = window.BULK_CONFIG || {};
  const state = { token: "", data: { movements: [], stock: [], totals: {} }, status: "Pendente", view: "thumbs", q: "", tab: "trocas", clients: null, clientsQ: "" };

  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const plain = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const brl = v => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const num = id => String(id || "").split("-").pop();
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(16).slice(2));
  const fmtPhone = p => { const d = String(p || "").replace(/\D/g, ""); return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}` : d; };
  let toastTimer;
  function toast(t, err) { const el = $("toast"); el.textContent = t; el.className = "toast" + (err ? " error" : ""); el.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3000); }

  window.__bulkImgFail = img => {
    if (img.src.includes("/pt/") && !img.dataset.tried) { img.dataset.tried = "1"; img.src = img.src.replace("/pt/", "/en/"); return; }
    const div = document.createElement("div"); div.className = "thumb-ph"; div.textContent = img.dataset.label || "Carta"; img.replaceWith(div);
  };
  const img = (src, label) => src
    ? `<img src="${esc(src)}" alt="" loading="lazy" data-label="${esc(label)}" onerror="window.__bulkImgFail(this)">`
    : `<div class="thumb-ph">${esc(label)}</div>`;

  /* ---------- Comunicação ---------- */
  const pending = new Map();
  window.addEventListener("message", e => {
    const d = e.data;
    if (d && d.type === "BULK_MOVEMENT_RESPONSE" && pending.has(d.requestId)) { const p = pending.get(d.requestId); pending.delete(d.requestId); p(d); }
  });
  function api(action, payload = {}) {
    return new Promise((resolve, reject) => {
      const requestId = uid(), name = "a" + requestId.replace(/[^a-z0-9]/gi, "");
      const frame = document.createElement("iframe"); frame.name = name; frame.className = "hidden";
      const form = document.createElement("form"); form.method = "post"; form.action = cfg.APPS_SCRIPT_URL; form.target = name; form.className = "hidden";
      const input = document.createElement("input"); input.type = "hidden"; input.name = "payload";
      input.value = JSON.stringify(Object.assign({}, payload, { action, requestId, token: payload.token !== undefined ? payload.token : state.token }));
      form.appendChild(input); document.body.append(frame, form);
      const cleanup = () => setTimeout(() => { frame.remove(); form.remove(); }, 500);
      const timer = setTimeout(() => { if (pending.delete(requestId)) { cleanup(); reject(new Error("Sem resposta do servidor. Confira a internet e a implantação do Apps Script.")); } }, 30000);
      pending.set(requestId, d => {
        clearTimeout(timer); cleanup();
        if (d.ok) return resolve(d);
        if (/Sessão expirada/i.test(d.message || "")) logout("Sua sessão expirou. Entre novamente.");
        reject(new Error(d.message || "Falha na operação."));
      });
      form.submit();
    });
  }

  /* ---------- Sessão ---------- */
  function showDashboard() { $("login-card").hidden = true; $("dashboard").hidden = false; $("refresh").hidden = false; }
  function logout(msg) {
    state.token = ""; try { sessionStorage.removeItem("bulk_admin_token"); } catch (e) {}
    $("dashboard").hidden = true; $("refresh").hidden = true; $("login-card").hidden = false; $("login-message").textContent = msg || "";
  }
  $("login-form").addEventListener("submit", async e => {
    e.preventDefault(); $("login-message").textContent = "Validando…";
    try {
      const r = await api("login", { password: $("admin-password").value, token: "" });
      state.token = r.token; try { sessionStorage.setItem("bulk_admin_token", r.token); } catch (err) {}
      $("admin-password").value = ""; $("login-message").textContent = "";
      showDashboard(); await refresh();
    } catch (err) { $("login-message").textContent = err.message; }
  });
  async function refresh() {
    $("refresh").textContent = "…";
    try { state.data = await api("list"); render(); }
    catch (err) { if (state.token) toast(err.message, true); }
    finally { $("refresh").textContent = "↻"; }
  }
  $("refresh").addEventListener("click", refresh);

  /* ---------- Filtros ---------- */
  function segment(id, key, after) {
    $(id).querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
      $(id).querySelectorAll("button").forEach(x => x.classList.toggle("active", x === b));
      state[key] = b.dataset[key]; after();
    }));
  }
  segment("status-filter", "status", renderRequests);
  segment("view-toggle", "view", renderRequests);
  $("request-filter").addEventListener("input", e => { state.q = plain(e.target.value); renderRequests(); });
  $("stock-filter").addEventListener("input", renderStock);

  /* ---------- Desenho ---------- */
  function render() { renderSummary(); renderRequests(); renderStock(); if (state.tab === "inventario") renderInventory(); }

  function renderSummary() {
    const m = state.data.movements || [], t = state.data.totals || {};
    const pend = m.filter(x => x.status === "Pendente");
    const chips = [
      ["warn", pend.length, "Pendentes"],
      ["", pend.filter(x => x.separatedAt).length, "Separadas aguardando"],
      ["money", brl(t.bulkValue), "Valor estimado do Bulk"],
      ["", (t.bulkUnits || 0).toLocaleString("pt-BR"), "Cartas no Bulk" + (t.bulkUnits && t.pricedUnits < t.bulkUnits ? ` (${t.bulkUnits - t.pricedUnits} sem valor)` : "")],
      ["", t.clients || 0, "Clientes cadastrados"]
    ];
    $("summary").innerHTML = chips.map(([cls, v, l]) => `<div class="a-chip ${cls}"><strong>${esc(v)}</strong><small>${esc(l)}</small></div>`).join("");
  }

  function cardsBlock(cards, title) {
    if (!cards.length) return "";
    const total = cards.reduce((s, c) => s + (Number(c.quantity) || 0), 0);
    const value = cards.reduce((s, c) => s + (c.value != null ? c.value * c.quantity : 0), 0);
    const head = `<h4>${title} · <b>${total}</b> carta(s)${value ? ` · ≈ ${brl(value)}` : ""}</h4>`;
    if (state.view === "text") {
      return `<div class="req-block">${head}<ul>${cards.map(c => `<li><b>${c.quantity}×</b> ${esc(c.sigla || "")} ${esc(num(c.id))} — ${esc(c.name)} <small class="muted">(${esc(c.setName)})</small></li>`).join("")}</ul></div>`;
    }
    return `<div class="req-block">${head}<div class="thumb-grid">${cards.map(c => {
      const code = `${c.sigla || ""} ${num(c.id)}`.trim();
      return `<div class="thumb"><span class="q">${c.quantity}</span>${img(c.image, code)}<span class="code">${esc(code)}</span><small>${esc(c.name)}</small></div>`;
    }).join("")}</div></div>`;
  }

  function waLink(m) {
    let d = String(m.phone || "").replace(/\D/g, ""); if (d.length === 10 || d.length === 11) d = "55" + d;
    const first = String(m.name || "").trim().split(/\s+/)[0] || "";
    const text = `Olá${first ? ", " + first : ""}! Aqui é da ${cfg.STORE_NAME || "Ri Happy Tangará"}. Suas cartas do Bulk Comunitário (protocolo ${m.protocol}) foram separadas e já podem ser retiradas na loja. Lembre de trazer as cartas que você vai deixar. Até logo!`;
    return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
  }

  function renderRequests() {
    const all = state.data.movements || [];
    const list = all.filter(m => (!state.status || m.status === state.status) &&
      (!state.q || plain(m.name + " " + m.phone + " " + m.protocol).includes(state.q)));
    $("requests").innerHTML = list.length ? list.map(m => {
      const pendingReq = m.status === "Pendente";
      const cls = m.status === "Aprovada" ? "ok" : m.status === "Recusada" ? "no" : m.separatedAt ? "sep" : "";
      const label = m.status === "Pendente" ? (m.separatedAt ? "Separada" : "Pendente") : m.status;
      const out = m.cards.filter(c => c.operation === "Retirada"), inn = m.cards.filter(c => c.operation === "Entrada");
      return `<article class="req ${cls}">
        <div class="req-head"><div><h3>${esc(m.name)}</h3><small>${esc(fmtPhone(m.phone))} · ${new Date(m.date).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</small><small>${esc(m.protocol)}</small></div>
          <span class="status ${cls === "ok" ? "ok" : cls === "no" ? "no" : cls}">${esc(label)}</span></div>
        ${pendingReq && m.separatedAt ? `<div class="sep-badge">📦 Separada em ${new Date(m.separatedAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · aguardando o cliente</div>` : ""}
        ${cardsBlock(out, "📤 SEPARAR PARA O CLIENTE")}
        ${cardsBlock(inn, "📥 RECEBER DO CLIENTE")}
        ${!pendingReq && m.note ? `<p class="muted small">${esc(m.note)}</p>` : ""}
        ${pendingReq ? `<div class="req-actions">
          <button type="button" class="b-sep ${m.separatedAt ? "done" : ""} full" data-sep="${esc(m.protocol)}">${m.separatedAt ? "Desmarcar separação" : "📦 Marcar como separada"}</button>
          ${m.separatedAt ? `<a class="b-wa full" target="_blank" rel="noopener" href="${esc(waLink(m))}">💬 Avisar no WhatsApp</a>` : ""}
          <button type="button" class="b-ok" data-approve="${esc(m.protocol)}">✓ Aprovar troca</button>
          <button type="button" class="b-no" data-reject="${esc(m.protocol)}">Recusar</button>
        </div>` : ""}
      </article>`;
    }).join("") : `<div class="empty">Nenhuma solicitação ${state.status ? state.status.toLowerCase() : ""} encontrada.</div>`;

    $("requests").querySelectorAll("[data-sep]").forEach(b => b.addEventListener("click", () => act("separate", b.dataset.sep, b)));
    $("requests").querySelectorAll("[data-approve]").forEach(b => b.addEventListener("click", () => act("approve", b.dataset.approve, b)));
    $("requests").querySelectorAll("[data-reject]").forEach(b => b.addEventListener("click", () => act("reject", b.dataset.reject, b)));
  }

  async function act(action, protocol, button) {
    const m = (state.data.movements || []).find(x => x.protocol === protocol);
    const payload = { protocol };
    if (action === "approve") return openApprove(m);
    if (action === "reject") { const note = prompt("Motivo da recusa (opcional):", ""); if (note === null) return; payload.note = note; }
    if (action === "separate") payload.separated = !(m && m.separatedAt);
    button.disabled = true; const old = button.textContent; button.textContent = "Salvando…";
    try {
      await api(action, payload);
      toast(action === "approve" ? "Troca aprovada e estoque atualizado." : action === "reject" ? "Solicitação recusada." : payload.separated ? "Marcada como separada." : "Separação desmarcada.");
      await refresh();
    } catch (err) { toast(err.message, true); button.disabled = false; button.textContent = old; }
  }

  function renderStock() {
    const q = plain($("stock-filter").value);
    const list = (state.data.stock || []).filter(s => (Number(s.quantity) || 0) > 0 && (!q || plain(`${s.name} ${s.sigla} ${s.setName} ${s.localId}`).includes(q)));
    const shown = list.slice(0, 200);
    $("stock-list").innerHTML = shown.length ? shown.map(s => {
      const code = `${s.sigla || ""} ${num(s.id)}`.trim();
      return `<div class="s-row">${img(s.image, code)}<div><strong>${esc(s.name)}</strong><small>${esc(code)} · ${esc(s.setName)}${s.type ? " · " + esc(s.type) : ""}</small></div>
        <div class="q">${s.quantity} un.<small>${s.value != null ? brl(s.value) : "sem valor"}</small></div></div>`;
    }).join("") + (list.length > shown.length ? `<p class="muted small">Mostrando 200 de ${list.length}. Use a busca para encontrar outras.</p>` : "")
      : '<div class="empty">Nenhuma carta encontrada no estoque.</div>';
  }

  /* ---------- Abas ---------- */
  $("tabs").querySelectorAll("button").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));
  function showTab(tab) {
    state.tab = tab;
    $("tabs").querySelectorAll("button").forEach(x => x.classList.toggle("active", x.dataset.tab === tab));
    ["trocas", "inventario", "clientes"].forEach(t => { $("tab-" + t).hidden = t !== tab; });
    if (tab === "inventario") renderInventory();
    if (tab === "clientes") loadClients();
    window.scrollTo({ top: 0 });
  }

  /* ---------- Janela (modal) ---------- */
  const modal = $("modal");
  function openModal(html) {
    const fresh = document.createElement("div"); fresh.id = "modal-body"; fresh.innerHTML = html;
    $("modal-body").replaceWith(fresh); // corpo novo a cada abertura: sem eventos antigos
    if (modal.showModal) { if (!modal.open) modal.showModal(); } else modal.setAttribute("open", "");
    modal.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", closeModal));
  }
  function closeModal() { if (modal.close) modal.close(); else modal.removeAttribute("open"); $("modal-body").innerHTML = ""; }
  modal.addEventListener("click", e => { if (e.target === modal) closeModal(); });

  /* ---------- Divisórias (coleção + tipo) ---------- */
  const TYPE_ORDER = ["Planta", "Fogo", "Água", "Raio", "Psíquico", "Lutador", "Sombrio", "Metal", "Fada", "Dragão", "Incolor", "Treinador", "Energia"];
  const typeOf = c => c.type || "Sem tipo";
  const setKey = c => c.sigla || c.setName || "?";
  const numKey = c => { const n = num(c.id); return /^\d+$/.test(n) ? n.padStart(5, "0") : n; };
  function sortCards(list) {
    return list.slice().sort((a, b) =>
      String(b.release || "").localeCompare(String(a.release || "")) || setKey(a).localeCompare(setKey(b)) ||
      ((TYPE_ORDER.indexOf(typeOf(a)) + 1 || 99) - (TYPE_ORDER.indexOf(typeOf(b)) + 1 || 99)) || numKey(a).localeCompare(numKey(b)));
  }
  function collectionsInStock() {
    const seen = new Map();
    sortCards(state.data.stock || []).forEach(c => { if (c.quantity > 0 && !seen.has(setKey(c))) seen.set(setKey(c), c); });
    return [...seen.values()];
  }

  /* ---------- Inventário ---------- */
  const INV_KEY = "bulk_inv_v1";
  const inv = (() => { try { return Object.assign({ counts: {}, extras: [], set: "", type: "" }, JSON.parse(localStorage.getItem(INV_KEY) || "{}")); } catch (e) { return { counts: {}, extras: [], set: "", type: "" }; } })();
  const saveInv = () => { try { localStorage.setItem(INV_KEY, JSON.stringify(inv)); } catch (e) {} };

  function invScopeCards() {
    return sortCards((state.data.stock || []).filter(c => c.quantity > 0 && (!inv.set || setKey(c) === inv.set) && (!inv.type || typeOf(c) === inv.type)));
  }
  function invScopeLabel() {
    const col = collectionsInStock().find(c => setKey(c) === inv.set);
    return (inv.set ? `${inv.set} · ${col ? col.setName : ""}` : "Todas as coleções") + " — " + (inv.type || "todos os tipos");
  }
  function separatedOut() {
    const map = new Map();
    (state.data.movements || []).filter(m => m.status === "Pendente" && m.separatedAt).forEach(m =>
      m.cards.filter(c => c.operation === "Retirada").forEach(c => map.set(c.id, (map.get(c.id) || 0) + Number(c.quantity || 0))));
    return map;
  }

  function renderInventory() {
    const cols = collectionsInStock();
    if (inv.set && !cols.some(c => setKey(c) === inv.set)) inv.set = "";
    $("inv-set").innerHTML = `<option value="">Todas as coleções</option>` + cols.map(c => `<option value="${esc(setKey(c))}" ${setKey(c) === inv.set ? "selected" : ""}>${esc(setKey(c))} · ${esc(c.setName)}</option>`).join("");
    const types = [...new Set((state.data.stock || []).filter(c => c.quantity > 0 && (!inv.set || setKey(c) === inv.set)).map(typeOf))]
      .sort((a, b) => ((TYPE_ORDER.indexOf(a) + 1 || 99) - (TYPE_ORDER.indexOf(b) + 1 || 99)) || a.localeCompare(b));
    if (inv.type && !types.includes(inv.type)) inv.type = "";
    $("inv-type").innerHTML = `<option value="">Todos os tipos</option>` + types.map(t => `<option ${t === inv.type ? "selected" : ""}>${esc(t)}</option>`).join("");

    const pend = (state.data.movements || []).filter(m => m.status === "Pendente");
    $("inv-warn").innerHTML = pend.length ? `<div class="inv-warning">⚠️ Há <b>${pend.length}</b> solicitação(ões) pendente(s). Para a contagem bater, aprove ou recuse antes de contar, e não faça trocas durante a contagem.</div>` : "";

    const cards = invScopeCards(), out = separatedOut();
    const big = cards.length > 400;
    const shown = big ? cards.slice(0, 400) : cards;
    $("inv-list").innerHTML = shown.length ? shown.map(c => {
      const code = `${c.sigla || ""} ${num(c.id)}`.trim();
      const v = inv.counts[c.id];
      const st = v === undefined ? "" : Number(v) === Number(c.quantity) ? "ok" : "diff";
      const sep = out.get(c.id);
      return `<div class="inv-row ${st}" data-id="${esc(c.id)}">
        ${img(c.image, code)}
        <div class="inv-info"><strong>${esc(code)}</strong><span>${esc(c.name)}</span><small>${esc(typeOf(c))} · sistema: <b>${c.quantity}</b>${sep ? ` · <em>📦 ${sep} separada(s) fora da caixa, conte junto</em>` : ""}</small></div>
        <div class="inv-ctl">
          <button type="button" class="inv-eq" data-eq aria-label="Igual ao sistema">✓</button>
          <button type="button" data-d="-1" aria-label="Diminuir">−</button>
          <input type="number" min="0" max="999" inputmode="numeric" value="${v === undefined ? "" : esc(v)}" placeholder="${c.quantity}" aria-label="Quantidade contada de ${esc(code)}">
          <button type="button" data-d="1" aria-label="Aumentar">+</button>
        </div>
        ${st === "diff" ? `<div class="inv-delta">${Number(v) > c.quantity ? "Sobrando " + (Number(v) - c.quantity) : "Faltando " + (c.quantity - Number(v))}</div>` : ""}
      </div>`;
    }).join("") + (big ? `<p class="muted small">Mostrando 400 de ${cards.length}. Escolha uma coleção para contar o resto.</p>` : "")
      : `<div class="empty">Nenhuma carta nesta divisória.</div>`;
    renderExtras(); renderInvProgress();
  }

  function setCount(id, value) {
    if (value === "" || value === null || isNaN(Number(value))) delete inv.counts[id];
    else inv.counts[id] = Math.max(0, Math.min(999, Math.floor(Number(value))));
    saveInv();
    const row = $("inv-list").querySelector(`.inv-row[data-id="${CSS.escape(id)}"]`);
    const c = (state.data.stock || []).find(x => x.id === id);
    if (row && c) {
      const v = inv.counts[id];
      row.classList.toggle("ok", v !== undefined && v === Number(c.quantity));
      row.classList.toggle("diff", v !== undefined && v !== Number(c.quantity));
      const input = row.querySelector("input"); if (document.activeElement !== input) input.value = v === undefined ? "" : v;
      let d = row.querySelector(".inv-delta");
      if (v !== undefined && v !== Number(c.quantity)) {
        if (!d) { d = document.createElement("div"); d.className = "inv-delta"; row.appendChild(d); }
        d.textContent = v > c.quantity ? "Sobrando " + (v - c.quantity) : "Faltando " + (c.quantity - v);
      } else if (d) d.remove();
    }
    renderInvProgress();
  }

  $("inv-list").addEventListener("click", e => {
    const row = e.target.closest(".inv-row"); if (!row) return;
    const id = row.dataset.id, c = (state.data.stock || []).find(x => x.id === id); if (!c) return;
    if (e.target.closest("[data-eq]")) return setCount(id, c.quantity);
    const b = e.target.closest("[data-d]");
    if (b) { const cur = inv.counts[id] !== undefined ? inv.counts[id] : Number(c.quantity); setCount(id, Math.max(0, cur + Number(b.dataset.d))); }
  });
  $("inv-list").addEventListener("input", e => { const row = e.target.closest(".inv-row"); if (row && e.target.tagName === "INPUT") setCount(row.dataset.id, e.target.value); });
  $("inv-set").addEventListener("change", e => { inv.set = e.target.value; inv.type = ""; saveInv(); renderInventory(); });
  $("inv-type").addEventListener("change", e => { inv.type = e.target.value; saveInv(); renderInventory(); });
  $("inv-fill").addEventListener("click", () => {
    const left = invScopeCards().filter(c => inv.counts[c.id] === undefined);
    if (!left.length) return toast("Todas as cartas desta divisória já têm contagem.");
    if (!confirm(`Marcar ${left.length} carta(s) ainda não contadas como iguais ao sistema?\nUse só depois de conferir que elas estão na caixa.`)) return;
    left.forEach(c => { inv.counts[c.id] = Number(c.quantity); }); saveInv(); renderInventory();
  });
  $("inv-clear").addEventListener("click", () => {
    const ids = invScopeCards().map(c => c.id);
    if (!confirm("Apagar a contagem desta divisória? (Não muda nada na planilha.)")) return;
    ids.forEach(id => delete inv.counts[id]); inv.extras = []; saveInv(); renderInventory();
  });

  function renderExtras() {
    $("inv-extras").innerHTML = inv.extras.map((x, i) => `<div class="inv-xrow"><b>${esc(x.sigla)} ${esc(x.number)}</b> × ${x.quantity}<button type="button" data-x="${i}" aria-label="Remover">✕</button></div>`).join("");
    if (inv.extras.length) $("inv-extra-box").open = true;
  }
  $("inv-extras").addEventListener("click", e => { const b = e.target.closest("[data-x]"); if (!b) return; inv.extras.splice(Number(b.dataset.x), 1); saveInv(); renderExtras(); renderInvProgress(); });
  $("inv-x-add").addEventListener("click", () => {
    const sigla = $("inv-x-sigla").value.trim().toUpperCase(), number = $("inv-x-num").value.trim().toUpperCase().replace(/\s+/g, "").split("/")[0], quantity = Math.max(1, Math.min(99, Number($("inv-x-qty").value) || 1));
    if (!sigla || !number) return toast("Informe a sigla e o número da carta.", true);
    const pad = /^\d+$/.test(number) ? String(Number(number)).padStart(3, "0") : number;
    const inList = (state.data.stock || []).find(c => c.quantity > 0 && c.sigla === sigla && num(c.id) === pad);
    if (inList) {
      if (invScopeCards().includes(inList)) return toast(`${sigla} ${pad} já está na lista acima. Ajuste a quantidade nela.`, true);
      if (!confirm(`${sigla} ${pad} (${inList.name}) já está no sistema, em outra divisória (${typeOf(inList)}). Somar ${quantity} ao estoque dela?`)) return;
    }
    inv.extras.push({ sigla, number: pad, quantity }); saveInv();
    $("inv-x-num").value = ""; $("inv-x-qty").value = 1; renderExtras(); renderInvProgress();
  });

  function invDiffs() {
    const cards = invScopeCards();
    const counted = cards.filter(c => inv.counts[c.id] !== undefined);
    return { cards, counted, diffs: counted.filter(c => inv.counts[c.id] !== Number(c.quantity)) };
  }
  function renderInvProgress() {
    const { cards, counted, diffs } = invDiffs();
    $("inv-progress").innerHTML = `<b>${counted.length}</b> de ${cards.length} contadas · <b class="${diffs.length || inv.extras.length ? "bad" : ""}">${diffs.length + inv.extras.length}</b> diferença(s)`;
    $("inv-review").disabled = !counted.length && !inv.extras.length;
  }

  $("inv-review").addEventListener("click", () => {
    const { cards, counted, diffs } = invDiffs();
    const missing = cards.length - counted.length;
    openModal(`<h3>Gravar inventário</h3>
      <p class="muted small">${esc(invScopeLabel())}</p>
      <p><b>${counted.length}</b> carta(s) contada(s)${missing ? `, <b class="bad">${missing} sem contagem</b> (essas não serão alteradas)` : ""}.</p>
      ${diffs.length || inv.extras.length ? `<table class="m-table"><thead><tr><th>Carta</th><th>Sistema</th><th>Contado</th><th></th></tr></thead><tbody>
        ${diffs.map(c => { const v = inv.counts[c.id]; return `<tr><td><b>${esc(c.sigla)} ${esc(num(c.id))}</b> ${esc(c.name)}</td><td>${c.quantity}</td><td>${v}</td><td class="${v > c.quantity ? "plus" : "bad"}">${v > c.quantity ? "+" : ""}${v - c.quantity}</td></tr>`; }).join("")}
        ${inv.extras.map(x => `<tr><td><b>${esc(x.sigla)} ${esc(x.number)}</b> achada fora da lista</td><td>–</td><td>${x.quantity}</td><td class="plus">+${x.quantity}</td></tr>`).join("")}
      </tbody></table>` : `<p class="ok-msg">✓ Tudo bateu. Nada muda no estoque, só fica o registro da conferência.</p>`}
      <label class="field"><span>Observação (opcional)</span><input type="text" id="inv-note" maxlength="200" placeholder="Ex.: inventário de 30/12"></label>
      <div class="m-actions"><button type="button" class="b-no" data-close>Voltar</button><button type="button" class="b-ok" id="inv-apply">Gravar</button></div>`);
    $("inv-apply").addEventListener("click", async e => {
      const b = e.target; b.disabled = true; b.textContent = "Gravando…";
      try {
        const r = await api("inventory", {
          scope: invScopeLabel(), note: $("inv-note").value,
          items: counted.map(c => ({ id: c.id, expected: Number(c.quantity), counted: inv.counts[c.id] })),
          extras: inv.extras
        });
        const conflictIds = new Set((r.conflicts || []).map(x => x.id));
        counted.forEach(c => { if (!conflictIds.has(c.id)) delete inv.counts[c.id]; });
        inv.extras = []; saveInv(); closeModal();
        if (r.conflicts && r.conflicts.length) {
          alert("Gravado, mas " + r.conflicts.length + " carta(s) mudaram no sistema durante a contagem (alguma troca foi aprovada) e não foram alteradas:\n\n" +
            r.conflicts.map(x => `• ${x.name}: era ${x.expected}, agora ${x.now}`).join("\n") + "\n\nConte essas de novo.");
        } else toast(`Inventário gravado: ${r.adjusted} ajuste(s).`);
        await refresh();
      } catch (err) { toast(err.message, true); b.disabled = false; b.textContent = "Gravar"; }
    });
  });

  /* ---------- Lista impressa ---------- */
  $("inv-print").addEventListener("click", () => {
    const cards = invScopeCards();
    if (!cards.length) return toast("Nenhuma carta para imprimir nesta seleção.", true);
    const groups = new Map();
    cards.forEach(c => { const k = setKey(c) + "|" + typeOf(c); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); });
    const today = new Date().toLocaleDateString("pt-BR");
    $("print-area").innerHTML = `<header class="p-head"><strong>Bulk Comunitário · Lista de conferência</strong><span>${esc(invScopeLabel())} · ${today}</span><span>Contado por: ____________________</span></header>` +
      [...groups.values()].map(list => {
        const f = list[0], units = list.reduce((s, c) => s + Number(c.quantity || 0), 0);
        return `<section class="p-div"><h2><span class="p-sig">${esc(setKey(f))}</span> ${esc(f.setName)} — ${esc(typeOf(f))}<small>${list.length} carta(s) · ${units} unidade(s)</small></h2>
          <table><thead><tr><th class="c-n">Nº</th><th>Carta</th><th class="c-q">Sistema</th><th class="c-q">Contado</th><th class="c-o">Obs.</th></tr></thead><tbody>
          ${list.map(c => `<tr><td class="c-n">${esc(num(c.id))}</td><td>${esc(c.name)}</td><td class="c-q">${c.quantity}</td><td class="c-q box"></td><td class="c-o"></td></tr>`).join("")}
          <tr class="p-extra"><td class="c-n"></td><td>Fora da lista: ______________________</td><td class="c-q"></td><td class="c-q box"></td><td class="c-o"></td></tr>
          </tbody></table></section>`;
      }).join("");
    document.body.classList.add("printing");
    const done = () => { document.body.classList.remove("printing"); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    setTimeout(() => { window.print(); setTimeout(done, 1500); }, 100);
  });

  /* ---------- Conferência no balcão (aprovar) ---------- */
  function openApprove(m) {
    if (!m) return;
    const rows = (list, op) => list.map((c, i) => {
      const code = `${c.sigla || ""} ${num(c.id)}`.trim();
      return `<div class="chk-row" data-op="${op}" data-id="${esc(c.id)}" data-max="${Number(c.quantity)}">
        <label class="chk"><input type="checkbox"><span></span></label>${img(c.image, code)}
        <div class="inv-info"><strong>${esc(code)}</strong><span>${esc(c.name)}</span><small>pedido: ${c.quantity}</small></div>
        <div class="inv-ctl"><button type="button" data-d="-1" aria-label="Diminuir">−</button><b class="chk-q">${Number(c.quantity)}</b><button type="button" data-d="1" aria-label="Aumentar">+</button></div></div>`;
    }).join("");
    const out = m.cards.filter(c => c.operation === "Retirada"), inn = m.cards.filter(c => c.operation === "Entrada");
    const extras = [];
    openModal(`<h3>Conferir no balcão</h3><p class="muted small">${esc(m.name)} · ${esc(m.protocol)}</p>
      <p class="small">Marque cada carta conferida na mão. Se algo mudou no balcão, ajuste a quantidade (pode zerar).</p>
      ${out.length ? `<h4 class="chk-h">📤 Saindo para o cliente</h4>${rows(out, "Retirada")}` : ""}
      ${inn.length ? `<h4 class="chk-h">📥 Entrando no Bulk</h4>${rows(inn, "Entrada")}` : ""}
      <details class="inv-extra"><summary>➕ O cliente deixou uma carta diferente</summary>
        <div class="inv-extra-form"><input type="text" id="ap-x-sigla" placeholder="Sigla" autocapitalize="characters" autocomplete="off"><input type="text" id="ap-x-num" placeholder="Número" inputmode="numeric" autocomplete="off"><input id="ap-x-qty" type="number" min="1" max="99" value="1"><button type="button" id="ap-x-add" class="b-tool">Adicionar</button></div>
        <div id="ap-extras"></div></details>
      <p id="ap-balance" class="small"></p>
      <div class="m-actions"><button type="button" class="b-no" data-close>Voltar</button><button type="button" class="b-ok" id="ap-go" disabled>✓ Aprovar troca</button></div>`);
    const body = $("modal-body");
    const update = () => {
      const all = [...body.querySelectorAll(".chk-row")];
      const done = all.every(r => r.querySelector("input").checked);
      let o = 0, n = 0;
      all.forEach(r => { const q = Number(r.querySelector(".chk-q").textContent); r.classList.toggle("changed", q !== Number(r.dataset.max)); if (r.dataset.op === "Retirada") o += q; else n += q; });
      extras.forEach(x => { n += x.quantity; });
      $("ap-balance").innerHTML = `Sai <b>${o}</b> · entra <b>${n}</b>` + (o > n ? ` <span class="bad">· entra menos do que sai</span>` : "");
      $("ap-go").disabled = !done;
      $("ap-go").textContent = done ? "✓ Aprovar troca" : `Marque as ${all.filter(r => !r.querySelector("input").checked).length} carta(s) que faltam`;
    };
    body.addEventListener("change", update);
    body.addEventListener("click", e => {
      const b = e.target.closest(".chk-row [data-d]"); if (!b) return;
      const row = b.closest(".chk-row"), q = row.querySelector(".chk-q");
      q.textContent = Math.max(0, Math.min(Number(row.dataset.max), Number(q.textContent) + Number(b.dataset.d)));
      row.querySelector("input").checked = true; update();
    });
    $("ap-x-add").addEventListener("click", () => {
      const sigla = $("ap-x-sigla").value.trim().toUpperCase(), number = $("ap-x-num").value.trim().toUpperCase().replace(/\s+/g, "").split("/")[0];
      if (!sigla || !number) return toast("Informe a sigla e o número.", true);
      extras.push({ sigla, number, quantity: Math.max(1, Math.min(99, Number($("ap-x-qty").value) || 1)) });
      $("ap-x-num").value = "";
      $("ap-extras").innerHTML = extras.map(x => `<div class="inv-xrow"><b>${esc(x.sigla)} ${esc(x.number)}</b> × ${x.quantity}</div>`).join("");
      update();
    });
    update();
    $("ap-go").addEventListener("click", async e => {
      const b = e.target; b.disabled = true; b.textContent = "Aprovando…";
      const adjust = [...body.querySelectorAll(".chk-row")].map(r => ({ operation: r.dataset.op, id: r.dataset.id, quantity: Number(r.querySelector(".chk-q").textContent) }));
      try {
        const r = await api("approve", { protocol: m.protocol, checked: true, adjust, extraDeposits: extras });
        closeModal();
        const mexeu = extras.length || adjust.some(x => { const c = m.cards.find(k => k.id === x.id && k.operation === x.operation); return c && Number(c.quantity) !== x.quantity; });
        if (mexeu && !Array.isArray(r.changes)) alert("Atenção: o script do Google ainda é a versão antiga e aprovou a troca SEM os ajustes do balcão. Atualize o Code.gs e corrija pelo Inventário.");
        toast(r.changes && r.changes.length ? "Aprovada com ajustes do balcão. Estoque atualizado." : "Troca aprovada e estoque atualizado.");
        await refresh();
      } catch (err) { toast(err.message, true); b.disabled = false; update(); }
    });
  }

  /* ---------- Clientes ---------- */
  async function loadClients() {
    if (!state.clients) $("client-list").innerHTML = `<div class="empty">Carregando…</div>`;
    try { state.clients = (await api("clients")).clients || []; renderClients(); }
    catch (err) { toast(err.message, true); }
  }
  $("client-filter").addEventListener("input", e => { state.clientsQ = plain(e.target.value); renderClients(); });
  const fmtDate = iso => iso ? new Date(iso).toLocaleDateString("pt-BR") : "–";
  function renderClients() {
    const q = state.clientsQ, qd = q.replace(/\D/g, "");
    const list = (state.clients || []).filter(c => !q || plain(c.name).includes(q) || (qd && c.phone.includes(qd)))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    $("client-list").innerHTML = list.length ? list.map(c => `<div class="c-row">
      <div><strong>${esc(c.name)}</strong><small class="${c.valid ? "" : "bad"}">${esc(fmtPhone(c.phone))}${c.valid ? "" : " · telefone fora do padrão"}</small>
      <small>${c.hasPin ? "🔒 PIN ativo" : "🔓 PIN liberado"} · ${c.trades} troca(s) · último acesso ${fmtDate(c.lastAccess)}</small></div>
      <button type="button" class="b-tool" data-edit="${esc(c.phone)}">Editar</button></div>`).join("")
      : `<div class="empty">Nenhum cliente encontrado.</div>`;
    $("client-list").querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => editClient(b.dataset.edit)));
  }
  function editClient(phone) {
    const c = (state.clients || []).find(x => x.phone === phone); if (!c) return;
    openModal(`<h3>Editar cliente</h3>
      <label class="field"><span>Nome completo</span><input type="text" id="ec-name" value="${esc(c.name)}" maxlength="80"></label>
      <label class="field"><span>WhatsApp (DDD + número, sem o 55)</span><input type="tel" id="ec-phone" value="${esc(fmtPhone(c.phone))}" inputmode="numeric" maxlength="20"></label>
      <label class="check" id="ec-hist-wrap" hidden><input type="checkbox" id="ec-hist" checked> Atualizar o telefone também nas ${c.trades} troca(s) antigas</label>
      <div class="pin-box"><b>PIN</b> <small class="muted">${c.hasPin ? "Cliente tem PIN ativo." : "PIN liberado: o cliente cria um novo pelo site."}</small>
        <label class="radio"><input type="radio" name="ec-pin" value="keep" checked> Manter o PIN atual</label>
        <label class="radio"><input type="radio" name="ec-pin" value="new"> Definir novo PIN agora</label>
        <input type="password" id="ec-pin" inputmode="numeric" maxlength="4" placeholder="4 números" autocomplete="new-password" hidden>
        <label class="radio"><input type="radio" name="ec-pin" value="clear"> Liberar PIN (o cliente escolhe um novo no site, em Criar cadastro)</label>
      </div>
      <p id="ec-msg" class="small"></p>
      <div class="m-actions"><button type="button" class="b-no" data-close>Cancelar</button><button type="button" class="b-ok" id="ec-save">Salvar</button></div>`);
    const digitsOf = v => { let d = String(v).replace(/\D/g, "").replace(/^0+/, ""); if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2); return d; };
    const refreshForm = () => {
      const changed = digitsOf($("ec-phone").value) !== c.phone;
      $("ec-hist-wrap").hidden = !changed || !c.trades;
      const mode = document.querySelector('input[name="ec-pin"]:checked').value;
      $("ec-pin").hidden = mode !== "new";
      $("ec-msg").innerHTML = changed && mode === "keep" ? `<span class="bad">O PIN está ligado ao telefone: ao trocar o telefone ele será liberado, a não ser que você defina um novo agora.</span>` : "";
    };
    $("modal-body").addEventListener("input", refreshForm); $("modal-body").addEventListener("change", refreshForm); refreshForm();
    $("ec-save").addEventListener("click", async e => {
      const mode = document.querySelector('input[name="ec-pin"]:checked').value, pin = $("ec-pin").value.trim();
      if (mode === "new" && !/^\d{4}$/.test(pin)) return toast("O novo PIN precisa ter 4 números.", true);
      const b = e.target; b.disabled = true; b.textContent = "Salvando…";
      try {
        const r = await api("updateClient", { phone: c.phone, name: $("ec-name").value, newPhone: $("ec-phone").value, pin: mode === "new" ? pin : "", clearPin: mode === "clear", updateHistory: $("ec-hist").checked });
        closeModal();
        toast("Cliente salvo" + (r.pin === "novo" ? " com novo PIN" : r.pin === "liberado" ? ". PIN liberado" : "") + (r.history ? ` · ${r.history} troca(s) atualizadas` : "") + ".");
        await loadClients();
      } catch (err) { toast(err.message, true); b.disabled = false; b.textContent = "Salvar"; }
    });
  }

  try {
    const saved = sessionStorage.getItem("bulk_admin_token");
    if (saved) { state.token = saved; showDashboard(); refresh(); }
  } catch (e) {}
})();
