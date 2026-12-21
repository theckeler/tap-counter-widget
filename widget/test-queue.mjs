// Runs widget.js with stub UI functions and a fake network, to test the queue: tap, load (send), undo, failures.
import fs from "node:fs";
import vm from "node:vm";

const file = process.argv[2];
const calls = [];
let mode = "ok";
const stub = (...a) => a;
const sandbox = {
  console, Intl, Date, JSON, Math, Object, Array, String, Number, Map, Promise, Error,
  VStack: stub, HStack: stub, ZStack: stub, Text: stub, Icon: stub, Button: stub, Capsule: stub, Rectangle: stub, Dots: stub, Spacer: stub,
  fetch: async (url, opts) => { calls.push({ url, body: JSON.parse(opts.body) }); return { ok: mode === "ok", status: mode === "ok" ? 200 : 500 }; },
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(file, "utf8"), sandbox);
const w = sandbox.widget;

const fresh = now => ({ now, timeZone: "America/Los_Angeles", locale: "en-US", units: { hours: 12 }, state: JSON.parse(JSON.stringify(w.initialState)) });
const eq = (name, a, b) => { const ok = JSON.stringify(a) === JSON.stringify(b); console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : "  got " + JSON.stringify(a) + "  want " + JSON.stringify(b))); if (!ok) process.exitCode = 1; };

const now = Date.now(), ctx = fresh(now);
for (let i = 0; i < 3; i++) { ctx.now = now + i * 1000; w.actions.tap(ctx); }
eq("3 taps queued", ctx.state.unsent.length, 3);
eq("total 3", ctx.state.total, 3);

mode = "fail";
let threw = false; try { await w.load(ctx); } catch { threw = true; }
eq("server error throws", threw, true);
eq("queue kept after failure", ctx.state.unsent.length, 3);

mode = "ok"; calls.length = 0;
await w.load(ctx);
eq("one POST /tap with 3 taps", calls.map(c => [c.url.split(".dev")[1], c.body.taps?.length]), [["/tap", 3]]);
eq("queue empty after send", ctx.state.unsent.length, 0);
eq("day sent is an integer", Number.isInteger(calls[0].body.taps[0].day), true);

w.actions.undo(ctx); // the last tap was already sent
eq("undo of sent tap queues an undo", ctx.state.undone.length, 1);
eq("total 2 after undo", ctx.state.total, 2);
calls.length = 0; await w.load(ctx);
eq("POST /undo sent with that tap's time", calls.map(c => [c.url.split(".dev")[1], c.body.at]), [["/undo", now + 2000]]);
eq("undo queue empty", ctx.state.undone.length, 0);

ctx.now = now + 5000; w.actions.tap(ctx); w.actions.undo(ctx); // tap then undo before any send
eq("undo of unsent tap just forgets it", [ctx.state.unsent.length, ctx.state.undone.length], [0, 0]);
calls.length = 0; await w.load(ctx);
eq("nothing to send, no request", calls.length, 0);

const old = fresh(now); old.state.unsent = [{ at: now - 8 * 86400000, day: 1 }];
calls.length = 0; await w.load(old);
eq("tap older than 6 days is dropped, not sent", [old.state.unsent.length, calls.length], [0, 0]);

const big = fresh(now); for (let i = 0; i < 320; i++) { big.now = now + i; w.actions.tap(big); }
eq("queue capped at 300", big.state.unsent.length, 300);
calls.length = 0; await w.load(big);
eq("300 taps go as 6 batches of 50", calls.map(c => c.body.taps.length), [50, 50, 50, 50, 50, 50]);
