// GreenChama MVP - one Express server for the web app, REST API, M-Pesa STK push, Gemini AI/voice and USSD.
// Data is in memory on purpose (demo). Swap the `db` / `ledger` arrays for a real database later.
//
// Optional environment variables:
//   GEMINI_API_KEY        enables the AI assistant, voice transcription and Gemini voice replies
//   GEMINI_MODEL          text/audio model (default gemini-3.5-flash-lite)
//   GEMINI_TTS_MODEL      speech model (default gemini-3.8-flash-tts), GEMINI_VOICE (default Kore)
//   MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, MPESA_PASSKEY, MPESA_CALLBACK_URL
//                         enable the real Daraja STK push (MPESA_ENV=production for live, default sandbox).
//                         Without them the STK push is simulated so the demo always works.
require("dotenv").config();

const express = require("express");
const path = require("path");
const crypto = require("crypto");

const app = express();
app.use(express.json({ limit: "12mb" })); // voice recordings arrive as base64
app.use(express.urlencoded({ extended: false })); // Africa's Talking sends form data
app.use(express.static(path.join(__dirname, "public")));
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));

/* ---------- Helpers ---------- */

const n = (x) => Number(x).toLocaleString("en-US");
const pad = (x) => String(x).padStart(2, "0");
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const initials = (name) => name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase();
const has = (s, words) => words.some((w) => s.includes(w));
const randRef = () => {
  const c = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
  let s = "S";
  for (const b of crypto.randomBytes(9)) s += c[b % c.length];
  return s;
};

// Kenyan mobile numbers -> 2547XXXXXXXX / 2541XXXXXXXX, or null when invalid.
function normalizePhone(raw) {
  let d = String(raw || "").replace(/\D/g, "");
  if (d.startsWith("254")) d = d.slice(3);
  else if (d.startsWith("0")) d = d.slice(1);
  return /^[17]\d{8}$/.test(d) ? "254" + d : null;
}
const showPhone = (p) => "0" + p.slice(3);

/* ---------- Data ---------- */

const CHAMA = {
  name: "Umoja Green Chama",
  project: "Solar Mini-Grid & Jiko Rollout",
  goal: 1000000,
  monthlyTarget: 5000,
  annualTarget: 60000,
};

const CATEGORIES = {
  jiko: { en: "Energy-Saving Jikos (Improved Cookstoves)", sw: "Majiko Yanayookoa Nishati (Majiko Bora)" },
  solar: { en: "Solar Home Systems & Panels", sw: "Mifumo ya Sola ya Nyumbani na Paneli" },
  biogas: { en: "Biogas Digesters & Clean Water", sw: "Mitambo ya Biogesi na Maji Safi" },
};

// Sample catalogue taken from the screen designs. Prices and CO2 figures are demo values:
// co2 = illustrative tonnes of CO2 avoided per year (not audited).
const PRODUCTS = [
  { id: "jikokoa", cat: "jiko", maker: "BURN Manufacturing", name: "Jikokoa Classic", price: 4500, city: "Ruiru", co2: 1.5 },
  { id: "smartsaver", cat: "jiko", maker: "Envirofit Kenya", name: "SmartSaver Wood/Charcoal", price: 3800, city: "Nairobi", co2: 1.4 },
  { id: "homeplus", cat: "solar", maker: "Sun King Kenya", name: "HomePlus Pro 200W Solar Kit", price: 28000, city: "Nakuru & Nairobi", co2: 0.6 },
  { id: "x1000", cat: "solar", maker: "d.light Kenya", name: "X1000 Solar Inverter System", price: 42000, city: "Nairobi", co2: 0.9 },
  { id: "digester", cat: "biogas", maker: "Sistema.bio Kenya", name: "6m³ Prefab Biodigester", price: 65000, city: "Nakuru", co2: 2.5 },
];

// [name, total contributed so far]. The totals add up to the KES 685,000 pool shown in the designs.
const ROSTER = [
  ["Wanjiku Kamau", 45000], ["Otieno Odhiambo", 52000], ["Amina Hassan", 48000], ["Njeri Mwangi", 41000],
  ["Kiprono Koech", 50000], ["Achieng Otieno", 46000], ["Mutiso Mwende", 44000], ["Chebet Rotich", 47000],
  ["Wafula Simiyu", 43000], ["Atieno Owino", 45000], ["Mugo Githinji", 48000], ["Naliaka Barasa", 42000],
  ["Kariuki Ndung'u", 46000], ["Halima Abdi", 44000], ["Cheruiyot Sang", 44000],
];

const db = {
  members: ROSTER.map(([name], i) => ({
    id: i + 1,
    name,
    code: "UGC-" + pad(i === 0 ? 14 : i < 14 ? i : i + 1),
    phone: "+254700000" + String(i + 1).padStart(3, "0"),
    email: name.split(" ")[0].toLowerCase().replace(/[^a-z]/g, "") + "@example.com",
  })),
  loans: [
    { id: 1, memberId: 3, productId: "jikokoa", status: "repaid" },
    { id: 2, memberId: 2, productId: "homeplus", status: "approved" },
  ],
  nextLoanId: 3,
  quotes: [],
};

// Every confirmed contribution is a ledger row. Balances are always computed from it.
const ledger = [];
let ledgerId = 1;
const addLedger = (memberId, amount, date, ref) => ledger.push({ id: ledgerId++, memberId, amount, date, ref });

const RECENT = [
  [1, 3000, "2026-12-01", "SLK4F2P9X1"], [2, 5000, "2026-11-30", "SKU8M3Q2A7"], [3, 5000, "2026-11-29", "SKT1N6B4Z9"],
  [4, 3000, "2026-11-28", "SKS7D2C5H4"], [5, 5000, "2026-11-27", "SKR9V8L3E2"],
];
const WANJIKU_HISTORY = [
  ["2026-03-03", 5000, "SC3K1A7M2P"], ["2026-04-02", 5000, "SD4J8B2N5Q"], ["2026-05-04", 5000, "SE5L2C9R6T"],
  ["2026-06-03", 5000, "SF6M3D1S7U"], ["2026-07-02", 5000, "SG7N4E2T8V"], ["2026-08-03", 5000, "SH8P5F3U9W"],
  ["2026-09-02", 2000, "SI9Q6G4V1X"], ["2026-10-03", 5000, "SJH2P7Y1R8"], ["2026-11-02", 5000, "SKJ3K8T6W5"],
];
WANJIKU_HISTORY.forEach(([d, a, r]) => addLedger(1, a, d, r));
ROSTER.forEach(([, total], i) => {
  const id = i + 1;
  if (id === 1) return;
  const recentSum = RECENT.filter((r) => r[0] === id).reduce((s, r) => s + r[1], 0);
  addLedger(id, total - recentSum, "2026-01-31", "B/F"); // balance brought forward
});
RECENT.forEach(([id, a, d, r]) => addLedger(id, a, d, r));

const product = (id) => PRODUCTS.find((p) => p.id === id);
const member = (id) => db.members.find((m) => m.id === Number(id));
const contributed = (memberId) => ledger.filter((l) => l.memberId === memberId).reduce((s, l) => s + l.amount, 0);
const poolTotal = () => ledger.reduce((s, l) => s + l.amount, 0);

// Match a phone number to a member (last 9 digits). Falls back to the first member for the demo.
function memberByPhone(phone) {
  const tail = String(phone || "").replace(/\D/g, "").slice(-9);
  return db.members.find((m) => m.phone.replace(/\D/g, "").slice(-9) === tail) || db.members[0];
}

// A member's contributions grouped by month, newest first, against the monthly target.
function monthLedger(memberId) {
  const byMonth = {};
  ledger.filter((l) => l.memberId === memberId).forEach((l) => {
    const key = l.date.slice(0, 7);
    (byMonth[key] = byMonth[key] || []).push(l);
  });
  return Object.keys(byMonth).sort().reverse().map((key) => {
    const items = byMonth[key].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
    const paid = items.reduce((s, l) => s + l.amount, 0);
    return {
      key,
      target: CHAMA.monthlyTarget,
      paid,
      status: paid >= CHAMA.monthlyTarget ? "paid" : "pending",
      items: items.map((l) => ({ date: l.date, ref: l.ref, amount: l.amount })),
    };
  });
}

function recentContributions(limit) {
  return ledger
    .filter((l) => l.ref !== "B/F")
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
    .slice(0, limit)
    .map((l) => ({ name: member(l.memberId).name, date: l.date, amount: l.amount, ref: l.ref }));
}

/* ---------- Business logic ---------- */

// Green score (0-100): rewards a growing pool, funded green projects and repaid loans.
function greenScore() {
  const funded = db.loans.filter((l) => l.status !== "pending").length;
  const repaid = db.loans.filter((l) => l.status === "repaid").length;
  const progress = Math.min(1, poolTotal() / CHAMA.goal);
  return Math.min(100, 40 + Math.round(progress * 30) + Math.min(15, funded * 5) + Math.min(15, repaid * 8));
}

// Better score unlocks a lower interest rate.
function loanRate() {
  const s = greenScore();
  return s >= 80 ? 8 : s >= 65 ? 10 : 12;
}

function impact() {
  const done = db.loans.filter((l) => l.status !== "pending");
  const byCat = { jiko: 0, solar: 0, biogas: 0 };
  done.forEach((l) => { byCat[product(l.productId).cat]++; });
  const co2 = done.reduce((sum, l) => sum + product(l.productId).co2, 0);
  return {
    projects: done.length,
    co2: Math.round(co2 * 10) / 10,
    households: done.length, // demo assumption: one household per product
    fundsDeployed: done.reduce((sum, l) => sum + product(l.productId).price, 0),
    byCat,
  };
}

function applyLoan(memberId, productId) {
  const m = member(memberId);
  const p = product(productId);
  if (!m || !p) return { error: "Invalid member or product" };
  if (p.price > contributed(m.id) * 3) return { error: "Amount is above 3x your contributions" };
  const loan = { id: db.nextLoanId++, memberId: m.id, productId: p.id, status: "pending" };
  db.loans.push(loan);
  return { loan };
}

/* ---------- M-Pesa STK push (Daraja) ---------- */

const MPESA = {
  key: process.env.MPESA_CONSUMER_KEY,
  secret: process.env.MPESA_CONSUMER_SECRET,
  shortcode: process.env.MPESA_SHORTCODE,
  passkey: process.env.MPESA_PASSKEY,
  callback: process.env.MPESA_CALLBACK_URL, // public https URL ending in /api/mpesa/callback
  base: process.env.MPESA_ENV === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke",
};
const mpesaLive = () => !!(MPESA.key && MPESA.secret && MPESA.shortcode && MPESA.passkey && MPESA.callback);

const payments = {}; // checkoutRequestId -> { memberId, amount, phone, status, ref, mode }

function confirmPayment(id, ref) {
  const p = payments[id];
  if (!p || p.status !== "pending") return;
  p.status = "confirmed";
  p.ref = ref;
  addLedger(p.memberId, p.amount, today(), ref); // money is only recorded once M-Pesa confirms it
}

async function mpesaToken() {
  const auth = Buffer.from(`${MPESA.key}:${MPESA.secret}`).toString("base64");
  const r = await fetch(`${MPESA.base}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${auth}` } });
  if (!r.ok) throw new Error("Could not authenticate with M-Pesa");
  return (await r.json()).access_token;
}

const stamp = () => {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
};

// Sends the STK push (or simulates it). Throws an Error with a user-friendly message on bad input.
async function startStk(memberId, amount, phoneRaw) {
  const amt = Number(amount);
  if (!Number.isInteger(amt) || amt < 1 || amt > 150000) throw new Error("Enter a whole amount between KES 1 and KES 150,000");
  const phone = normalizePhone(phoneRaw);
  if (!phone) throw new Error("Enter a valid Safaricom number, for example 0712345678");
  if (!member(memberId)) throw new Error("Unknown member");

  if (!mpesaLive()) {
    const id = "SIM-" + crypto.randomBytes(4).toString("hex");
    payments[id] = { id, memberId: Number(memberId), amount: amt, phone, status: "pending", mode: "simulated" };
    setTimeout(() => confirmPayment(id, randRef()), 4000);
    return { id, mode: "simulated", phone };
  }

  const token = await mpesaToken();
  const ts = stamp();
  const password = Buffer.from(MPESA.shortcode + MPESA.passkey + ts).toString("base64");
  const r = await fetch(`${MPESA.base}/mpesa/stkpush/v1/processrequest`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      BusinessShortCode: MPESA.shortcode,
      Password: password,
      Timestamp: ts,
      TransactionType: "CustomerPayBillOnline",
      Amount: amt,
      PartyA: phone,
      PartyB: MPESA.shortcode,
      PhoneNumber: phone,
      CallBackURL: MPESA.callback,
      AccountReference: "GreenChama",
      TransactionDesc: "Chama contribution",
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ResponseCode !== "0") {
    console.error("STK push failed:", JSON.stringify(j));
    throw new Error(j.errorMessage || j.ResponseDescription || "M-Pesa could not send the prompt");
  }
  payments[j.CheckoutRequestID] = { id: j.CheckoutRequestID, memberId: Number(memberId), amount: amt, phone, status: "pending", mode: "live" };
  return { id: j.CheckoutRequestID, mode: "live", phone };
}

// Safaricom calls this when the customer approves or cancels. In production, restrict it to Safaricom's
// IP ranges or use an unguessable callback path, because anyone who can reach it could fake a payment.
app.post("/api/mpesa/callback", (req, res) => {
  const cb = req.body && req.body.Body && req.body.Body.stkCallback;
  const p = cb && payments[cb.CheckoutRequestID];
  if (p) {
    if (cb.ResultCode === 0) {
      const items = (cb.CallbackMetadata && cb.CallbackMetadata.Item) || [];
      const receipt = (items.find((i) => i.Name === "MpesaReceiptNumber") || {}).Value || randRef();
      confirmPayment(cb.CheckoutRequestID, receipt);
    } else if (p.status === "pending") {
      p.status = "failed";
      p.reason = cb.ResultDesc;
    }
  }
  res.json({ ResultCode: 0, ResultDesc: "Accepted" });
});

/* ---------- Gemini (assistant, transcription, voice) ---------- */

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const TEXT_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const TTS_MODEL = process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts";
const TTS_VOICE = process.env.GEMINI_VOICE || "Kore";
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";

async function gemini(parts, opts = {}) {
  const body = { contents: [{ role: "user", parts }], generationConfig: {} };
  if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };
  if (opts.json) body.generationConfig.responseMimeType = "application/json";
  let r;
  for (let attempt = 0; attempt < 3; attempt++) {
    r = await fetch(`${GEMINI_URL}/${TEXT_MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
      body: JSON.stringify(body),
    });
    if (r.ok || ![408, 429, 500, 502, 503, 504].includes(r.status) || attempt === 2) break;
    await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** attempt) + Math.random() * 250));
  }
  if (!r.ok) throw new Error(`Gemini returned ${r.status}`);
  const j = await r.json();
  const out = ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []);
  return out.map((p) => p.text || "").join("").trim();
}

// Gemini audio is 24 kHz 16-bit mono PCM. Some responses are raw PCM, others a full WAV, so handle both.
function toWav(buf) {
  if (buf.subarray(0, 4).toString() === "RIFF") return buf;
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + buf.length, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(buf.length, 40);
  return Buffer.concat([h, buf]);
}

// Text to speech. The API key stays on the server; without it the web app uses the browser's voice.
app.post("/api/speak", async (req, res) => {
  const text = String(req.body.text || "").replace(/\s*\n\s*/g, ". ").slice(0, 600);
  if (!GEMINI_KEY || !text) return res.status(503).json({ error: "Gemini voice not configured" });
  try {
    const r = await fetch(`${GEMINI_URL}/${TTS_MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: TTS_VOICE } } },
        },
      }),
    });
    if (!r.ok) throw new Error(`Gemini returned ${r.status}`);
    const j = await r.json();
    const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
    const audio = parts.find((p) => p.inlineData);
    if (!audio) throw new Error("No audio in response");
    res.set("Content-Type", "audio/wav");
    res.send(toWav(Buffer.from(audio.inlineData.data, "base64")));
  } catch (e) {
    console.error("TTS failed:", e.message);
    res.status(502).json({ error: "Voice failed" });
  }
});

// Speech to text: the browser records audio, Gemini transcribes it (English, Kiswahili or a mix).
app.post("/api/transcribe", async (req, res) => {
  if (!GEMINI_KEY) return res.status(503).json({ error: "Gemini key not configured" });
  const audio = String(req.body.audio || "");
  if (!audio) return res.status(400).json({ error: "No audio received" });
  let mime = String(req.body.mimeType || "audio/webm").split(";")[0];
  if (mime === "audio/mp4") mime = "audio/m4a";
  try {
    const text = await gemini(
      [
        { text: "Transcribe this audio exactly as spoken. The speaker may use English, Kiswahili or a mix. Return only the transcript text. If there is no speech, return an empty string." },
        { inlineData: { mimeType: mime, data: audio } },
      ]
    );
    res.json({ text: text.replace(/^["']|["']$/g, "").trim() });
  } catch (e) {
    console.error("Transcribe failed:", e.message);
    res.status(502).json({ error: "Could not transcribe the recording" });
  }
});

/* ---------- Assistant ---------- */

const PRODUCT_WORDS = {
  jikokoa: ["jikokoa", "burn"],
  smartsaver: ["smartsaver", "smart saver", "envirofit"],
  homeplus: ["homeplus", "home plus", "sun king", "sunking"],
  x1000: ["x1000", "d.light", "dlight", "inverter"],
  digester: ["digester", "biodigester", "sistema"],
};
const CAT_WORDS = {
  jiko: ["jiko", "cook", "stove", "smoke", "firewood", "charcoal", "kuni", "makaa", "moshi", "kupika"],
  solar: ["solar", "sola", "light", "electric", "power", "umeme", "taa", "jua", "charge", "inverter"],
  biogas: ["biogas", "biogesi", "gas", "manure", "dung", "cow", "waste", "mbolea", "samadi", "ng'ombe", "digester"],
};
const findProduct = (s) => PRODUCTS.find((p) => has(s, PRODUCT_WORDS[p.id]));

function assistantContext(m) {
  const c = contributed(m.id);
  return JSON.stringify({
    chama: CHAMA.name,
    project: CHAMA.project,
    projectGoalKES: CHAMA.goal,
    poolKES: poolTotal(),
    memberCount: db.members.length,
    member: {
      name: m.name,
      contributedKES: c,
      annualTargetKES: CHAMA.annualTarget,
      remainingTargetKES: Math.max(0, CHAMA.annualTarget - c),
      maxGreenLoanKES: c * 3,
    },
    greenScore: greenScore(),
    loanRatePercent: loanRate(),
    rateRule: "12% below score 65, 10% from 65, 8% from 80",
    impact: impact(),
    catalog: PRODUCTS.map((p) => ({ id: p.id, name: p.name, maker: p.maker, category: p.cat, priceKES: p.price })),
  });
}

const ASSISTANT_SYSTEM = `You are GreenChama's assistant for a Kenyan chama (savings group) that funds clean-energy products.
Use ONLY the JSON data you are given for facts about the chama, the member and the product catalog. Never invent products, prices, balances or rules.
If the catalog has nothing suitable (for example water tanks or tree seedlings), say so plainly and name the closest option or another action.
Answer exactly what was asked, directly, in at most 70 words, in the language requested (English or Kiswahili).
Return JSON only: {"answer": string, "products": string[]} where products lists the catalog ids you recommend (empty if none).`;

// Used when there is no Gemini key (or Gemini fails). It answers honestly instead of guessing.
function ruleAssistant(m, raw, lang) {
  const s = String(raw || "").toLowerCase();
  const sw = lang === "sw";
  const c = contributed(m.id);
  const list = (cat) => PRODUCTS.filter((p) => p.cat === cat);
  const names = (ps) => ps.map((p) => `${p.name} (KES ${n(p.price)})`).join(", ");

  const specific = findProduct(s);
  if (specific) return { answer: `${specific.name} by ${specific.maker}: KES ${n(specific.price)}.`, products: [specific.id] };

  const cat = Object.keys(CAT_WORDS).find((k) => has(s, CAT_WORDS[k]));
  if (cat) {
    const ps = list(cat);
    return {
      answer: sw
        ? `Chaguo zinazofaa: ${names(ps)}.`
        : `Good options: ${names(ps)}.`,
      products: ps.map((p) => p.id),
    };
  }
  if (has(s, ["saved", "saving", "contribut", "balance", "akiba", "salio", "nimechangia"])) {
    return {
      answer: sw
        ? `Umechangia KES ${n(c)}. Lengo lililobaki ni KES ${n(Math.max(0, CHAMA.annualTarget - c))}.`
        : `You have contributed KES ${n(c)}. Remaining target: KES ${n(Math.max(0, CHAMA.annualTarget - c))}.`,
      products: [],
    };
  }
  if (has(s, ["pool", "fund", "hazina"])) {
    return { answer: sw ? `Hazina ya chama ni KES ${n(poolTotal())}.` : `The chama pool is KES ${n(poolTotal())}.`, products: [] };
  }
  if (has(s, ["score", "alama", "rate", "riba", "interest"])) {
    return {
      answer: sw
        ? `Alama ya kijani ni ${greenScore()}/100, riba ni ${loanRate()}%. Inapanda hazina ikikua, miradi ikifadhiliwa na mikopo ikilipwa.`
        : `Green score is ${greenScore()}/100 and the loan rate is ${loanRate()}%. It rises as the pool grows, projects get funded and loans are repaid.`,
      products: [],
    };
  }
  if (has(s, ["loan", "mkopo"])) {
    return {
      answer: sw
        ? `Unaweza kukopa hadi KES ${n(c * 3)} kwa riba ya ${loanRate()}%.`
        : `You can borrow up to KES ${n(c * 3)} at ${loanRate()}% interest.`,
      products: [],
    };
  }
  if (has(s, ["impact", "athari", "co2", "climate", "tabianchi"])) {
    const i = impact();
    return {
      answer: sw
        ? `Miradi ${i.projects}, kaya ${i.households}, CO₂ iliyopunguzwa takriban tani ${i.co2}/mwaka.`
        : `${i.projects} projects, ${i.households} households, about ${i.co2} t CO₂ avoided per year.`,
      products: [],
    };
  }
  return {
    answer: sw
      ? "Sijaelewa swali. Jaribu: \"Tununue nini kwa kupikia?\", \"Nimechangia kiasi gani?\" au \"Alama ya kijani ni ngapi?\""
      : "I didn't catch that. Try: \"What should we buy for cooking?\", \"How much have I saved?\" or \"What is our green score?\"",
    products: [],
  };
}

async function askAssistant(m, message, lang) {
  if (GEMINI_KEY) {
    try {
      const prompt = `Language: ${lang === "sw" ? "Kiswahili" : "English"}\nData: ${assistantContext(m)}\nQuestion: ${message}`;
      const raw = await gemini([{ text: prompt }], { system: ASSISTANT_SYSTEM, json: true });
      const j = JSON.parse(raw.replace(/^```json|```$/g, "").trim());
      const ids = (Array.isArray(j.products) ? j.products : []).filter((id) => product(id));
      if (j.answer) return { answer: String(j.answer), products: ids, source: "gemini" };
    } catch (e) {
      console.error("Assistant fell back to rules:", e.message);
    }
  }
  return { ...ruleAssistant(m, message, lang), source: "basic" };
}

app.post("/api/assistant", async (req, res) => {
  const m = member(req.body.memberId) || db.members[0];
  const message = String(req.body.message || "").slice(0, 500);
  if (!message.trim()) return res.status(400).json({ error: "Empty question" });
  res.json(await askAssistant(m, message, req.body.lang === "sw" ? "sw" : "en"));
});

/* ---------- REST API (used by the web app) ---------- */

const DEMO_PASSWORD = "demo1234"; // demo only: there is no real authentication in this MVP

app.post("/api/login", (req, res) => {
  if (req.body.demo) return res.json({ memberId: 1 });
  const id = String(req.body.id || "").trim().toLowerCase();
  const phone = normalizePhone(id);
  const m = db.members.find((x) => x.email === id || (phone && normalizePhone(x.phone) === phone));
  if (!m || req.body.password !== DEMO_PASSWORD) return res.status(401).json({ error: "Wrong details" });
  res.json({ memberId: m.id });
});

app.get("/api/state", (req, res) => {
  const m = member(req.query.memberId) || db.members[0];
  const c = contributed(m.id);
  const score = greenScore();
  res.json({
    chama: CHAMA,
    me: {
      id: m.id, name: m.name, code: m.code, phone: m.phone, initials: initials(m.name),
      contributed: c, remaining: Math.max(0, CHAMA.annualTarget - c), available: c, maxLoan: c * 3,
      months: monthLedger(m.id),
    },
    pool: poolTotal(),
    memberCount: db.members.length,
    recent: recentContributions(5),
    products: PRODUCTS,
    categories: CATEGORIES,
    loans: db.loans.map((l) => ({ ...l, memberName: member(l.memberId).name, productName: product(l.productId).name, price: product(l.productId).price })),
    quotes: db.quotes.filter((q) => q.memberId === m.id).map((q) => q.productId),
    score,
    rate: loanRate(),
    nextRateAt: score < 65 ? 65 : score < 80 ? 80 : null,
    impact: impact(),
    mpesaMode: mpesaLive() ? "live" : "simulated",
    aiMode: GEMINI_KEY ? "gemini" : "basic",
  });
});

// Step 1 of a contribution: ask M-Pesa to send an STK prompt to the member's phone.
app.post("/api/contribute", async (req, res) => {
  try {
    res.json({ ok: true, ...(await startStk(req.body.memberId, req.body.amount, req.body.phone)) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Step 2: the web app polls this until the payment is confirmed or fails.
app.get("/api/payments/:id", (req, res) => {
  const p = payments[req.params.id];
  if (!p) return res.status(404).json({ error: "Not found" });
  res.json({ status: p.status, ref: p.ref, amount: p.amount, reason: p.reason, mode: p.mode });
});

app.post("/api/quotes", (req, res) => {
  const m = member(req.body.memberId);
  const p = product(req.body.productId);
  if (!m || !p) return res.status(400).json({ error: "Invalid member or product" });
  if (!db.quotes.some((q) => q.memberId === m.id && q.productId === p.id)) db.quotes.push({ memberId: m.id, productId: p.id });
  res.json({ ok: true });
});

app.post("/api/loans", (req, res) => {
  const r = applyLoan(req.body.memberId, req.body.productId);
  r.error ? res.status(400).json(r) : res.json(r);
});

// Group approval step: shows that loans are decided by the chama, not a distant bank.
app.post("/api/loans/:id/approve", (req, res) => {
  const loan = db.loans.find((l) => l.id === Number(req.params.id));
  if (!loan) return res.status(404).json({ error: "Not found" });
  loan.status = "approved";
  res.json({ ok: true, loan });
});

app.post("/api/loans/:id/repay", (req, res) => {
  const loan = db.loans.find((l) => l.id === Number(req.params.id));
  if (!loan) return res.status(404).json({ error: "Not found" });
  loan.status = "repaid";
  res.json({ ok: true, loan });
});

/* ---------- Voice commands ---------- */

const VOICE_HELP = {
  en: "You can say: how much have I saved, contribute 500, apply for a Jikokoa, green score, or ask me anything about clean energy.",
  sw: "Unaweza kusema: nimechangia kiasi gani, changia 500, omba Jikokoa, alama ya kijani, au niulize chochote kuhusu nishati safi.",
};

async function voiceIntent(m, raw, lang) {
  const s = String(raw || "").toLowerCase().trim();
  if (!s) return VOICE_HELP[lang];
  const t = T[lang];
  const num = (s.match(/\d[\d,]*/) || [])[0];

  if (has(s, ["contribute", "changia", "deposit"])) {
    if (!num) return t.amount;
    try {
      const r = await startStk(m.id, num.replace(/,/g, ""), m.phone); // uses the member's registered number
      return t.stkSent(num.replace(/,/g, ""), showPhone(r.phone));
    } catch (e) {
      return e.message;
    }
  }
  if (has(s, ["loan", "mkopo", "apply", "omba"])) {
    const prod = findProduct(s);
    if (!prod) return `${t.loanMenu} ${PRODUCTS.map((p) => p.name).join(", ")}`;
    const r = applyLoan(m.id, prod.id);
    return r.error || t.loanSent(prod.name);
  }
  if (has(s, ["saved", "saving", "balance", "akiba", "salio", "nimechangia"])) return t.savings(m);
  if (has(s, ["score", "alama"])) return t.score(greenScore(), loanRate());
  if (has(s, ["impact", "athari"])) return t.impact(impact());
  return (await askAssistant(m, raw, lang)).answer; // anything else goes to the assistant
}

app.post("/api/voice", async (req, res) => {
  const lang = req.body.lang === "sw" ? "sw" : "en";
  const m = member(req.body.memberId) || db.members[0];
  res.json({ reply: await voiceIntent(m, req.body.text, lang) });
});

/* ---------- USSD (Africa's Talking callback) ---------- */

const T = {
  en: {
    menu: "GreenChama\n1. My savings\n2. Contribute\n3. Green loan\n4. Green score\n5. Climate impact",
    savings: (m) => `${CHAMA.name}\n${m.name}\nSaved: KES ${n(contributed(m.id))}\nTarget left: KES ${n(Math.max(0, CHAMA.annualTarget - contributed(m.id)))}\nPool: KES ${n(poolTotal())}`,
    amount: "Enter amount (KES):",
    phonePrompt: "Enter M-Pesa number\n(or 1 to use this phone):",
    stkSent: (a, ph) => `M-Pesa prompt for KES ${a} sent to ${ph}. Enter your M-Pesa PIN to confirm.`,
    loanMenu: "Choose green loan:",
    confirm: (name, price, rate) => `${name}\nKES ${n(price)} at ${rate}% interest.\n1. Confirm\n2. Cancel`,
    loanSent: (name) => `${name} application sent to your chama for approval. You will get an SMS.`,
    cancelled: "Cancelled.",
    score: (s, r) => `Your chama green score: ${s}/100\nCurrent loan rate: ${r}%`,
    impact: (i) => `Green projects funded: ${i.projects}\nCO2 avoided: ${i.co2} t/yr\nHouseholds reached: ${i.households}`,
    invalid: "Invalid choice. Please try again.",
  },
  sw: {
    menu: "GreenChama\n1. Akiba yangu\n2. Changia\n3. Mkopo wa kijani\n4. Alama ya kijani\n5. Athari kwa tabianchi",
    savings: (m) => `${CHAMA.name}\n${m.name}\nAkiba: KES ${n(contributed(m.id))}\nLengo lililobaki: KES ${n(Math.max(0, CHAMA.annualTarget - contributed(m.id)))}\nHazina: KES ${n(poolTotal())}`,
    amount: "Weka kiasi (KES):",
    phonePrompt: "Weka namba ya M-Pesa\n(au 1 kutumia simu hii):",
    stkSent: (a, ph) => `Ombi la M-Pesa la KES ${a} limetumwa kwa ${ph}. Weka PIN yako ya M-Pesa kuthibitisha.`,
    loanMenu: "Chagua mkopo wa kijani:",
    confirm: (name, price, rate) => `${name}\nKES ${n(price)} kwa riba ya ${rate}%.\n1. Thibitisha\n2. Ghairi`,
    loanSent: (name) => `Ombi la ${name} limetumwa kwa chama chako kuidhinishwa. Utapata SMS.`,
    cancelled: "Imeghairiwa.",
    score: (s, r) => `Alama ya kijani ya chama: ${s}/100\nRiba ya mkopo kwa sasa: ${r}%`,
    impact: (i) => `Miradi ya kijani: ${i.projects}\nCO2 iliyopunguzwa: tani ${i.co2}/mwaka\nKaya zilizofikiwa: ${i.households}`,
    invalid: "Chaguo si sahihi. Jaribu tena.",
  },
};

async function ussdMenu(lang, m, phoneNumber, p) {
  const t = T[lang];
  if (p.length === 0) return `CON ${t.menu}`;

  switch (p[0]) {
    case "1":
      return `END ${t.savings(m)}`;

    case "2": {
      if (p.length === 1) return `CON ${t.amount}`; // step 1: amount
      if (p.length === 2) return `CON ${t.phonePrompt}`; // step 2: phone number
      const phone = p[2] === "1" ? phoneNumber : p[2];
      try {
        const r = await startStk(m.id, p[1], phone); // step 3: send the STK push
        return `END ${t.stkSent(p[1], showPhone(r.phone))}`;
      } catch (e) {
        return `END ${e.message}`;
      }
    }

    case "3": {
      if (p.length === 1) {
        const list = PRODUCTS.map((x, i) => `${i + 1}. ${x.name}`).join("\n");
        return `CON ${t.loanMenu}\n${list}`;
      }
      const prod = PRODUCTS[Number(p[1]) - 1];
      if (!prod) return `END ${t.invalid}`;
      if (p.length === 2) return `CON ${t.confirm(prod.name, prod.price, loanRate())}`;
      if (p[2] === "1") {
        const r = applyLoan(m.id, prod.id);
        return r.error ? `END ${r.error}` : `END ${t.loanSent(prod.name)}`;
      }
      return `END ${t.cancelled}`;
    }

    case "4":
      return `END ${t.score(greenScore(), loanRate())}`;
    case "5":
      return `END ${t.impact(impact())}`;
    default:
      return `END ${t.invalid}`;
  }
}

app.post("/ussd", async (req, res) => {
  const { phoneNumber = "", text = "" } = req.body;
  const p = text === "" ? [] : text.split("*");
  const m = memberByPhone(phoneNumber);
  let reply;

  if (p.length === 0) {
    reply = "CON Welcome to GreenChama / Karibu GreenChama\n1. English\n2. Kiswahili";
  } else {
    const lang = p[0] === "2" ? "sw" : "en";
    reply = await ussdMenu(lang, m, phoneNumber, p.slice(1));
  }

  res.set("Content-Type", "text/plain");
  res.send(reply);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`GreenChama MVP running on http://localhost:${PORT}`);
  console.log(`M-Pesa: ${mpesaLive() ? "Daraja (" + (process.env.MPESA_ENV || "sandbox") + ")" : "simulated (set MPESA_* variables for the real STK push)"}`);
  console.log(`Gemini: ${GEMINI_KEY ? "enabled" : "off (set GEMINI_API_KEY for AI, recording and Gemini voice)"}`);
});
