/* =========================================================
   BULK COMUNITÁRIO V3 — painel administrativo
   ========================================================= */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const cfg = window.BULK_CONFIG || {};
  const state = { token: "", data: { movements: [], stock: [], totals: {} }, status: "Pendente", view: "thumbs", q: "" };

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
  function render() { renderSummary(); renderRequests(); renderStock(); }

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
    if (action === "approve" && !confirm("Confirma que a troca foi feita na loja? O estoque será atualizado.")) return;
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

  try {
    const saved = sessionStorage.getItem("bulk_admin_token");
    if (saved) { state.token = saved; showDashboard(); refresh(); }
  } catch (e) {}
})();
