const express = require("express");
const path = require("path");
const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, "public")));

const COLORS = ["#ff4d6d", "#2f8cff", "#ffa41b", "#1fcf8f", "#b36bff", "#ffd23f", "#4de0ff", "#ff7ad9"];
let G = { code: null, players: [], qs: [], i: 0, T: 15, phase: "setup", start: 0 };
let timer = null;
const clients = new Set();

const shuffle = (a) => a.map((v) => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);

function publicState() {
  const q = G.qs[G.i];
  return {
    code: G.code, phase: G.phase, i: G.i, total: G.qs.length, T: G.T, start: G.start, now: Date.now(),
    q: q ? { q: q.q, opts: q.opts, ok: G.phase === "r" || G.phase === "end" ? q.ok : null } : null,
    players: G.players.map((p) => ({ n: p.n, name: p.name, c: p.c, score: p.score, gain: p.gain, answered: p.ans !== null, ans: G.phase === "r" ? p.ans : null })),
  };
}
function broadcast() {
  const data = `data: ${JSON.stringify(publicState())}\n\n`;
  clients.forEach((res) => res.write(data));
}

function reveal() {
  if (G.phase !== "q") return;
  clearTimeout(timer);
  G.phase = "r";
  const q = G.qs[G.i];
  G.players.forEach((p) => {
    if (p.ans === q.ok) {
      p.gain = Math.round(500 + 500 * Math.max(0, 1 - p.t / G.T));
      p.score += p.gain;
    }
  });
  broadcast();
}

app.get("/api/events", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.write(`data: ${JSON.stringify(publicState())}\n\n`);
  clients.add(res);
  req.on("close", () => clients.delete(res));
});

app.post("/api/setup", (req, res) => {
  const { names = [], questions = [], T = 15 } = req.body;
  const qs = questions
    .filter((p) => Array.isArray(p) && p.length >= 3)
    .map((p) => { const opts = shuffle(p.slice(1, 5)); return { q: p[0], opts, ok: opts.indexOf(p[1]) }; });
  if (!qs.length) return res.status(400).json({ error: "חסרות שאלות" });
  G = {
    code: String(Math.floor(1000 + Math.random() * 9000)), qs, i: 0, phase: "ready", start: 0,
    T: Math.max(5, Math.min(60, +T || 15)),
    players: names.map((name, k) => ({ n: k + 1, name, c: COLORS[k % COLORS.length], score: 0, gain: 0, ans: null, t: 0, said: -1 })),
  };
  broadcast();
  res.json({ ok: true });
});

app.post("/api/join", (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 30);
  if (!G.code || String(req.body.code) !== G.code) return res.json({ error: "הקוד שגוי" });
  if (!name) return res.json({ error: "יש להקליד שם" });
  if (G.phase === "end") return res.json({ error: "המשחק הסתיים" });
  const n = G.players.length + 1;
  G.players.push({ n, name, c: COLORS[(n - 1) % COLORS.length], score: 0, gain: 0, ans: null, t: 0, said: -1 });
  broadcast();
  res.json({ ok: true, n });
});

app.post("/api/question", (req, res) => {
  if (!["ready", "r"].includes(G.phase)) return res.json({ ok: false });
  if (G.phase === "r") G.i++;
  if (G.i >= G.qs.length) { G.i = G.qs.length - 1; G.phase = "end"; broadcast(); return res.json({ ok: true }); }
  G.phase = "q"; G.start = Date.now();
  G.players.forEach((p) => { p.ans = null; p.gain = 0; p.t = 0; });
  clearTimeout(timer);
  timer = setTimeout(reveal, G.T * 1000 + 300);
  broadcast();
  res.json({ ok: true });
});

app.post("/api/reveal", (req, res) => { reveal(); res.json({ ok: true }); });
app.post("/api/finish", (req, res) => { G.phase = "end"; broadcast(); res.json({ ok: true }); });
app.post("/api/reset", (req, res) => { clearTimeout(timer); G = { code: null, players: [], qs: [], i: 0, T: 15, phase: "setup", start: 0 }; broadcast(); res.json({ ok: true }); });

function submit(n, k) {
  const p = G.players.find((x) => x.n === n);
  if (!p || G.phase !== "q" || p.ans !== null || k < 0 || k > 3 || k >= G.qs[G.i].opts.length) return false;
  p.ans = k; p.t = (Date.now() - G.start) / 1000;
  if (G.players.every((x) => x.ans !== null)) reveal(); else broadcast();
  return true;
}
// בדיקה ידנית ללא טלפון: מקשי התשובה במסך המנחה
app.post("/api/answer", (req, res) => res.json({ ok: submit(+req.body.n, +req.body.k) }));

// ---------- טלפון כשר דרך ימות המשיח (מודול API) ----------
const { YemotRouter } = require("yemot-router2");
const yemot = YemotRouter({ printLog: false, timeout: "15m", defaults: { removeInvalidChars: true } });
const MUSIC = process.env.YEMOT_MUSIC || "ztomao"; // שם מוזיקת ההמתנה במערכת
const T = (data) => ({ type: "text", data });
const me = (n) => G.players.find((x) => x.n === n);

// המתנה קצרה בין בדיקות מצב (כשאין שאלה פתוחה)
async function tick(call, pending) {
  await call.read([...pending, { type: "music_on_hold", data: { musicName: MUSIC, maxSec: 3 } }], "tap", {
    max_digits: 1, min_digits: 1, sec_wait: 1, allow_empty: true, empty_val: "None", amount_attempts: 1,
  });
}

yemot.get("/", async (call) => {
  let note = "";
  let n = 0;
  // 1. הצטרפות: קוד משחק, ואז מספר משתתף (או 0 להצטרפות חדשה)
  for (let tries = 0; !n; tries++) {
    if (tries >= 4) return call.id_list_message([T("לא הצלחנו לחבר אתכם. התקשרו שוב")]);
    const code = await call.read([...(note ? [T(note)] : []), T("ברוכים הבאים למשחק. הקישו את קוד המשחק")], "tap", { max_digits: 4, min_digits: 4, sec_wait: 10 });
    if (code !== G.code) { note = "הקוד שגוי"; continue; }
    const num = parseInt(await call.read([T("להצטרפות חדשה הקישו אפס. אם כבר נרשמתם, הקישו את מספרכם ובסיום סולמית")], "tap", { max_digits: 2, min_digits: 1, sec_wait: 10 }), 10);
    if (num === 0 && G.phase !== "end") {
      const k = G.players.length + 1;
      G.players.push({ n: k, name: "טלפון " + k, c: COLORS[(k - 1) % COLORS.length], score: 0, gain: 0, ans: null, t: 0, said: -1 });
      broadcast();
      n = k; note = `נרשמתם כמשתתף מספר ${k}`;
    } else if (me(num)) { n = num; note = "ברוכים השבים"; }
    else note = "מספר לא קיים";
  }
  // 2. לולאת המשחק
  let pending = [T(note + ". המתינו לשאלה")];
  let asked = -1, said = -1;
  while (true) {
    const p = me(n);
    if (G.phase === "end") return call.id_list_message([...pending, T(`המשחק הסתיים. הניקוד שלכם ${p.score}`)]);
    if (G.phase === "q" && p.ans === null && asked !== G.i) {
      asked = G.i;
      const q = G.qs[G.i];
      const left = Math.max(3, Math.ceil(G.T - (Date.now() - G.start) / 1000));
      const intro = [...pending, T(`שאלה ${G.i + 1}. ${q.q}`), ...q.opts.map((o, k) => T(`לתשובה ${o} הקישו ${k + 1}`))];
      pending = [];
      const d = parseInt(await call.read(intro, "tap", {
        max_digits: 1, min_digits: 1, sec_wait: left, digits_allowed: q.opts.map((_, k) => k + 1),
        allow_empty: true, empty_val: "None", amount_attempts: 1,
      }), 10);
      if (d >= 1) { submit(n, d - 1); pending = [T("התקבל")]; }
      continue;
    }
    if (G.phase === "r" && said !== G.i) {
      said = G.i;
      const q = G.qs[G.i];
      pending.push(T(p.ans === q.ok ? `נכון. קיבלתם ${p.gain} נקודות` : p.ans === null ? "לא ענית" : "לא נכון"));
    }
    await tick(call, pending);
    pending = [];
  }
});
app.use("/yemot", yemot.asExpressRouter || yemot);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`http://localhost:${PORT}`));
