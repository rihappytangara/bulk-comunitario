/**
 * BULK COMUNITÁRIO — BACKEND V3
 * Google Sheets + Google Apps Script
 *
 * NOVIDADES DA V3
 * - Cadastro de clientes com telefone + PIN (aba "Clientes").
 * - Cartas deixadas informadas por SIGLA + NÚMERO (aba "Coleções").
 * - Estoque com sigla, tipo e valor de referência em R$ (colunas G a K).
 * - Histórico do cliente, miniaturas e valor total do Bulk no painel.
 * - Painel: inventário por divisória (aba "Inventário" com o registro), lista impressa,
 *   conferência no balcão ao aprovar e edição de clientes (nome, telefone e PIN).
 *
 * PRIMEIRA INSTALAÇÃO DA V3 (uma vez só):
 *   1. Cole este arquivo no lugar do Código e salve.
 *   2. Execute prepararV3()           -> cria abas/colunas novas sem apagar nada.
 *   3. Execute atualizarColecoes()    -> preenche a aba Coleções com as siglas.
 *   4. Execute atualizarValores()     -> sigla, tipo e valor de cada carta do Estoque.
 *      Se o registro disser "continua automaticamente", não precisa fazer nada.
 *   5. Execute instalarRotinaDiaria() -> atualiza os valores toda madrugada.
 *   6. Implantar > Gerenciar implantações > lápis > Nova versão > Implantar.
 *
 * Não execute setup() nem configureAdminPassword() de novo.
 */
const CONFIG = {
  SPREADSHEET_PROPERTY: "BULK_SPREADSHEET_ID",
  TIMEZONE: "America/Cuiaba",
  WEEKLY_LIMIT: 7,
  HEADERS: ["Protocolo", "Data e hora", "Nome", "Telefone", "Total retirado", "Total deixado", "Status", "Atualizado em", "Observação", "Separada em"],
  DETAIL_HEADERS: ["Protocolo", "Operação", "Carta ID", "Nome da carta", "Coleção", "Número", "Quantidade"],
  STOCK_HEADERS: ["Carta ID", "Nome", "Coleção", "Número", "Quantidade", "Última atualização",
    "Sigla", "Valor ref. (R$)", "Valor manual (R$)", "Tipo", "Valor atualizado em"],
  CLIENT_HEADERS: ["Telefone", "Nome", "PIN (protegido)", "Cadastrado em", "Último acesso"],
  COLLECTION_HEADERS: ["Sigla", "Coleção", "Código TCGdex", "Série", "Maior número", "Lançamento"],
  ADMIN_HASH: "BULK_ADMIN_PASSWORD_SHA256",
  CLIENT_SECRET: "BULK_CLIENT_SECRET",
  CLIENT_TOKEN_DAYS: 90,
  PIN_MAX_TRIES: 5,
  API: "https://api.tcgdex.net/v2/",
  ASSETS: "https://assets.tcgdex.net/",
  // Câmbio de reserva, usado só se a cotação online não responder.
  EUR_BRL_FALLBACK: 6.2,
  USD_BRL_FALLBACK: 5.4
};

// Colunas do Estoque (1 = A)
const ST = { ID: 1, NAME: 2, SET: 3, NUM: 4, QTY: 5, UPD: 6, SIGLA: 7, VREF: 8, VMAN: 9, TYPE: 10, VUPD: 11 };

/* =========================================================
   INSTALAÇÃO
   ========================================================= */

function setup() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(CONFIG.SPREADSHEET_PROPERTY);
  const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.create("Bulk Comunitário - Ri Happy Tangará");
  ensureSheet_(ss, "Movimentações", CONFIG.HEADERS);
  ensureSheet_(ss, "Detalhes", CONFIG.DETAIL_HEADERS);
  ensureSheet_(ss, "Estoque", CONFIG.STOCK_HEADERS);
  props.setProperty(CONFIG.SPREADSHEET_PROPERTY, ss.getId());
  Logger.log("Planilha: " + ss.getUrl());
  return ss.getUrl();
}

/** Cria as abas e colunas novas da V3 sem apagar nenhum dado existente. */
function prepararV3() {
  const ss = getSpreadsheet_();
  ensureSheet_(ss, "Clientes", CONFIG.CLIENT_HEADERS);
  ss.getSheetByName("Clientes").getRange("A:A").setNumberFormat("@");
  ensureSheet_(ss, "Coleções", CONFIG.COLLECTION_HEADERS);
  ensureHeaders_(ss.getSheetByName("Estoque"), CONFIG.STOCK_HEADERS);
  ensureHeaders_(ss.getSheetByName("Movimentações"), CONFIG.HEADERS);
  clientSecret_();
  Logger.log("V3 preparada. Agora execute atualizarColecoes().");
}

function ensureSheet_(ss, name, headers) {
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight("bold").setBackground("#0878c9").setFontColor("#fff");
  }
  return sh;
}

/** Escreve os títulos que faltam na linha 1 (não mexe nos que já existem). */
function ensureHeaders_(sh, headers) {
  if (!sh) return;
  if (sh.getMaxColumns() < headers.length) sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
  const current = sh.getRange(1, 1, 1, headers.length).getValues()[0];
  headers.forEach((title, i) => {
    if (!current[i]) {
      sh.getRange(1, i + 1).setValue(title).setFontWeight("bold").setBackground("#0878c9").setFontColor("#fff");
    }
  });
}

function configureAdminPassword() {
  const password = "TROQUE_POR_UMA_SENHA_FORTE_DE_12_OU_MAIS_CARACTERES";
  if (password.indexOf("TROQUE_POR_") === 0 || password.length < 12) {
    throw new Error("Edite a senha dentro de configureAdminPassword() antes de executar.");
  }
  PropertiesService.getScriptProperties().setProperty(CONFIG.ADMIN_HASH, sha256_(password));
  Logger.log("Senha administrativa configurada. Remova a senha literal do código e salve.");
}

/* =========================================================
   ENTRADAS DO WEB APP
   ========================================================= */

function doGet(e) {
  const p = e && e.parameter ? e.parameter : {};
  if (p.action !== "stock") {
    return ContentService.createTextOutput("Bulk Comunitário API").setMimeType(ContentService.MimeType.TEXT);
  }
  let result;
  try {
    result = publicStock_();
  } catch (err) {
    result = { ok: false, message: err && err.message ? err.message : "Erro ao consultar estoque.", stock: [], collections: [] };
  }
  const payload = JSON.stringify(Object.assign({ type: "BULK_STOCK_RESPONSE", requestId: String(p.requestId || "") }, result))
    .replace(/</g, "\\u003c");
  const html = '<!doctype html><html><body><script>window.top.postMessage(' + payload + ', "*");</script>Consulta concluída.</body></html>';
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function doPost(e) {
  let p = {};
  try {
    p = JSON.parse((e && e.parameter && e.parameter.payload) || "{}");
    let result;
    switch (p.action || "") {
      case "signup": result = clientSignup_(p); break;
      case "clientLogin": result = clientLogin_(p); break;
      case "me": result = clientMe_(p); break;
      case "register": result = registerMovement_(p); break;
      case "stock": result = publicStock_(); break;
      case "login": result = adminLogin_(p); break;
      case "list": result = adminList_(p); break;
      case "approve": result = adminApprove_(p); break;
      case "reject": result = adminReject_(p); break;
      case "separate": result = adminSeparate_(p); break;
      case "clients": result = adminClients_(p); break;
      case "updateClient": result = adminUpdateClient_(p); break;
      case "inventory": result = adminInventory_(p); break;
      default: throw new Error("Ação inválida.");
    }
    return responseHtml_(Object.assign({ requestId: p.requestId || "" }, result));
  } catch (err) {
    return responseHtml_({ ok: false, requestId: p.requestId || "", message: err && err.message ? err.message : "Erro inesperado." });
  }
}

/* =========================================================
   CLIENTES (telefone + PIN)
   ========================================================= */

/* Telefone sempre gravado no mesmo padrão: DDD + 9 + 8 dígitos (11 números, sem o 55).
   Aceita o que o celular costuma preencher: +55, 0 de longa distância, código de operadora. */
const DDDS_BR = "11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99".split(" ");

function phoneDigits_(value) {
  let d = String(value || "").replace(/\.0+$/, "").replace(/\D/g, "").replace(/^0+/, "");
  if ((d.length === 12 || d.length === 13) && d.indexOf("55") === 0) d = d.slice(2); // tira o +55
  else if (d.length === 13) d = d.slice(2);                                        // tira o código de operadora
  return d;
}

function normalizePhone_(value) {
  const d = phoneDigits_(value);
  if (d.length >= 3 && DDDS_BR.indexOf(d.slice(0, 2)) >= 0 && "2345".indexOf(d[2]) >= 0) {
    throw new Error("Esse parece um telefone fixo. Use o celular com WhatsApp.");
  }
  if (d.length === 10 && DDDS_BR.indexOf(d.slice(0, 2)) >= 0) {
    throw new Error("Faltou o 9 do celular. Use o formato (" + d.slice(0, 2) + ") 9" + d.slice(2, 6) + "-" + d.slice(6) + ".");
  }
  if (d.length !== 11) throw new Error("Informe o WhatsApp com DDD e 9 dígitos, ex.: (65) 99999-9999.");
  if (DDDS_BR.indexOf(d.slice(0, 2)) < 0) throw new Error("O DDD " + d.slice(0, 2) + " não existe. Confira o número.");
  if (d[2] !== "9") throw new Error("O número precisa ser de celular com WhatsApp: depois do DDD vem o 9.");
  return d;
}

/** Compara telefones já gravados, mesmo os salvos fora do padrão (com 55, com ".0"). */
function samePhone_(stored, phone) {
  return phoneDigits_(stored) === phone;
}

function clientSecret_() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty(CONFIG.CLIENT_SECRET);
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty(CONFIG.CLIENT_SECRET, secret);
  }
  return secret;
}

function pinHash_(phone, pin) {
  return sha256_(clientSecret_() + "|" + phone + "|" + pin);
}

function hmac_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, clientSecret_())).replace(/=+$/, "");
}

function makeClientToken_(phone) {
  const exp = Date.now() + CONFIG.CLIENT_TOKEN_DAYS * 864e5;
  const body = Utilities.base64EncodeWebSafe(phone + "|" + exp).replace(/=+$/, "");
  return body + "." + hmac_(body);
}

/**
 * Revisa os telefones das abas Clientes e Movimentações.
 * - Corrige sozinho o que é seguro (tirar o +55 quando o número veio completo).
 * - Pinta de vermelho e lista no registro o que precisa de conferência manual
 *   (número cortado, sem o 9, DDD inexistente).
 * Pode ser executada quantas vezes quiser.
 */
function revisarTelefones() {
  const ss = getSpreadsheet_();
  const report = [];
  [["Clientes", 1, 2], ["Movimentações", 4, 3]].forEach(([name, col, nameCol]) => {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() <= 1) return;
    const n = sh.getLastRow() - 1;
    const phones = sh.getRange(2, col, n, 1).getValues();
    const names = sh.getRange(2, nameCol, n, 1).getValues();
    phones.forEach((r, i) => {
      if (r[0] === "" || r[0] === null) return;
      const cell = sh.getRange(i + 2, col);
      try {
        const ok = normalizePhone_(r[0]);
        if (String(r[0]).replace(/\.0+$/, "") !== ok) {
          cell.setNumberFormat("@").setValue(ok);
          report.push(name + " linha " + (i + 2) + " (" + names[i][0] + "): " + r[0] + " → " + ok);
        }
        cell.setBackground(null);
      } catch (err) {
        cell.setBackground("#fde2e2");
        report.push(name + " linha " + (i + 2) + " (" + names[i][0] + "): " + r[0] + " — CONFERIR: " + err.message);
      }
    });
  });
  Logger.log(report.length ? report.join("\n") : "Todos os telefones estão no padrão.");
}

/** Devolve o telefone do cliente dono do token, ou lança erro de sessão. */
function verifyClientToken_(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2 || hmac_(parts[0]) !== parts[1]) throw new Error("Sessão expirada. Entre novamente.");
  let decoded = parts[0];
  while (decoded.length % 4) decoded += "=";
  const text = Utilities.newBlob(Utilities.base64DecodeWebSafe(decoded)).getDataAsString();
  const [phone, exp] = text.split("|");
  if (!phone || Number(exp) < Date.now()) throw new Error("Sessão expirada. Entre novamente.");
  return phone;
}

function clientsSheet_(ss) {
  const sh = ss.getSheetByName("Clientes");
  if (!sh) throw new Error("Cadastro de clientes ainda não configurado. A loja precisa executar prepararV3().");
  return sh;
}

function findClient_(sh, phone) {
  const last = sh.getLastRow();
  if (last <= 1) return null;
  const rows = sh.getRange(2, 1, last - 1, 5).getValues();
  for (let i = 0; i < rows.length; i++) {
    if (samePhone_(rows[i][0], phone)) {
      return { row: i + 2, phone: phone, name: String(rows[i][1] || ""), hash: String(rows[i][2] || "") };
    }
  }
  return null;
}

function checkPin_(pin) {
  if (!/^\d{4}$/.test(String(pin || ""))) throw new Error("O PIN precisa ter 4 números.");
}

function clientSignup_(p) {
  const phone = normalizePhone_(p.phone);
  const name = String(p.name || "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (name.length < 3) throw new Error("Informe seu nome completo.");
  checkPin_(p.pin);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = clientsSheet_(getSpreadsheet_());
    const existing = findClient_(sh, phone);
    const now = new Date();
    if (existing && existing.hash) throw new Error("Este telefone já tem cadastro. Use a opção Entrar com o seu PIN.");
    if (existing) {
      // PIN apagado pela loja na planilha: o cliente define um novo.
      sh.getRange(existing.row, 2, 1, 4).setValues([[name, pinHash_(phone, p.pin), sh.getRange(existing.row, 4).getValue() || now, now]]);
    } else {
      sh.appendRow(["'" + phone, name, pinHash_(phone, p.pin), now, now]);
    }
    return { ok: true, token: makeClientToken_(phone), client: { name: name, phone: phone } };
  } finally {
    lock.releaseLock();
  }
}

function clientLogin_(p) {
  const phone = normalizePhone_(p.phone);
  checkPin_(p.pin);
  const cache = CacheService.getScriptCache();
  const key = "pinfail_" + phone;
  const fails = Number(cache.get(key) || 0);
  if (fails >= CONFIG.PIN_MAX_TRIES) throw new Error("Muitas tentativas erradas. Aguarde 15 minutos ou fale com a loja.");
  const sh = clientsSheet_(getSpreadsheet_());
  const client = findClient_(sh, phone);
  if (!client) throw new Error("Telefone não cadastrado. Toque em Criar cadastro.");
  if (!client.hash) throw new Error("Seu PIN foi liberado pela loja. Toque em Criar cadastro para definir um novo.");
  if (pinHash_(phone, p.pin) !== client.hash) {
    cache.put(key, String(fails + 1), 900);
    throw new Error("PIN incorreto. Tentativas restantes: " + Math.max(0, CONFIG.PIN_MAX_TRIES - fails - 1) + ".");
  }
  cache.remove(key);
  sh.getRange(client.row, 5).setValue(new Date());
  return { ok: true, token: makeClientToken_(phone), client: { name: client.name, phone: phone } };
}

/** Perfil + histórico de movimentações do cliente. */
function clientMe_(p) {
  const phone = verifyClientToken_(p.token);
  const ss = getSpreadsheet_();
  const client = findClient_(clientsSheet_(ss), phone);
  if (!client) throw new Error("Sessão expirada. Entre novamente.");
  const movementsSheet = ss.getSheetByName("Movimentações");
  const collections = collectionsById_(ss);
  const rows = movementsSheet.getLastRow() > 1 ? movementsSheet.getRange(2, 1, movementsSheet.getLastRow() - 1, 10).getValues() : [];
  const mine = rows.filter(r => samePhone_(r[3], phone));
  const protocols = new Set(mine.map(r => String(r[0])));
  const details = detailsByProtocol_(ss, protocols, collections);
  return {
    ok: true,
    client: { name: client.name, phone: phone },
    usedThisWeek: getWithdrawalsThisWeek_(movementsSheet, phone, new Date()),
    weeklyLimit: CONFIG.WEEKLY_LIMIT,
    movements: mine.map(r => movementJson_(r, details)).reverse().slice(0, 50)
  };
}

/* =========================================================
   COLEÇÕES E IMAGENS
   ========================================================= */

/** Lê a aba Coleções: lista de { sigla, name, setId, serie, total }. */
function readCollections_(ss) {
  const sh = ss.getSheetByName("Coleções");
  if (!sh || sh.getLastRow() <= 1) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues()
    .filter(r => r[0] && r[2])
    .map(r => ({
      sigla: String(r[0]).trim().toUpperCase(),
      name: String(r[1] || ""),
      setId: String(r[2]).trim(),
      serie: String(r[3] || "").trim(),
      total: Number(r[4]) || 0,
      release: r[5] instanceof Date ? Utilities.formatDate(r[5], "UTC", "yyyy-MM-dd") : String(r[5] || "")
    }));
}

function collectionsById_(ss) {
  const map = new Map();
  readCollections_(ss).forEach(c => { if (!map.has(c.setId)) map.set(c.setId, c); });
  return map;
}

function collectionsBySigla_(ss) {
  const map = new Map();
  readCollections_(ss).forEach(c => { if (!map.has(c.sigla)) map.set(c.sigla, c); });
  return map;
}

function splitCardId_(cardId) {
  const id = String(cardId || "");
  const cut = id.lastIndexOf("-");
  return cut < 1 ? { setId: "", localId: id } : { setId: id.slice(0, cut), localId: id.slice(cut + 1) };
}

function cardImage_(cardId, collections) {
  const parts = splitCardId_(cardId);
  const c = collections.get(parts.setId);
  if (!c || !c.serie) return "";
  return CONFIG.ASSETS + "pt/" + c.serie + "/" + parts.setId + "/" + parts.localId + "/low.webp";
}

function cardSigla_(cardId, collections) {
  const c = collections.get(splitCardId_(cardId).setId);
  return c ? c.sigla : "";
}

/** Busca todas as coleções na TCGdex e monta a aba Coleções (mantém linhas manuais). */
function atualizarColecoes() {
  const ss = getSpreadsheet_();
  const sh = ensureSheet_(ss, "Coleções", CONFIG.COLLECTION_HEADERS);
  const ptList = fetchJson_(CONFIG.API + "pt/sets") || [];
  const enList = fetchJson_(CONFIG.API + "en/sets") || [];
  const ptNames = new Map(ptList.map(s => [s.id, s.name]));
  const ids = enList.map(s => s.id);

  const found = [];
  for (let i = 0; i < ids.length; i += 25) {
    const batch = ids.slice(i, i + 25);
    const responses = UrlFetchApp.fetchAll(batch.map(id => ({ url: CONFIG.API + "en/sets/" + encodeURIComponent(id), muteHttpExceptions: true })));
    responses.forEach(resp => {
      if (resp.getResponseCode() !== 200) return;
      try {
        const set = JSON.parse(resp.getContentText());
        const sigla = set.abbreviation && set.abbreviation.official;
        if (!sigla) return;
        // Maior número real da coleção (promos e secretas passam do total oficial).
        const maxNumber = (set.cards || []).reduce((m, c) => /^\d+$/.test(String(c.localId)) ? Math.max(m, Number(c.localId)) : m, 0);
        found.push([String(sigla).toUpperCase(), ptNames.get(set.id) || set.name, set.id,
          set.serie ? set.serie.id : "", maxNumber || (set.cardCount && set.cardCount.total) || 0, set.releaseDate || ""]);
      } catch (e) { /* ignora a coleção com resposta inválida */ }
    });
  }
  if (!found.length) throw new Error("A TCGdex não respondeu. Tente novamente mais tarde.");

  // Mais recentes primeiro; em sigla repetida vale a coleção mais recente.
  found.sort((a, b) => String(b[5]).localeCompare(String(a[5])));
  const seen = new Set(), rows = [];
  found.forEach(r => { if (!seen.has(r[0])) { seen.add(r[0]); rows.push(r); } });

  // Linhas digitadas manualmente (código que a TCGdex não devolveu) são mantidas.
  const fetchedIds = new Set(rows.map(r => r[2]));
  const manual = sh.getLastRow() > 1
    ? sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues().filter(r => r[0] && r[2] && !fetchedIds.has(String(r[2])))
    : [];
  const all = manual.concat(rows);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 6).clearContent();
  sh.getRange(2, 1, all.length, 6).setValues(all);
  sh.autoResizeColumns(1, 6);
  Logger.log("Coleções atualizadas: " + all.length + " (" + manual.length + " manuais mantidas).");
}

/* =========================================================
   VALORES, TIPOS E SIGLAS DO ESTOQUE
   ========================================================= */

const TYPE_PT = {
  Grass: "Planta", Fire: "Fogo", Water: "Água", Lightning: "Raio", Psychic: "Psíquico", Fighting: "Lutador",
  Darkness: "Sombrio", Metal: "Metal", Fairy: "Fada", Dragon: "Dragão", Colorless: "Incolor"
};

function exchangeRates_() {
  const props = PropertiesService.getScriptProperties();
  try {
    const data = fetchJson_("https://open.er-api.com/v6/latest/EUR");
    if (data && data.rates && data.rates.BRL && data.rates.USD) {
      const rates = { eur: data.rates.BRL, usd: data.rates.BRL / data.rates.USD };
      props.setProperty("BULK_RATES", JSON.stringify(rates));
      return rates;
    }
  } catch (e) {}
  const saved = props.getProperty("BULK_RATES");
  return saved ? JSON.parse(saved) : { eur: CONFIG.EUR_BRL_FALLBACK, usd: CONFIG.USD_BRL_FALLBACK };
}

/** Preço de referência em R$ a partir dos dados da TCGdex (Cardmarket; se faltar, TCGplayer). */
function priceBrl_(card, rates) {
  const pricing = card && card.pricing;
  if (!pricing) return "";
  const cm = pricing.cardmarket;
  const eur = cm && (cm.trend || cm.avg || cm.avg30 || cm["trend-holo"] || cm["avg-holo"]);
  if (eur) return Math.round(eur * rates.eur * 100) / 100;
  const tp = pricing.tcgplayer;
  if (tp) {
    const variant = tp.normal || tp.holofoil || tp["reverse-holofoil"];
    const usd = variant && (variant.marketPrice || variant.midPrice);
    if (usd) return Math.round(usd * rates.usd * 100) / 100;
  }
  return "";
}

function typeLabel_(card) {
  if (!card) return "";
  if (card.category === "Trainer") return "Treinador";
  if (card.category === "Energy") return "Energia";
  const t = card.types && card.types[0];
  return TYPE_PT[t] || t || "";
}

/**
 * Atualiza Sigla, Valor ref., Tipo (e Nome, se vazio) de cada linha do Estoque.
 * Não mexe em Quantidade nem em Valor manual. Se o tempo do Google acabar,
 * agenda a continuação sozinho em 1 minuto.
 */
function atualizarValores() {
  const started = Date.now();
  const props = PropertiesService.getScriptProperties();
  const ss = getSpreadsheet_();
  const sh = ss.getSheetByName("Estoque");
  ensureHeaders_(sh, CONFIG.STOCK_HEADERS);
  const last = sh.getLastRow();
  if (last <= 1) return;
  const collections = collectionsById_(ss);
  const rates = exchangeRates_();
  const ids = sh.getRange(2, 1, last - 1, 2).getValues();
  let start = Number(props.getProperty("BULK_VALUES_CURSOR") || 0);
  if (start >= ids.length) start = 0;

  for (let i = start; i < ids.length; i += 40) {
    if (Date.now() - started > 4.5 * 60 * 1000) {
      props.setProperty("BULK_VALUES_CURSOR", String(i));
      scheduleContinuation_();
      Logger.log("Parcial: linhas " + (start + 2) + " a " + (i + 1) + ". Continua automaticamente em 1 minuto.");
      return;
    }
    const batch = ids.slice(i, i + 40).map((r, j) => ({ row: i + j + 2, id: String(r[0] || "").trim(), name: r[1] }));
    const valid = batch.filter(b => b.id);
    const responses = UrlFetchApp.fetchAll(valid.map(b => ({ url: CONFIG.API + "en/cards/" + encodeURIComponent(b.id), muteHttpExceptions: true })));
    const now = new Date();
    valid.forEach((b, j) => {
      let card = null;
      if (responses[j].getResponseCode() === 200) { try { card = JSON.parse(responses[j].getContentText()); } catch (e) {} }
      const sigla = cardSigla_(b.id, collections);
      if (sigla) sh.getRange(b.row, ST.SIGLA).setValue(sigla);
      if (!card) return;
      const price = priceBrl_(card, rates);
      sh.getRange(b.row, ST.VREF).setValue(price);
      sh.getRange(b.row, ST.TYPE).setValue(typeLabel_(card));
      sh.getRange(b.row, ST.VUPD).setValue(now);
    });
  }
  props.deleteProperty("BULK_VALUES_CURSOR");
  clearContinuation_();
  Logger.log("Valores atualizados em todas as " + ids.length + " linhas. Câmbio: 1 EUR = R$ " + rates.eur.toFixed(2));
}

function scheduleContinuation_() {
  clearContinuation_();
  ScriptApp.newTrigger("atualizarValores").timeBased().after(60 * 1000).create();
}

/** Remove os disparos avulsos de continuação (a rotina diária usa outro nome). */
function clearContinuation_() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === "atualizarValores")
    .forEach(t => ScriptApp.deleteTrigger(t));
}

/** Cria a rotina diária (por volta das 4h) que atualiza os valores. */
function instalarRotinaDiaria() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "rotinaDiaria").forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("rotinaDiaria").timeBased().atHour(4).everyDays(1).inTimezone(CONFIG.TIMEZONE).create();
  Logger.log("Rotina diária instalada: valores atualizados toda madrugada.");
}

function rotinaDiaria() {
  PropertiesService.getScriptProperties().deleteProperty("BULK_VALUES_CURSOR");
  atualizarValores();
}

/* =========================================================
   ESTOQUE PÚBLICO E RESERVAS
   ========================================================= */

function readStockRows_(ss) {
  const sh = ss.getSheetByName("Estoque");
  if (!sh) throw new Error("A aba Estoque não foi encontrada.");
  const last = sh.getLastRow();
  return last > 1 ? sh.getRange(2, 1, last - 1, 11).getValues() : [];
}

function cardValue_(row) {
  const manual = row[ST.VMAN - 1];
  if (manual !== "" && manual !== null && !isNaN(Number(manual))) return Number(manual);
  const ref = row[ST.VREF - 1];
  return ref !== "" && ref !== null && !isNaN(Number(ref)) ? Number(ref) : null;
}

function getPhysicalStockMap_(ss) {
  const map = new Map();
  readStockRows_(ss).forEach(row => {
    const id = String(row[0] || "").trim();
    if (!id) return;
    const item = map.get(id) || {
      id: id, name: String(row[1] || ""), setName: String(row[2] || ""), localId: String(row[3] || ""),
      quantity: 0, value: cardValue_(row), type: String(row[ST.TYPE - 1] || "")
    };
    item.quantity += Math.max(0, Number(row[4]) || 0);
    map.set(id, item);
  });
  return map;
}

function getPendingReservationsMap_(ss) {
  const movements = ss.getSheetByName("Movimentações");
  const details = ss.getSheetByName("Detalhes");
  const reserved = new Map();
  if (!movements || !details || movements.getLastRow() <= 1 || details.getLastRow() <= 1) return reserved;
  const pending = new Set(movements.getRange(2, 1, movements.getLastRow() - 1, 7).getValues()
    .filter(row => String(row[6]) === "Pendente").map(row => String(row[0])));
  if (!pending.size) return reserved;
  details.getRange(2, 1, details.getLastRow() - 1, 7).getValues().forEach(row => {
    if (String(row[1]) !== "Retirada" || !pending.has(String(row[0]))) return;
    const id = String(row[2] || "").trim();
    const quantity = Math.max(0, Number(row[6]) || 0);
    if (id && quantity) reserved.set(id, (reserved.get(id) || 0) + quantity);
  });
  return reserved;
}

function publicStock_() {
  const ss = getSpreadsheet_();
  const collections = collectionsById_(ss);
  const physical = getPhysicalStockMap_(ss);
  const reserved = getPendingReservationsMap_(ss);
  const stock = [];
  physical.forEach(item => {
    const available = Math.max(0, item.quantity - (reserved.get(item.id) || 0));
    if (available > 0) {
      stock.push({
        id: item.id, name: item.name, setName: item.setName, localId: item.localId,
        sigla: cardSigla_(item.id, collections), image: cardImage_(item.id, collections),
        type: item.type, value: item.value, quantity: available
      });
    }
  });
  // Lista compacta de coleções para o campo de sigla: [sigla, nome, código, série, total]
  const list = readCollections_(ss).map(c => [c.sigla, c.name, c.setId, c.serie, c.total]);
  return { ok: true, stock: stock, collections: list, weeklyLimit: CONFIG.WEEKLY_LIMIT };
}

/* =========================================================
   REGISTRO DE MOVIMENTAÇÃO (cliente logado)
   ========================================================= */

function padLocal_(number) {
  const n = String(number || "").trim().toUpperCase().replace(/\s+/g, "");
  if (n.indexOf("/") > 0) return padLocal_(n.split("/")[0]); // "001/132", como vem impresso na carta
  if (/^\d+$/.test(n)) return String(Number(n)).padStart(3, "0");
  return n;
}

function normalizeDeposits_(cards, bySigla, physical) {
  if (!Array.isArray(cards)) return [];
  if (cards.length > 60) throw new Error("Itens demais.");
  return cards.map(card => {
    const sigla = String(card.sigla || "").trim().toUpperCase();
    const col = bySigla.get(sigla);
    if (!col) throw new Error("Sigla de coleção não reconhecida: " + sigla + ".");
    const localId = padLocal_(card.number);
    if (!localId) throw new Error("Informe o número da carta " + sigla + ".");
    if (/^\d+$/.test(localId) && col.total && Number(localId) > col.total) {
      throw new Error(sigla + " " + localId + " não existe: a coleção vai até o número " + col.total + ".");
    }
    const quantity = Math.floor(Number(card.quantity));
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 99) throw new Error("Quantidade inválida em " + sigla + " " + localId + ".");
    const id = col.setId + "-" + localId;
    const known = physical.get(id);
    const name = String((known && known.name) || card.name || (sigla + " " + localId)).trim().slice(0, 100);
    return { id: id, name: name, setName: col.name, localId: localId, quantity: quantity };
  });
}

function normalizeWithdrawals_(cards, physical) {
  if (!Array.isArray(cards)) return [];
  if (cards.length > 20) throw new Error("Itens demais.");
  return cards.map(card => {
    const id = String(card.id || "").trim();
    const item = physical.get(id);
    if (!item) throw new Error("Uma das cartas escolhidas não está mais no estoque. Atualize a página.");
    const quantity = Math.floor(Number(card.quantity));
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 7) throw new Error("Quantidade inválida.");
    return { id: id, name: item.name, setName: item.setName, localId: item.localId, quantity: quantity };
  });
}

function registerMovement_(p) {
  if (p.website) throw new Error("Envio não permitido.");
  const phone = verifyClientToken_(p.token);
  const requestId = String(p.requestId || "").slice(0, 80);
  if (!requestId) throw new Error("Identificador de envio ausente.");
  if (!p.declaration) throw new Error("Confirme a declaração sobre a qualidade das cartas.");

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = getSpreadsheet_();
    const sh = ss.getSheetByName("Movimentações");
    const details = ss.getSheetByName("Detalhes");
    if (!sh || !details) throw new Error("As abas Movimentações ou Detalhes não foram encontradas.");
    const client = findClient_(clientsSheet_(ss), phone);
    if (!client) throw new Error("Sessão expirada. Entre novamente.");

    const last = sh.getLastRow();
    if (last > 1) {
      const found = sh.getRange(2, 1, last - 1, 1).getDisplayValues().flat().find(v => v === requestId);
      if (found) return { ok: true, protocol: found, duplicate: true, status: "Pendente" };
    }

    const physical = getPhysicalStockMap_(ss);
    const deposits = normalizeDeposits_(p.deposits, collectionsBySigla_(ss), physical);
    const withdrawals = normalizeWithdrawals_(p.withdrawals, physical);
    const out = withdrawals.reduce((s, c) => s + c.quantity, 0);
    const inn = deposits.reduce((s, c) => s + c.quantity, 0);
    if (!out && !inn) throw new Error("Adicione pelo menos uma carta.");
    if (out > inn) throw new Error("Para retirar " + out + " carta(s) é preciso deixar pelo menos a mesma quantidade. Faltam " + (out - inn) + ".");

    const now = new Date();
    const used = getWithdrawalsThisWeek_(sh, phone, now);
    if (used + out > CONFIG.WEEKLY_LIMIT) {
      throw new Error("Limite semanal: você já tem " + used + " carta(s) retirada(s) ou reservada(s) nesta semana. Pode retirar mais " + Math.max(0, CONFIG.WEEKLY_LIMIT - used) + ".");
    }
    validateWithdrawalAvailability_(ss, withdrawals, physical);

    const protocol = "BULK-" + Utilities.formatDate(now, CONFIG.TIMEZONE, "yyMMdd-HHmmss") + "-" + Utilities.getUuid().slice(0, 4).toUpperCase();
    sh.appendRow([protocol, now, client.name, "'" + phone, out, inn, "Pendente", now, "", ""]);
    const rows = [];
    withdrawals.forEach(c => rows.push([protocol, "Retirada", c.id, c.name, c.setName, "'" + c.localId, c.quantity]));
    deposits.forEach(c => rows.push([protocol, "Entrada", c.id, c.name, c.setName, "'" + c.localId, c.quantity]));
    if (rows.length) details.getRange(details.getLastRow() + 1, 1, rows.length, 7).setValues(rows);
    return { ok: true, protocol: protocol, status: "Pendente" };
  } finally {
    lock.releaseLock();
  }
}

function validateWithdrawalAvailability_(ss, withdrawals, physical) {
  const reserved = getPendingReservationsMap_(ss);
  const requested = new Map();
  withdrawals.forEach(c => requested.set(c.id, (requested.get(c.id) || 0) + c.quantity));
  requested.forEach((quantity, id) => {
    const item = physical.get(id);
    const available = Math.max(0, (item ? item.quantity : 0) - (reserved.get(id) || 0));
    if (quantity > available) {
      throw new Error("Estoque insuficiente para " + (item ? item.name : id) + ". Disponível agora: " + available + ".");
    }
  });
}

/* =========================================================
   PAINEL ADMINISTRATIVO
   ========================================================= */

function adminLogin_(p) {
  const hash = PropertiesService.getScriptProperties().getProperty(CONFIG.ADMIN_HASH);
  if (!hash) throw new Error("Senha administrativa ainda não configurada.");
  if (sha256_(String(p.password || "")) !== hash) throw new Error("Senha incorreta.");
  const token = Utilities.getUuid() + Utilities.getUuid();
  CacheService.getScriptCache().put("bulk_admin_" + token, "1", 21600);
  return { ok: true, token: token, expiresIn: 21600 };
}

function requireAdmin_(token) {
  if (!token || CacheService.getScriptCache().get("bulk_admin_" + token) !== "1") {
    throw new Error("Sessão expirada. Entre novamente.");
  }
}

function detailsByProtocol_(ss, protocols, collections) {
  const sh = ss.getSheetByName("Detalhes");
  const map = new Map();
  if (!sh || sh.getLastRow() <= 1) return map;
  const values = new Map();
  readStockRows_(ss).forEach(r => { if (r[0]) values.set(String(r[0]), cardValue_(r)); });
  sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues().forEach(d => {
    const protocol = String(d[0]);
    if (protocols && !protocols.has(protocol)) return;
    if (!map.has(protocol)) map.set(protocol, []);
    map.get(protocol).push({
      operation: d[1], id: d[2], name: d[3], setName: d[4], localId: String(d[5]), quantity: d[6],
      sigla: cardSigla_(d[2], collections), image: cardImage_(d[2], collections), value: values.has(String(d[2])) ? values.get(String(d[2])) : null
    });
  });
  return map;
}

function movementJson_(row, details) {
  return {
    protocol: row[0],
    date: row[1] instanceof Date ? row[1].toISOString() : String(row[1]),
    name: row[2], phone: String(row[3]),
    withdrawals: row[4], deposits: row[5], status: row[6],
    note: row[8],
    separatedAt: row[9] instanceof Date ? row[9].toISOString() : "",
    cards: details.get(String(row[0])) || []
  };
}

function adminList_(p) {
  requireAdmin_(p.token);
  const ss = getSpreadsheet_();
  const movementsSheet = ss.getSheetByName("Movimentações");
  if (!movementsSheet) throw new Error("A aba Movimentações não foi encontrada.");
  const collections = collectionsById_(ss);
  const rows = movementsSheet.getLastRow() > 1 ? movementsSheet.getRange(2, 1, movementsSheet.getLastRow() - 1, 10).getValues() : [];
  const details = detailsByProtocol_(ss, null, collections);
  const stockRows = readStockRows_(ss);

  let bulkValue = 0, bulkUnits = 0, pricedUnits = 0;
  const stock = stockRows.filter(r => r[0]).map(r => {
    const qty = Number(r[4]) || 0, value = cardValue_(r);
    bulkUnits += qty;
    if (value !== null) { bulkValue += value * qty; pricedUnits += qty; }
    return {
      id: r[0], name: r[1], setName: r[2], localId: String(r[3]), quantity: qty, value: value,
      sigla: cardSigla_(r[0], collections), image: cardImage_(r[0], collections), type: r[ST.TYPE - 1],
      release: (collections.get(splitCardId_(r[0]).setId) || {}).release || ""
    };
  });
  const clients = ss.getSheetByName("Clientes");
  return {
    ok: true,
    movements: rows.map(r => movementJson_(r, details)).reverse(),
    stock: stock,
    totals: {
      bulkValue: Math.round(bulkValue * 100) / 100, bulkUnits: bulkUnits, pricedUnits: pricedUnits,
      clients: clients ? Math.max(0, clients.getLastRow() - 1) : 0
    }
  };
}

/**
 * Aprova a troca. Conferência no balcão (opcional, enviada pelo painel):
 *  p.adjust        = [{ operation, id, quantity }] quantidade que realmente saiu/entrou (0 a pedida)
 *  p.extraDeposits = [{ sigla, number, quantity }] carta diferente que o cliente deixou
 */
function adminApprove_(p) {
  requireAdmin_(p.token);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = getSpreadsheet_();
    const movements = ss.getSheetByName("Movimentações");
    const details = ss.getSheetByName("Detalhes");
    const stock = ss.getSheetByName("Estoque");
    if (!movements || !details || !stock) throw new Error("Uma ou mais abas necessárias não foram encontradas.");
    const last = movements.getLastRow();
    if (last <= 1) throw new Error("Protocolo não encontrado.");
    const values = movements.getRange(2, 1, last - 1, 9).getValues();
    const index = values.findIndex(row => row[0] === p.protocol);
    if (index < 0) throw new Error("Protocolo não encontrado.");
    const rowNumber = index + 2;
    if (values[index][6] !== "Pendente") throw new Error("Esta solicitação já foi processada.");

    const detailRows = [];
    if (details.getLastRow() > 1) {
      details.getRange(2, 1, details.getLastRow() - 1, 7).getValues().forEach((row, i) => {
        if (row[0] === p.protocol) detailRows.push({ row: i + 2, op: String(row[1]), id: String(row[2]), name: row[3], setName: row[4], localId: String(row[5]), quantity: Number(row[6]) || 0, original: Number(row[6]) || 0 });
      });
    }

    const collections = collectionsById_(ss);
    const changes = [];
    if (Array.isArray(p.adjust)) {
      p.adjust.forEach(a => {
        const d = detailRows.find(x => x.op === String(a.operation) && x.id === String(a.id) && x.quantity === x.original);
        if (!d) return;
        const q = Math.floor(Number(a.quantity));
        if (!Number.isFinite(q) || q < 0 || q > d.original) throw new Error("Quantidade conferida inválida em " + d.name + ".");
        if (q !== d.original) {
          d.quantity = q;
          changes.push((d.op === "Retirada" ? "saiu " : "entrou ") + (cardSigla_(d.id, collections) + " " + d.localId).trim() + " " + d.original + "→" + q);
        }
      });
    }
    const physicalForExtras = getPhysicalStockMap_(ss);
    const extras = normalizeDeposits_(p.extraDeposits || [], collectionsBySigla_(ss), physicalForExtras);
    extras.forEach(c => changes.push("entrou a mais " + (cardSigla_(c.id, collections) + " " + c.localId).trim() + " ×" + c.quantity));

    const stockRows = stock.getLastRow() > 1 ? stock.getRange(2, 1, stock.getLastRow() - 1, 6).getValues() : [];
    const stockMap = new Map();
    stockRows.forEach((row, i) => {
      const id = String(row[0] || "");
      if (id && !stockMap.has(id)) stockMap.set(id, { row: i + 2, quantity: Number(row[4]) || 0 });
    });

    const withdrawals = detailRows.filter(d => d.op === "Retirada" && d.quantity > 0);
    const deposits = detailRows.filter(d => d.op === "Entrada" && d.quantity > 0)
      .concat(extras.map(c => ({ op: "Entrada", id: c.id, name: c.name, setName: c.setName, localId: c.localId, quantity: c.quantity })));
    withdrawals.forEach(d => {
      const item = stockMap.get(d.id);
      if (!item || item.quantity < d.quantity) {
        throw new Error("Estoque insuficiente para " + d.name + " (" + d.setName + " · " + d.localId + "). Disponível: " + (item ? item.quantity : 0) + ".");
      }
    });

    const now = new Date();
    withdrawals.forEach(d => {
      const item = stockMap.get(d.id);
      stock.getRange(item.row, ST.QTY, 1, 2).setValues([[item.quantity - d.quantity, now]]);
      item.quantity -= d.quantity;
    });
    deposits.forEach(d => {
      const item = stockMap.get(d.id);
      if (item) {
        stock.getRange(item.row, ST.QTY, 1, 2).setValues([[item.quantity + d.quantity, now]]);
        item.quantity += d.quantity;
      } else {
        stock.appendRow([d.id, d.name, d.setName, "'" + d.localId, d.quantity, now, cardSigla_(d.id, collections)]);
        stockMap.set(d.id, { row: stock.getLastRow(), quantity: d.quantity });
      }
    });

    // Detalhes e totais passam a mostrar o que realmente aconteceu no balcão.
    detailRows.forEach(d => { if (d.quantity !== d.original) details.getRange(d.row, 7).setValue(d.quantity); });
    if (extras.length) {
      const rows = extras.map(c => [p.protocol, "Entrada", c.id, c.name, c.setName, "'" + c.localId, c.quantity]);
      details.getRange(details.getLastRow() + 1, 1, rows.length, 7).setValues(rows);
    }
    const out = withdrawals.reduce((s, d) => s + d.quantity, 0);
    const inn = deposits.reduce((s, d) => s + d.quantity, 0);
    const checked = p.checked === true;
    const note = (checked ? "Conferida no balcão" : "Troca realizada e conferida") + (changes.length ? " · ajustes: " + changes.join("; ") : "");
    if (changes.length) movements.getRange(rowNumber, 5, 1, 2).setValues([[out, inn]]);
    movements.getRange(rowNumber, 7, 1, 3).setValues([["Aprovada", now, note.slice(0, 480)]]);
    return { ok: true, protocol: p.protocol, status: "Aprovada", changes: changes };
  } finally {
    lock.releaseLock();
  }
}

function adminReject_(p) {
  requireAdmin_(p.token);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getSpreadsheet_().getSheetByName("Movimentações");
    if (!sheet) throw new Error("A aba Movimentações não foi encontrada.");
    const last = sheet.getLastRow();
    const values = last > 1 ? sheet.getRange(2, 1, last - 1, 9).getValues() : [];
    const index = values.findIndex(row => row[0] === p.protocol);
    if (index < 0) throw new Error("Protocolo não encontrado.");
    if (values[index][6] !== "Pendente") throw new Error("Esta solicitação já foi processada.");
    sheet.getRange(index + 2, 7, 1, 3).setValues([["Recusada", new Date(), String(p.note || "Recusada pelo administrador").slice(0, 250)]]);
    return { ok: true, protocol: p.protocol, status: "Recusada" };
  } finally {
    lock.releaseLock();
  }
}

/** Marca (ou desmarca) que as cartas de uma solicitação pendente já foram separadas. */
function adminSeparate_(p) {
  requireAdmin_(p.token);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getSpreadsheet_().getSheetByName("Movimentações");
    if (!sheet) throw new Error("A aba Movimentações não foi encontrada.");
    if (!sheet.getRange(1, 10).getValue()) sheet.getRange(1, 10).setValue("Separada em");
    const last = sheet.getLastRow();
    const values = last > 1 ? sheet.getRange(2, 1, last - 1, 7).getValues() : [];
    const index = values.findIndex(row => row[0] === p.protocol);
    if (index < 0) throw new Error("Protocolo não encontrado.");
    if (values[index][6] !== "Pendente") throw new Error("Só é possível marcar separação em solicitações pendentes.");
    const cell = sheet.getRange(index + 2, 10);
    if (p.separated === false) cell.clearContent(); else cell.setValue(new Date());
    return { ok: true, protocol: p.protocol, separated: p.separated !== false };
  } finally {
    lock.releaseLock();
  }
}

/* =========================================================
   CLIENTES NO PAINEL (editar nome, telefone e PIN)
   ========================================================= */

function adminClients_(p) {
  requireAdmin_(p.token);
  const ss = getSpreadsheet_();
  const sh = clientsSheet_(ss);
  const rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues() : [];
  const mv = ss.getSheetByName("Movimentações");
  const counts = new Map();
  if (mv && mv.getLastRow() > 1) {
    mv.getRange(2, 4, mv.getLastRow() - 1, 1).getValues().forEach(r => {
      const d = phoneDigits_(r[0]);
      if (d) counts.set(d, (counts.get(d) || 0) + 1);
    });
  }
  const iso = v => v instanceof Date ? v.toISOString() : "";
  const clients = rows.filter(r => String(r[0] || "").trim() || String(r[1] || "").trim()).map(r => {
    const phone = phoneDigits_(r[0]);
    let valid = true;
    try { normalizePhone_(phone); } catch (e) { valid = false; }
    return { phone: phone, name: String(r[1] || ""), hasPin: !!String(r[2] || ""), created: iso(r[3]), lastAccess: iso(r[4]), trades: counts.get(phone) || 0, valid: valid };
  });
  return { ok: true, clients: clients };
}

/**
 * p.phone = telefone atual (como está na planilha)
 * p.name, p.newPhone, p.pin (4 números, opcional), p.clearPin, p.updateHistory
 */
function adminUpdateClient_(p) {
  requireAdmin_(p.token);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = getSpreadsheet_();
    const sh = clientsSheet_(ss);
    const oldPhone = phoneDigits_(p.phone);
    const client = oldPhone ? findClient_(sh, oldPhone) : null;
    if (!client) throw new Error("Cliente não encontrado. Atualize a lista.");

    const name = String(p.name || "").trim().replace(/\s+/g, " ").slice(0, 80);
    if (name.length < 3) throw new Error("Informe o nome completo.");
    const newPhone = normalizePhone_(p.newPhone || oldPhone);
    const phoneChanged = newPhone !== oldPhone;
    if (phoneChanged && findClient_(sh, newPhone)) throw new Error("Já existe outro cadastro com o telefone " + newPhone + ".");

    let hash = client.hash, pinStatus = "mantido";
    if (p.pin) { checkPin_(p.pin); hash = pinHash_(newPhone, p.pin); pinStatus = "novo"; }
    else if (p.clearPin) { hash = ""; pinStatus = "liberado"; }
    else if (phoneChanged) { hash = ""; pinStatus = "liberado"; } // o PIN protegido depende do telefone

    sh.getRange(client.row, 1, 1, 3).setValues([["'" + newPhone, name, hash]]);

    let history = 0;
    if (phoneChanged && p.updateHistory !== false) {
      const mv = ss.getSheetByName("Movimentações");
      if (mv && mv.getLastRow() > 1) {
        const col = mv.getRange(2, 4, mv.getLastRow() - 1, 1);
        const vals = col.getValues();
        vals.forEach(r => { if (samePhone_(r[0], oldPhone)) { r[0] = "'" + newPhone; history++; } });
        if (history) col.setValues(vals);
      }
    }
    const cache = CacheService.getScriptCache();
    cache.remove("pinfail_" + oldPhone);
    cache.remove("pinfail_" + newPhone);
    return { ok: true, phone: newPhone, pin: pinStatus, history: history };
  } finally {
    lock.releaseLock();
  }
}

/* =========================================================
   INVENTÁRIO (contagem física por divisória)
   ========================================================= */

const INVENTORY_HEADERS = ["Data", "Divisória", "Carta ID", "Nome", "Coleção", "Número", "No sistema", "Contado", "Diferença", "Observação"];

/**
 * p.scope  = nome da divisória conferida (texto livre)
 * p.items  = [{ id, expected, counted }]  expected = quantidade que o painel mostrava
 * p.extras = [{ sigla, number, quantity }] cartas achadas que não estavam na lista
 * p.note   = observação
 * Só grava o que mudou. Se a quantidade no sistema mudou depois que a lista foi aberta
 * (troca aprovada no meio da contagem), a carta é devolvida como conflito e não é alterada.
 */
function adminInventory_(p) {
  requireAdmin_(p.token);
  const items = Array.isArray(p.items) ? p.items : [];
  const extrasIn = Array.isArray(p.extras) ? p.extras : [];
  if (items.length > 3000) throw new Error("Itens demais.");
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const ss = getSpreadsheet_();
    const stock = ss.getSheetByName("Estoque");
    if (!stock) throw new Error("A aba Estoque não foi encontrada.");
    const log = ensureSheet_(ss, "Inventário", INVENTORY_HEADERS);
    const collections = collectionsById_(ss);
    const scope = String(p.scope || "Inventário").slice(0, 120);
    const note = String(p.note || "").slice(0, 250);
    const now = new Date();

    const rows = stock.getLastRow() > 1 ? stock.getRange(2, 1, stock.getLastRow() - 1, 6).getValues() : [];
    const map = new Map();
    rows.forEach((r, i) => { const id = String(r[0] || "").trim(); if (id && !map.has(id)) map.set(id, { row: i + 2, qty: Number(r[4]) || 0, name: r[1], setName: r[2], localId: String(r[3]) }); });

    // Valida as cartas extras antes de gravar qualquer coisa.
    const extras = normalizeDeposits_(extrasIn, collectionsBySigla_(ss), getPhysicalStockMap_(ss));
    const logRows = [], conflicts = [];
    let adjusted = 0, checked = 0;
    items.forEach(it => {
      const id = String(it.id || "").trim();
      const counted = Math.floor(Number(it.counted));
      const expected = Math.floor(Number(it.expected));
      const s = map.get(id);
      if (!s || !Number.isFinite(counted) || counted < 0 || counted > 999) return;
      checked++;
      if (s.qty !== expected) { conflicts.push({ id: id, name: s.name, now: s.qty, expected: expected }); return; }
      if (counted === s.qty) return;
      stock.getRange(s.row, ST.QTY, 1, 2).setValues([[counted, now]]);
      logRows.push([now, scope, id, s.name, s.setName, "'" + s.localId, s.qty, counted, counted - s.qty, note]);
      s.qty = counted;
      adjusted++;
    });

    extras.forEach(c => {
      const s = map.get(c.id);
      if (s) {
        stock.getRange(s.row, ST.QTY, 1, 2).setValues([[s.qty + c.quantity, now]]);
        logRows.push([now, scope, c.id, s.name, s.setName, "'" + s.localId, s.qty, s.qty + c.quantity, c.quantity, ("Achada fora da lista. " + note).trim()]);
        s.qty += c.quantity;
      } else {
        const name = c.name === (cardSigla_(c.id, collections) + " " + c.localId) ? "" : c.name; // vazio: a rotina diária preenche
        stock.appendRow([c.id, name, c.setName, "'" + c.localId, c.quantity, now, cardSigla_(c.id, collections)]);
        map.set(c.id, { row: stock.getLastRow(), qty: c.quantity, name: name, setName: c.setName, localId: c.localId });
        logRows.push([now, scope, c.id, name || c.name, c.setName, "'" + c.localId, 0, c.quantity, c.quantity, ("Achada fora da lista. " + note).trim()]);
      }
      adjusted++;
    });

    logRows.unshift([now, scope, "", "Conferência: " + checked + " carta(s) contadas, " + adjusted + " ajuste(s)" + (conflicts.length ? ", " + conflicts.length + " conflito(s)" : ""), "", "", "", "", "", note]);
    log.getRange(log.getLastRow() + 1, 1, logRows.length, INVENTORY_HEADERS.length).setValues(logRows);
    return { ok: true, checked: checked, adjusted: adjusted, conflicts: conflicts };
  } finally {
    lock.releaseLock();
  }
}

/* =========================================================
   LIMITE SEMANAL E UTILITÁRIOS
   ========================================================= */

/** Cartas retiradas na semana: conta solicitações Pendentes e Aprovadas. */
function getWithdrawalsThisWeek_(sheet, phone, now) {
  const last = sheet.getLastRow();
  if (last <= 1) return 0;
  const rows = sheet.getRange(2, 1, last - 1, 9).getValues();
  const currentWeek = weekKey_(now);
  return rows.reduce((sum, row) => {
    const date = row[1] instanceof Date ? row[1] : null;
    const same = samePhone_(row[3], phone);
    const counts = row[6] === "Aprovada" || row[6] === "Pendente";
    return same && counts && date && weekKey_(date) === currentWeek ? sum + (Number(row[4]) || 0) : sum;
  }, 0);
}

function weekKey_(date) {
  const parts = Utilities.formatDate(date, CONFIG.TIMEZONE, "yyyy-MM-dd").split("-").map(Number);
  const utcDate = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const day = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() - day + 1);
  return Utilities.formatDate(utcDate, "UTC", "yyyy-MM-dd");
}

function getSpreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty(CONFIG.SPREADSHEET_PROPERTY);
  if (!id) throw new Error("Planilha não configurada. O identificador salvo não foi encontrado.");
  return SpreadsheetApp.openById(id);
}

function fetchJson_(url) {
  const resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) return null;
  return JSON.parse(resp.getContentText());
}

function sha256_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    .map(byte => (byte < 0 ? byte + 256 : byte).toString(16).padStart(2, "0")).join("");
}

function responseHtml_(data) {
  const json = JSON.stringify(Object.assign({ type: "BULK_MOVEMENT_RESPONSE" }, data || {})).replace(/</g, "\\u003c");
  const html = '<!doctype html><html><body><script>window.top.postMessage(' + json + ', "*");</script>Processado.</body></html>';
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* =========================================================
   PREENCHER NOMES DO ESTOQUE (mantida da versão anterior)
   Lê o Carta ID (coluna A) e preenche Nome, Coleção e Número vazios.
   ========================================================= */

const PREENCHER_CONFIG = {
  SHEET: "Estoque",
  API: "https://api.tcgdex.net/v2/",
  LANGS: ["pt", "en"],
  BATCH: 40,
  MAX_MS: 5 * 60 * 1000,
  NOT_FOUND_COLOR: "#fde2e2"
};

function preencherNomesEstoque() {
  const started = Date.now();
  const id = PropertiesService.getScriptProperties().getProperty("BULK_SPREADSHEET_ID");
  if (!id) throw new Error("Planilha não configurada (BULK_SPREADSHEET_ID ausente).");
  const sheet = SpreadsheetApp.openById(id).getSheetByName(PREENCHER_CONFIG.SHEET);
  if (!sheet) throw new Error('A aba "' + PREENCHER_CONFIG.SHEET + '" não foi encontrada.');

  const last = sheet.getLastRow();
  if (last <= 1) { Logger.log("A aba Estoque está vazia."); return; }

  const range = sheet.getRange(2, 1, last - 1, 4);           // colunas A:D
  const values = range.getValues();

  // Linhas que precisam de dados: tem ID e falta nome (ou coleção/número).
  const pending = [];
  values.forEach((row, i) => {
    const cardId = String(row[0] || "").trim();
    if (!cardId) return;
    if (!row[1] || !row[2] || !row[3]) pending.push({ index: i, cardId: cardId });
  });
  if (!pending.length) { Logger.log("Nada a preencher: todas as linhas já têm nome, coleção e número."); return; }

  const cache = {};               // evita consultar o mesmo ID duas vezes
  let filled = 0, notFound = [], stoppedEarly = false;

  for (let start = 0; start < pending.length; start += PREENCHER_CONFIG.BATCH) {
    if (Date.now() - started > PREENCHER_CONFIG.MAX_MS) { stoppedEarly = true; break; }
    const batch = pending.slice(start, start + PREENCHER_CONFIG.BATCH);
    const ids = [...new Set(batch.map(item => item.cardId).filter(cardId => !(cardId in cache)))];
    fetchCards_(ids, cache);

    batch.forEach(item => {
      const card = cache[item.cardId];
      const row = values[item.index];
      const cellA = sheet.getRange(item.index + 2, 1);
      if (!card) { notFound.push(item.index + 2); cellA.setBackground(PREENCHER_CONFIG.NOT_FOUND_COLOR); return; }
      if (!row[1]) row[1] = card.name || "";
      if (!row[2]) row[2] = (card.set && card.set.name) || "";
      if (!row[3]) row[3] = formatNumber_(card);
      cellA.setBackground(null);
      filled++;
    });

    // Grava o progresso a cada lote: se parar no meio, nada se perde.
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      // Relê a coluna A para não sobrescrever linhas movidas durante a execução.
      const currentIds = sheet.getRange(2, 1, last - 1, 1).getValues();
      batch.forEach(item => {
        if (String(currentIds[item.index][0] || "").trim() !== item.cardId) return;
        sheet.getRange(item.index + 2, 4).setNumberFormat("@"); // mantém "010/132" como texto
        sheet.getRange(item.index + 2, 2, 1, 3).setValues([[values[item.index][1], values[item.index][2], values[item.index][3]]]);
      });
    } finally {
      lock.releaseLock();
    }
  }

  const summary = "Linhas preenchidas: " + filled +
    (notFound.length ? " | IDs não encontrados nas linhas: " + notFound.join(", ") : "") +
    (stoppedEarly ? " | Tempo esgotado: execute novamente para continuar de onde parou." : "");
  Logger.log(summary);
  return summary;
}

/** Consulta vários IDs de uma vez, tentando cada idioma configurado. */
function fetchCards_(ids, cache) {
  let missing = ids.slice();
  PREENCHER_CONFIG.LANGS.forEach(lang => {
    if (!missing.length) return;
    const requests = missing.map(cardId => ({
      url: PREENCHER_CONFIG.API + lang + "/cards/" + encodeURIComponent(cardId),
      muteHttpExceptions: true
    }));
    const responses = UrlFetchApp.fetchAll(requests);
    const stillMissing = [];
    responses.forEach((response, i) => {
      const cardId = missing[i];
      if (response.getResponseCode() === 200) {
        try { cache[cardId] = JSON.parse(response.getContentText()); return; } catch (e) {}
      }
      stillMissing.push(cardId);
    });
    missing = stillMissing;
  });
  missing.forEach(cardId => { cache[cardId] = null; });
}

/** Monta o número no formato 010/132; cartas promocionais ficam só com o código. */
function formatNumber_(card) {
  const local = String(card.localId || "");
  const official = card.set && card.set.cardCount && card.set.cardCount.official;
  return /^\d+$/.test(local) && official ? local + "/" + String(official).padStart(local.length, "0") : local;
}
