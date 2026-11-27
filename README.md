# ORRERY

ORRERY is an offline, local-first counterfactual decision instrument with zero dependencies
and zero network calls. It compares three paths, shows where the leading choice changes across
risk postures, runs reproducible uncertainty fields, and identifies the smallest one-variable
change that reverses the current read.

The premise is simple: do not ask a synthetic model to predict the future. Use it to
find the cheapest contested assumption worth testing next.

## Live demo

Try the live static app directly in your browser:

- <https://kilianthemagnificent.github.io/orrery/>

Everything runs client-side in the browser with no backend, no account, and no external
requests.

## Run locally

ORRERY has no package dependencies, requires no `npm install`, and makes no network requests.
Requires Node.js 22 or newer for the local preview server and built-in test runner.

```bash
git clone https://github.com/KilianTheMagnificent/orrery.git
cd orrery
npm run check
npm run dev
```

Then open <http://127.0.0.1:4173/> in your browser.

`npm run check` verifies JavaScript syntax across `src/model.js`, `src/app.js`, and
`scripts/serve.mjs`, then runs the 17 automated model and static-contract tests (`tests/model.test.mjs`
and `tests/static.test.mjs`).

## What the controls mean

Each path carries six explicit inputs:

- **Confidence** — the current belief that the path produces meaningful progress.
- **Upside** — the magnitude of a useful outcome on a 0–100 relative scale.
- **Downside** — the magnitude of a poor outcome on the same relative scale.
- **Reversibility** — how much option value survives if the path disappoints.
- **Evidence quality** — how tightly the uncertainty field should cluster around the
  entered values.
- **Test effort** — how expensive it is to learn about the path before committing.

Risk posture changes the penalty applied to weak evidence and irreversible downside.
Cost of delay changes the penalty applied to test effort. The frontier recomputes the
same paths from option-seeking to loss-sensitive postures.

## Model contract

The score combines expected upside/downside, a credit for reversible learning, an
ambiguity penalty, an irreversibility penalty, and a time-sensitive learning cost. The
source is intentionally readable in [`src/model.js`](src/model.js).

Eight hundred seeded draws widen each input in inverse proportion to evidence quality.
The same dossier, model version, seed, and run count reproduce byte-equivalent results.
The smallest-fact search moves every bounded input one point at a time until the leading
path changes, then ranks those reversals by normalized movement, evidence resistance,
and test effort.

This model is synthetic and uncalibrated. It is not a forecast, recommendation, or
substitute for domain evidence.

## Local behavior

- Dossiers persist in browser `localStorage` on this origin.
- `R` reruns the current field with a new deterministic seed when focus is not in a form.
- `E` exports the current Markdown brief when focus is not in a form.
- Markdown briefs include the assumption, falsifier, state hash, seed, model version,
  input table, and limitations.
- JSON snapshots can be downloaded and re-imported locally with the full active dossier and reproduction metadata.
- Offline `#state=` shareable links encode the active dossier and seed directly in the URL fragment with zero server calls.

No account, analytics, service worker, remote font, CDN, or backend is involved.

## Status

`v1.0.1` — working, standalone static web application with 17 automated checks passing via
`npm run check` on Node.js 22+.

Local-first only. ORRERY does not handle logins, accounts, passwords, encryption, backups,
or external network requests.

## How this was built

Andre Romero directs development with AI coding assistants and verifies results directly in
the browser and through reproducible tests rather than writing JavaScript by hand.

ORRERY was built with AI coding assistance under a strict zero-dependency, zero-network
contract so the scoring model stays compact and inspectable in [`src/model.js`](src/model.js)
and every core invariant — monotonic scoring, byte-equivalent seeded runs, frontier coverage,
valid flip reversals, semantic landmarks, and zero external URLs — is checked by `npm run check`.

## Contributing & Security

Bug reports and reproducible test cases are welcome through issues; outside pull requests are
turned off. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Andre Romero
