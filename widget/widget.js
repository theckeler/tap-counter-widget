// Tap counter: one tap adds 1. Every tap is written into ctx.state at once (instant, no network): a log of the
// last 100 tap times, a count for each day (60 days), and an all-time total. Each tap also joins a queue
// (`unsent`) that load() sends to the Worker in tap-api/ at the next refresh, so a tap is never lost offline.
const API = "https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev";
const KEEP = 6 * 86400000, MAX_UNSENT = 300;   // the Worker refuses taps older than 7 days
const P = c => ({ light: c, dark: c });
const FADE = { color: "#FFFFFF", opacity: 0.45 }, FAINT = { color: "#FFFFFF", opacity: 0.2 };

// from parts.js, as it is
const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o }), pill = (label, color, { icon, font = 15, ...o }) => HStack({ spacing: 6, clip: "capsule", ...o }, icon ? Icon(icon, { font: 17, weight: "semibold", color }) : null, t(label, font, "semibold", { color, padding: { trailing: icon ? 4 : 0 } }));
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    main: (label, action, args, o = {}) => Button({ action, args }, pill(label, ground, { height: 40, padding: { horizontal: 16 }, background: ink, ...o })),
    quiet: (label, action, args, o = {}) => Button({ action, args }, pill(label, ink, { height: 32, padding: { horizontal: 12 }, border: { color: { color: ink, opacity: 0.2 }, width: 1 }, ...o })),
    round: (icon, label, action, args, o = {}) => Button({ action, args }, Icon(icon, { label, font: 17, color: gray, width: 32, height: 32, ...o })),
    tile: (name, o = {}) => Icon(name, { font: 20, color: accent, width: 36, height: 36, background: well, cornerRadius: 12, ...o }),
    hero: (label, value, font = 34, o = {}) => VStack({ align: "leading", spacing: 2 }, t(label, 15, "regular", { color: gray }), t(value, font, "bold", { contentTransition: "numericText", accentable: true, ...o })),
    pair: (title, line, font = 15, o = {}) => VStack({ align: "leading", spacing: font > 13 ? 6 : 4, maxWidth: "infinity", frameAlign: "leading" }, t(title, font, "semibold", o), line ? t(line, font, "regular", { color: gray, ...o }) : null),
    chip: (value, font = 15, o = {}) => t(value, font, "bold", { color: ground, background: accent, cornerRadius: 10, height: 36, padding: { horizontal: 8 }, ...o }),
    box: (o, ...kids) => VStack({ align: "leading", spacing: 6, padding: 12, background: well, cornerRadius: 16, ...o }, kids),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };
const DAY = 86400000;
const dayAt = (year, month, day) => Date.UTC(year, month - 1, day) / DAY;
const FORMATS = new Map(), formatOf = (locale, options) => { const key = locale + JSON.stringify(options); if (!FORMATS.has(key)) FORMATS.set(key, new Intl.DateTimeFormat(locale, options)); return FORMATS.get(key); };
const dayOf = (when, zone) => {
  if (typeof when === "string" && /^\d{4}-\d{2}-\d{2}([T ][\d:.]+)?$/.test(when)) return dayAt(+when.slice(0, 4), +when.slice(5, 7), +when.slice(8, 10));
  if (typeof when === "number" && Math.abs(when) < 1e7) return when;
  const date = new Date(typeof when === "number" && when >= 1e9 && when < 4e9 ? when * 1000 : when ?? NaN), p = {};
  if (isNaN(date)) return NaN;
  for (const { type, value } of formatOf("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date)) p[type] = +value;
  return dayAt(p.year, p.month, p.day);
};
const sayDay = (day, locale, options = { weekday: "short", month: "short", day: "numeric" }) => formatOf(locale, { ...options, timeZone: "UTC" }).format(new Date(day * DAY));
const midnights = (now, n = 3) => Array.from({ length: n }, (_, i) => { const d = new Date(now); return { at: new Date(d.getFullYear(), d.getMonth(), d.getDate() + i + 1).getTime() + 1000, state: {} }; });

const { t, second, main, gray, accent, ground, well, root } = system({ ground: P("#121214"), well: P("#232326"), ink: P("#FFFFFF"), gray: P("#FFFFFFB3"), accent: P("#F4CE23"), muted: P("#FFFFFF8C") });
const today = ctx => dayOf(ctx.now, ctx.timeZone);
const countOn = (ctx, day) => ctx.state.log[day] ?? 0;
const todayN = ctx => countOn(ctx, today(ctx));
const num = (ctx, n) => (n >= 10000 ? new Intl.NumberFormat(ctx.locale, { notation: "compact", maximumFractionDigits: 1 }).format(n) : String(n));
const timeOf = (ctx, ms) => formatOf(ctx.locale, { hour: "numeric", minute: "2-digit", timeZone: ctx.timeZone, hour12: ctx.units.hours === 12 }).format(new Date(ms));
const lastTap = ctx => { const l = ctx.state.taps[ctx.state.taps.length - 1]; return l && dayOf(l, ctx.timeZone) === today(ctx) ? "Last " + timeOf(ctx, l) : "No taps yet"; };
const tapWord = n => (n === 1 ? "1 tap" : n + " taps");

widget = {
  layout: 2,
  initialState: { log: {}, taps: [], total: 0, unsent: [], undone: [] },
  refreshMinutes: 15,   // how often the queue is sent
  timeline(ctx) { return midnights(ctx.now); },   // the count is back at 0 at midnight, with no tap
  async load(ctx) {
    // Send what is queued. A bad answer or no network throws, so the queue stays and the host says it could not sync.
    const s = ctx.state, post = async (path, body) => { const r = await fetch(API + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) throw new Error("sync " + r.status); };
    s.unsent = (s.unsent ?? []).filter(t => ctx.now - t.at < KEEP);
    while (s.unsent.length) { const batch = s.unsent.slice(0, 50); await post("/tap", { taps: batch }); s.unsent = s.unsent.slice(batch.length); }
    while ((s.undone ?? []).length) { const at = s.undone[0]; await post("/undo", { at }); s.undone = s.undone.slice(1); }
  },
  actions: {
    tap(ctx) {
      const s = ctx.state, d = dayOf(ctx.now, ctx.timeZone);
      s.log[d] = (s.log[d] ?? 0) + 1; s.total += 1; s.taps = [...s.taps, ctx.now].slice(-100);
      s.log = Object.fromEntries(Object.entries(s.log).filter(([k]) => d - k < 60));
      s.unsent = [...(s.unsent ?? []), { at: ctx.now, day: d }].slice(-MAX_UNSENT);
    },
    undo(ctx) {
      const s = ctx.state, l = s.taps[s.taps.length - 1];
      if (!l) return;
      const d = dayOf(l, ctx.timeZone), queued = (s.unsent ?? []).some(t => t.at === l);
      s.log[d] = Math.max(0, (s.log[d] ?? 0) - 1); s.total = Math.max(0, s.total - 1); s.taps = s.taps.slice(0, -1);
      if (queued) s.unsent = s.unsent.filter(t => t.at !== l);   // never sent: just forget it
      else s.undone = [...(s.undone ?? []), l].slice(-MAX_UNSENT);   // already sent: tell the Worker at the next refresh
    },
  },
  render(ctx) {
    const f = ctx.family, H = ctx.height, s = ctx.state, day = today(ctx), n = todayN(ctx);
    const days = Array.from({ length: 28 }, (_, i) => day - 27 + i), v28 = days.map(d => countOn(ctx, d)), vals = v28.slice(21), sum = vals.reduce((a, b) => a + b, 0);
    const label = second("Taps today", 15), last = second(lastTap(ctx), 15);
    const count = size => t(num(ctx, n), size, "bold", { contentTransition: "numericText", accentable: true, minScale: 0.6, maxWidth: "infinity", frameAlign: "leading" });
    const undo = d => Button({ action: "undo", hidden: n === 0 }, Icon("arrow-bend-up-left", { label: "Undo last tap", font: 17, weight: "semibold", color: gray, width: d, height: d, ...(d > 32 ? { border: { color: "#FFFFFF33", width: 1 }, clip: "circle" } : {}) }));
    const add = () => main("Tap", "tap", {}, { icon: "plus", background: accent, maxWidth: "infinity", padding: { horizontal: 8 } });
    const thumb = d => Button({ action: "tap" }, Icon("plus", { label: "Add a tap", font: d > 80 ? 40 : 28, weight: "bold", color: ground, width: d, height: d, background: accent, clip: "circle" }));
    const mini = (text, i) => (i === 6 ? t(text, 13, "semibold") : second(text, 13));
    const week = (bw, h, nums) => { const top = Math.max(1, ...vals); return ZStack({ label: tapWord(sum) + " in the last 7 days", maxWidth: "infinity" }, HStack({ spacing: 0, maxWidth: "infinity", align: "bottom" }, vals.map((v, i) => [VStack({ spacing: 4 }, nums ? mini(v, i) : null,
      ZStack({ align: "bottom", width: bw, height: h }, Capsule({ fill: i === 6 ? accent : v ? FADE : FAINT, width: bw, height: Math.max(bw, v / top * h) })), mini(sayDay(days[21 + i], ctx.locale, { weekday: "narrow" }), i)), i < 6 ? Spacer({ minLength: 0 }) : null]))); };
    const head = (a, b) => HStack({ maxWidth: "infinity" }, t(a, 15, "semibold"), Spacer(), second(b, 15));
    const top28 = Math.max(1, ...v28);
    const dots = (w, h, cols) => Dots({ data: v28.map(v => (v ? Math.max(0.3, v / top28) : 0)), columns: cols, gap: 0.3, color: accent, today: 27, width: w, height: h });
    const stat = (a, b, size = 15) => VStack({ align: "leading", spacing: 2, maxWidth: "infinity", frameAlign: "leading" }, second(a, 13), t(b, size, "bold"));
    const bestV = Math.max(...v28), avgV = (sum / 7).toFixed(1), best = stat("Best day", bestV), avg = stat("7-day avg", avgV);
    const shell = (...kids) => ZStack({ ...root, design: "rounded", fullBleed: true, padding: 0, align: "topLeading" }, ...kids);
    const topBand = h => VStack({ spacing: 0, ...FULL, frameAlign: "topLeading" }, Rectangle({ fill: well, maxWidth: "infinity", height: h }), Spacer());
    const sideBand = w => HStack({ spacing: 0, ...FULL, frameAlign: "topLeading" }, Rectangle({ fill: well, width: w, maxHeight: "infinity" }), Spacer());
    const words = (...kids) => VStack({ spacing: 0, align: "leading", padding: 20, ...FULL, frameAlign: "topLeading" }, ...kids);
    const row = HStack({ spacing: 8, margin: { horizontal: -4, bottom: -4 } }, add(), undo(40));
    if (f === "small") return shell(topBand(100), words(label, count(34), Spacer(), row));
    if (f === "medium") return shell(sideBand(171), HStack({ spacing: 40, align: "top", padding: 20, ...FULL, frameAlign: "topLeading" },
      VStack({ align: "leading", spacing: 0, width: 131, maxHeight: "infinity" }, label, count(48), Spacer(), last),
      VStack({ spacing: 0, width: 131, maxHeight: "infinity" }, week(14, 36, false), Spacer(), row)));
    const stats = [best, avg], block = () => VStack({ spacing: 10, maxWidth: "infinity" }, head("Last 4 weeks", num(ctx, s.total) + " all time"), HStack({ spacing: 16, align: "center" }, dots(150, 86, 7), VStack({ spacing: 12, maxWidth: "infinity" }, stats)));
    if (f === "extraWide") return shell(sideBand(371), HStack({ spacing: 32, align: "top", padding: 20, ...FULL, frameAlign: "topLeading" },
      VStack({ align: "leading", spacing: 0, width: 335, maxHeight: "infinity" }, HStack({ maxWidth: "infinity" }, label, Spacer(), undo(32)), count(48), last, Spacer(), HStack({ maxWidth: "infinity" }, Spacer(), thumb(88), Spacer()), Spacer()),
      VStack({ align: "leading", spacing: 12, width: 335, maxHeight: "infinity" }, head("Last 7 days", tapWord(sum)), week(24, 90, true), head("Last 4 weeks", num(ctx, s.total) + " all time"), dots(335, 48, 14), HStack({ spacing: 16 }, stat("Best day", bestV, 15), stat("7-day avg", avgV, 15), stat("All time", num(ctx, s.total), 15)))));
    const big = f === "extraLarge";
    const hero = HStack({ spacing: 8, align: "center", height: 104, maxWidth: "infinity" },
      VStack({ align: "leading", spacing: 0, maxWidth: "infinity" }, HStack({ maxWidth: "infinity" }, label, Spacer(), undo(32)), count(48), last), HStack({ margin: { trailing: -4 } }, thumb(72)));
    const lower = VStack({ spacing: 10, padding: { top: 32 }, maxWidth: "infinity" }, head("Last 7 days", tapWord(sum)), week(24, big ? H - 378 : H - 244, true));
    return shell(topBand(140), words(hero, lower, big ? [Spacer(), block()] : null));
  },
  lockScreen: {
    circular: ctx => VStack({ spacing: 0 }, Text("Taps", { font: 13, lineLimit: 1 }), Text(num(ctx, todayN(ctx)), { font: 20, weight: "bold", lineLimit: 1, minScale: 0.6 })),
    rectangular: ctx => VStack({ align: "leading", spacing: 0, maxWidth: "infinity", frameAlign: "leading" }, Text("Tap counter", { font: 15, weight: "semibold", lineLimit: 1 }), Text(tapWord(todayN(ctx)) + " today", { font: 15, lineLimit: 1 }), Text(lastTap(ctx), { font: 15, lineLimit: 1 })),
    inline: ctx => Text(tapWord(todayN(ctx)) + " today", { lineLimit: 1 }),
  },
  control: ctx => ({ title: "Add a tap", value: todayN(ctx) + " today", icon: "plus", action: "tap" }),
  extraWide: ctx => widget.render(ctx),
};
