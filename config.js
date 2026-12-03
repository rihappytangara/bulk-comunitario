/*
  CONFIGURAÇÃO DO SITE
  Depois de publicar o Google Apps Script como Aplicativo da Web,
  cole aqui a URL terminada em /exec.
*/
window.BULK_CONFIG = {
  APPS_SCRIPT_URL: "https://script.google.com/macros/s/AKfycbyD7JJt_uxTMmE7oo3tBwCEewME1ZXZHOSz_9bFiiuZrigdAThb3jF4w4FQC6Luyc2mFQ/exec",
  // pt contém o catálogo tradicional em português quando disponível.
  // O app usa inglês como alternativa caso não encontre resultados.
  TCGDEX_LANGUAGES: ["pt", "en"],
  WEEKLY_LIMIT: 7,
  // WhatsApp da loja (DDI + DDD + número, só dígitos). Ex.: "5565999999999".
  // Enquanto estiver vazio, o botão "Avisar a loja pelo WhatsApp" não aparece.
  STORE_WHATSAPP: "5565999555400",
  STORE_NAME: "Ri Happy Tangará"
};
