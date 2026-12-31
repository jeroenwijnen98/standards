# standards

The lint and type-check rules shared by the TypeScript and Python repos in
`~/Developer`.
A repo installs a tagged version as a dev dependency, extends the shared base
and adds its own rules on top. A rule added here reaches a repo when it bumps
the tag.

```
npm i -D github:jeroenwijnen98/standards#v0.8.0
```

## What's here

| Path | What |
|---|---|
| `oxlint/base.js` | Base oxlint config: rules plus the anti-slop plugin. `ignorePatterns` is a separate export, because `extends` does not carry it. |
| `oxlint/anti-slop/` | Vendored [anti-slop](https://github.com/dmmulroy/anti-slop) source, see `UPSTREAM.md`. |
| `dist/anti-slop/` | The same plugin with its types stripped (`npm run build`). Node won't strip types under `node_modules`, so this is what repos load. Committed; `npm test` fails when stale. |
| `comment-width/` | The `comment-width` command: comments that wrap stay within 80 columns, a one-line comment within a width the repo picks. oxlint has no comments-only max-len. |
| `ruff/base.toml` | Base ruff config for Python. See below. |
| `ruff/lint-py.ts` | The `lint-py` command: ruff over a repo's Python, from npm. Repos run its build, `dist/lint-py.js`. |
| `flake-check/` | The `flake-check` command: the real waits (`setTimeout` with a delay) and real-clock readings (`Date.now()`, `performance.now()`, `new Date()`) a branch adds to its tests. The Sandcastle reviewer runs it; it reads only added lines, so the repos' existing waits don't block anything. |
| `hooks/checked-tree` | The `checked-tree` command: stamps the tree a full check passed on, so the pre-commit hook skips re-running it there. Hands the check no `GIT_*`. |
| `tsconfig/base.json` | strict, noEmit, and the flags for Node's type stripping: `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions`. |
| `tsconfig/node.json` | base + `nodenext`, for a server or script Node runs directly. |
| `tsconfig/bundler.json` | base + `bundler` resolution and the DOM, for an esbuild-built browser app. |
| `.github/workflows/node-test.yml` | Reusable CI job: `npm ci`, `npm test`. |
| `mini-ui/` | The `mini-ui` command: real clicks, keys and screenshots in a native macOS app on the Mac mini, over ssh. `docs/ui-testing.md` says when to use it rather than Playwright. |
| `sign-app/` | The `sign-app <bundle.app>` command: signs a macOS app with one fixed local identity, so its permissions survive updates. Link it once per Mac: `ln -sf ~/Developer/standards/sign-app/sign-app ~/.local/bin/`. |
| `pwa/` | What the Cloudflare-hosted PWAs (grocer, stronger, stillness) share about Access, pairing and the service worker, and the `pwa-check` command. See below. |
| `sandcastle/` | The Sandcastle loop every repo runs (plan → implement + review → merge), its prompt templates, and the `sandcastle-setup` command that writes a repo's Dockerfile. See below. |

## Using it in a repo

`oxlint.config.ts` (a `.oxlintrc.json` can't import a package):

```ts
import { defineConfig } from "oxlint";
import base, { ignorePatterns } from "@jeroenwijnen98/standards/oxlint";

export default defineConfig({
  extends: [base],
  ignorePatterns: [...ignorePatterns, "src/data/**"],
  rules: {
    // Rules for this repo only. A base rule turned off here says why.
  },
});
```

The repo also needs `oxlint` and `@oxlint/plugins` as dev dependencies, at the
versions in this `package.json`'s `peerDependencies`.

Its own `.gitignore` lists `.worktrees/`. Otherwise oxlint also loads the
config of a worktree in there and stops with "Plugin name 'anti-slop' is
already registered". An `ignorePatterns` entry does not prevent that, and a
line in the global gitignore does not either. `npm run status` lists the repos
without it.

`package.json`'s lint script runs `comment-width` beside oxlint. It checks the
TS, JS, CSS, HTML, SQL and tsconfig files git knows about, skipping the
`ignorePatterns` folders:

```json
"lint": "oxlint --deny-warnings && comment-width --one-line 100 --skip test/fixtures/"
```

`--one-line` defaults to 80; `--skip` takes a folder not written here.

The pre-commit hook and the test script go through `checked-tree`:

```sh
# .githooks/pre-commit
cd "$(git rev-parse --show-toplevel)" || exit 1
exec node_modules/.bin/checked-tree hook npm test --silent
```

```json
"test": "checked-tree run npm run --silent check"
```

`tsconfig.json`:

```jsonc
{
  "extends": "@jeroenwijnen98/standards/tsconfig/node.json",
  "include": ["server.ts", "src", "test"]
}
```

Every `node --test` script passes `--test-timeout=300000`, so a test that
leaks a server or timer fails after 5 minutes instead of hanging the run.
`npm run status` lists the scripts that don't.

`.github/workflows/test.yml`, pinned to a commit (GitHub's advice; a tag can move):

```yaml
on: [push, pull_request]
jobs:
  test:
    uses: jeroenwijnen98/standards/.github/workflows/node-test.yml@<commit>
```

## Python

`ruff.toml` at the repo root extends the base; what it sets itself wins:

```toml
extend = "node_modules/@jeroenwijnen98/standards/ruff/base.toml"
# For this repo only. A base rule turned off here says why.
line-length = 100
extend-exclude = ["legacy"]

[lint]
extend-select = ["E501"] # adds to the base's rules; `select` replaces them

[lint.pycodestyle]
max-doc-length = 88
```

```json
"lint:py": "lint-py"
```

`lint-py` runs ruff's WebAssembly build, so `npm ci` installs everything. It
lints the `.py` files git knows about, prints `path:line:column: CODE message`
per hit and exits 1. A native `ruff check` reads the same file the same way,
with two differences: `lint-py` does not take the Python version from
`pyproject.toml` (set `target-version` if it matters), and it reads only the
`ruff.toml` in the folder it runs in.

It stops with exit 2 on TOML or a setting it does not support, since the
WebAssembly build ignores some of those silently. Excludes are plain names or
paths, no globs. Support for another setting goes in `KNOWN` in
`ruff/lint-py.ts`; run `npm run build` after.

## Cloudflare PWAs

One Worker serves the shell, `/pair` and `/api/*`; Cloudflare Access (OTP)
guards `/pair` **only**; `/api/*` checks the secret pairing handed over.
Whole-site Access looks fine while a session lasts. Once it expires, `/sw.js`
answers with a redirect to the login, the browser refuses a redirected service
worker, and the device stays on its old build with no "New version" bar. A page
the service worker answers from the cache never reaches Access, so nothing
prompts a login either.

`@jeroenwijnen98/standards/pwa` holds each rule an app got wrong on its own:

| Export | Where | What |
|---|---|---|
| `cachedFor`, `networkOnly`, `shellPath` | service worker | Pages get the shell; `/api/*`, `/pair` and `/cdn-cgi/*` (Access's login callback sets its cookie there) go to the network. |
| `fetchPairing`, `LoginNeededError` | app | `/pair` with `redirect: 'manual'`: Access's redirect reads as "log in", not as a CORS failure. |
| `cameBackFromLogin`, `loginReturnPath` | app | On `LoginNeededError` the app opens `/pair` as a page; after the login the Worker sends it to `/?login`, and the app pairs. |
| `pairPageRedirect` | Worker | `/pair` asked for as a page (`Accept: text/html`) answers 303 to `/?login`, never the secret. |

`pwa-check <origin>` asks what the deployed app answers someone not logged in:
`/` and `/sw.js` 200, `/pair` a redirect to `*.cloudflareaccess.com`,
`/api/*` 401. Access lives in the dashboard, so no test of the app sees it; the
deploy workflow runs this after `npm run deploy`:

```json
"check:live": "pwa-check https://grocer.j-wijnen.workers.dev"
```

```yaml
      - run: npm run deploy
      - run: npm run check:live
```

## Sandcastle

A repo's `.sandcastle/` holds three hand-written files; everything else comes
from here, so a fix to the loop or a prompt reaches every repo on its next bump.

| File | What |
|---|---|
| `main.mts` | `await runSandcastle(config)`. The nightly run finds repos by this file. |
| `config.ts` | The image (Node version, Python, apt packages, Playwright, raw Dockerfile lines) and the install commands, typed by `SandcastleConfig`. |
| `project.md` | What only this repo's prompts say, as `## ` sections: `Context`, `Execution`, `Checks` (required), `Review`, `Host only`. |

```ts
// .sandcastle/main.mts
import { runSandcastle } from "@jeroenwijnen98/standards/sandcastle";
import config from "./config.ts";

await runSandcastle(config);
```

```ts
// .sandcastle/config.ts
import type { SandcastleConfig } from "@jeroenwijnen98/standards/sandcastle";

export default {
  image: { node: "26" },
  install: [{ command: "npm ci --no-audit --no-fund", when: ["package.json", "package-lock.json"] }],
} satisfies SandcastleConfig;
```

The repo needs `@ai-hero/sandcastle` and `zod` as dependencies, and
`"sandcastle": "npx tsx .sandcastle/main.mts"` in its scripts.

`npx sandcastle-setup sync` writes `Dockerfile` and `.env.example` from
`config.ts`, writes `package.json` with `{"type": "module"}` (without it, tsx
loads `config.ts` as CommonJS in a repo whose own `package.json` is not ESM, and
the runner gets `{ default: config }`), and adds missing `.gitignore` lines;
commit them, since `sandcastle docker build-image` and the nightly run read them
from disk. Run it
after changing `config.ts` and after bumping this package. `sandcastle-setup
check` exits 1 when they are stale, the runner warns, and `npm run status` lists
it. `sandcastle-setup prompts <dir>` writes the composed prompts to read them;
each run also leaves them in `.sandcastle/logs/prompts/`.

The loop closes no issues: Productivity Hub's sandcastle-night does, once their
commits are on `origin/main`. After a run by hand, close them yourself. When
Sandcastle can't merge the merger's branch into the checked-out one, the run
exits 1 and its last line names the kept `sandcastle/merger/*` branch and why.

`sandcastle-merge-main`, run in a repo whose `main` conflicts with
`origin/main`, has an agent do that merge on a branch of its own, with the
repo's checks, and fast-forwards `main` to it. It pushes nothing. When the agent
does not finish, `main` stays as it was and it exits 1. Productivity Hub's
`push_main` runs it from its own copy of this package, so only Productivity Hub
has to bump for a change to it.

The `sandcastle-setup` skill in claude-setup (which drives this command) sets a repo up, or moves an old
copied setup onto this one.

## Changing a rule

1. Change it here, `npm test`, commit, tag the next version (`git tag v0.2.0`), push with tags.
2. Bump one repo (`npm i -D github:jeroenwijnen98/standards#v0.3.0`), fix what breaks, then the rest.
3. `npm run status` lists the version each repo in `~/Developer` is on, any `node --test` script missing `--test-timeout`, any `.gitignore` missing `.worktrees/`, and the installed apps that are still ad-hoc signed.

A rule belongs here when every repo should have it. A rule for one repo, or one
stack, stays in that repo's config.

## Updating anti-slop

The vendored copy has no local changes (see `oxlint/anti-slop/UPSTREAM.md`), so
an update is a copy:

1. Clone [anti-slop](https://github.com/dmmulroy/anti-slop) and copy its `src/`
   over `oxlint/anti-slop/`, skipping the `*.test.ts` files. Keep `UPSTREAM.md`
   and set its commit to the one copied.
2. Check the rules `oxlint/base.js` turns on still exist under the same names.
3. `npm run build && npm test`, commit both folders, tag the next version.

After cloning: `npm install && npm run hooks` (pre-commit runs `npm test`).
