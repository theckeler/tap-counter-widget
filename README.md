# Tap Counter Widget

An iPhone and iPad widget for the Claude app. Tap it and it adds 1. It keeps a log of every tap, and the numbers show on the Home Screen, Lock Screen and Control Center.

A fun side project. Take it apart and mess with it.

## What is here

| Path | What it is |
|---|---|
| `widget/widget.js` | The widget. Runs in the Claude app's widget runtime (JavaScriptCore, no DOM, no imports). |
| `widget/widget.json` | The widget's name, look and settings. |
| `tap-api/` | A Cloudflare Worker + D1 database that can log every tap as JSON. |
| `docs/` | Layout sheets for a few sizes. |

## The widget

- Big count for today, a yellow Tap button and an undo button.
- Medium and larger sizes add a 7-day bar chart. The largest sizes add a 4-week dot grid, best day and 7-day average.
- Lock Screen (circular, rectangular, inline) and a Control Center control.
- Every tap is saved in the widget's own state: the last 100 tap times, a count per day for 60 days and an all-time total.

**Status:** the widget currently keeps its log on the phone only. Sending taps to the API below is not wired in yet.

## The API (`tap-api/`)

A Worker that stores one row per tap in D1.

| Request | What it does |
|---|---|
| `POST /tap` with `{"taps":[{"at":<ms>,"day":<days since 1970>}]}` | Saves taps. Open, because a widget can't hold a key. Limited to 200 per minute. |
| `POST /undo` with `{"at":<ms>}` | Removes that tap. Open. |
| `GET /count` with `Authorization: Bearer <READ_KEY>` | Returns `total`, `byDay` and `recent` taps as JSON. Needs your key. |

Because the write endpoints are open, anyone who learns your Worker address can add fake taps. The brake limits the damage, but don't treat the count as tamper-proof.

**Status:** written but not deployed or tested.

### Deploy it

```bash
cd tap-api
npx wrangler@latest login
npx wrangler@latest deploy
npx wrangler@latest secret put READ_KEY
```

`secret put` asks you to type the read key. Use a long random one and keep it to yourself. Never put it in the code.

Then read your count:

```bash
curl -H "Authorization: Bearer YOUR_KEY" https://YOUR-WORKER.workers.dev/count
```

## Notes

- Widgets are snapshots. The code runs only when you tap a button or the clock reloads it. The first tap after the widget has sat idle can be slow or missed while iOS wakes the widget host.
- The widget can only call https addresses it lists in `hosts` in `widget.json`. Adding one resets the widget's saved state.

## License

MIT
