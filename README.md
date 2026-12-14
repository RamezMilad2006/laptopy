# Laptopy – laptop store website

A complete Node.js project for the **Laptopy** laptop store (Giza, Egypt):

- Catalogue with specs and prices, search, brand / RAM / storage / Intel-or-AMD filters and a **two-thumb price slider**
- **A page for every laptop**: photo gallery with a full-screen viewer, full grouped specifications, description,
  WhatsApp order button, "ask Robin about it" and similar laptops
- **Excel import**: the admin uploads one sheet with all devices and the website updates for every visitor automatically (your own price-list format works as it is)
- **Real device photos** on every card and device page, stored in the database and served from `/uploads/<name>` (the folder of originals is kept outside the project; see "Photos" below)
- Laptops, desktops and towers, with filters for type, brand and price, and "Show more" for large catalogues
- **Graphical comparison** of 2-4 laptops (animated bars, overall score, best value highlighted)
- **Robin**, the AI laptop advisor: understands Arabic (Egyptian) and English, recommends only from your real stock
- **Admin panel** (add / edit / hide / delete laptops, change prices) behind **real Google Sign-In**
- WhatsApp ordering, store address with map link, Instagram / TikTok / Facebook links
- A realistic **3D hero laptop** (WebGL / three.js): aluminium body, real keyboard layout, hinge and glass screen under studio lighting.
  The lid opens slowly, the screen lights up the keys, then the logo and store name appear
- Glass-style navy design taken from the logo

> Arabic quick start: see [`README.ar.md`](README.ar.md).

![Home](docs/screenshots/01-home-hero.jpg)

| Laptop page | Photo viewer | Excel import |
|---|---|---|
| ![](docs/screenshots/03-device-page.jpg) | ![](docs/screenshots/04-device-specs.jpg) | ![](docs/screenshots/07-admin-excel-import.jpg) |

## The catalogue that ships with the project

`seed/laptops.seed.json` holds the catalogue (918 configurations, shown as 116 model names) and
`seed/catalogue.version` names this catalogue. The photos live in the database, not in this folder.

**PostgreSQL is the only store.** The app refuses to start without `DATABASE_URL`; there is no JSON-file,
sqlite or in-memory fallback, and a normal start reads nothing from disk. The seed files are used only by a
deliberate seed run:

```bash
SEED_CATALOGUE=true npm start   # loads seed/ into the database (first start, or a changed catalogue.version)
npm run seed:photos            # loads a folder of .webp photos into the images table (see Photos)
```

**When the version string in `seed/catalogue.version` changes, the stored catalogue is replaced completely** -
the old products are deleted, so a new catalogue needs no manual clean-up. Once the database holds the
catalogue, the site is fed by PostgreSQL alone and the seed files can be deleted.

`docs/laptopy-catalogue-import.xlsx` is the same catalogue in the admin Excel template format, ready to
re-import from the admin panel.

## Quick start

Requires **Node.js 22+**.

```bash
npm install
cp .env.example .env        # then edit .env
npm run dev                 # http://localhost:3000
```

Without any keys the site already works: Robin answers with the built-in advisor and you can try the admin
panel locally with `DEV_AUTH=true` (a "Dev sign in" button appears; sign in as `ramezmilab@gmail.com`).
**Never enable `DEV_AUTH` in production** (the server refuses to start if you do).

### Turn on Google Sign-In (real admin login)

1. Open <https://console.cloud.google.com/apis/credentials> -> **Create credentials -> OAuth client ID** -> *Web application*.
2. Under **Authorized JavaScript origins** add your site (for example `https://laptopy.example.com`)
   and `http://localhost:3000` for testing.
3. Copy the **Client ID** into `.env`:
   ```
   GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
   ADMIN_EMAIL=ramezmilab@gmail.com
   ```
4. Restart. A "Sign in with Google" button appears in the header. Only the account in `ADMIN_EMAIL` sees the **Admin**
   tab and can change laptops. Everyone else (signed out or signed in with another Google account) sees no admin tab,
   and the server rejects their write requests with 401/403.

### Turn on the full AI for Robin (optional)

Put an Anthropic API key in `.env` (`ANTHROPIC_API_KEY=...`). Robin then answers anything the customer writes,
streams the reply and always uses the live stock. If the key is missing or the AI is down, Robin falls back to
the built-in rule-based advisor, so customers always get an answer. The key stays on the server.

## Your catalogue: 918 configurations from the price list

The website starts with the 918 configurations of `docs/laptopy_price_list.xlsx`, which show as 116 model names. They were
loaded by the same reader the Admin "Import from Excel" button uses, so they behave exactly like an import:

- The sheet is typed by hand (`hp840 g8`, `percision 7720`, `P5510`, `razer- 14`, `i5-8th (U)`, `nvidia 4 g`), so names and specs are
  cleaned up: **HP EliteBook 840 G8**, **Dell Precision 7720**, **Dell Precision 5510**, **Razer Blade 14**, **Core i5 8th Gen (U)**,
  **256GB SSD**, **NVIDIA 4GB**... (the rules are in `src/services/price-list.normalizer.js`, with tests).
- HP's real names were checked: the 14-inch ZBook G5 is the **ZBook 14u G5**, and from G7 it is the **ZBook Firefly 14**.
- A plain size in the `SSD | HDD` column is read as **SSD** (`256GB` -> `256GB SSD`); `HDD 500GB` -> `500GB HDD`.
- The same model with different CPU / RAM / storage is a different **variant** (each row is one variant). The device page lists
  "Other versions of this model".
- The same model and specs listed twice with a **different price** (two units from two suppliers) are both kept;
  a repeated row with the **same price** is dropped as a duplicate.
- A configuration has no battery, weight or warranty in the sheet: those fields are left out rather than invented (and never counted as zero in comparisons).
- To rebuild the starting catalogue from a newer sheet: `npm run build:seed` (writes `seed/laptops.seed.json`). It is only read
  by a deliberate seed run (`SEED_CATALOGUE=true`); after that the catalogue lives in PostgreSQL and is changed from the Admin
  panel or by an Excel import. Set `SEED_FILE=path/to/other.json` to seed from a different file.

## Adding devices from Excel (admin)

Open **Admin -> Import devices from Excel**.

1. Choose your Excel file. Your own price list works as it is (**Type, Model, CPU, RAM, SSD | HDD, GPU, Display, Price, Photo**),
   or download the template (also available as [`docs/laptopy-laptops-template.xlsx`](docs/laptopy-laptops-template.xlsx)).
2. You first get a **preview** (how many will be added / updated / skipped, and why). Nothing is saved yet.
3. Click **Import now**. Customers see the new catalogue immediately.

| Column | Required | Notes |
|--------|----------|-------|
| Model | yes | In the price-list format the **brand is detected from the model** (HP, Dell, Lenovo, Microsoft, Razer...) |
| Brand | only if there is no way to detect it | add a `Brand` column to use your own brand names |
| Price | yes | `18500`, `18,500` and `١٨٥٠٠` all work |
| CPU, RAM, Storage (`SSD | HDD`) | yes | text, e.g. `16GB`, `512GB SSD` |
| Type | no | `Laptop`, `Desktop` or `Tower` (empty = Laptop) |
| Display / Screen, GPU, Battery, Weight, Notes, Description, OS, Color, Ports, Warranty | no | shown on the device's page |
| Photo / Photos | no | photo links separated by a space: `https://` links or the site's own `/uploads/...` photos |
| Images | no | links to picture **files** (`.jpg`, `.png`, `.webp`) separated by a space; empty = keep current photos |
| In stock | no | `yes` / `no` (`نعم` / `لا`). Empty = keep as is; new devices default to yes |

- The header row can be anywhere in the first 20 rows (your sheet has a title above it). Headers may be in **English or Arabic**.
- **How a row finds its device:** if the model appears once in the file and once in the catalogue, by brand + model (so a changed CPU
  or RAM updates it); otherwise by model + CPU + RAM + storage + graphics (+ its line number when the same variant is listed twice).
  Importing the same sheet again changes nothing; changing a price in the sheet updates just that device.
- An **empty cell never erases** existing data. Rows with a problem are **skipped and listed with the row number**; the good rows are imported.
- Tick **"Also remove devices that are not in this file"** to make the website match the sheet exactly (it asks for confirmation).
- Photos can also be uploaded one by one from **Admin -> Edit and photos** (JPG, PNG or WebP, up to 5 MB, 10 per device).
  They are stored in PostgreSQL next to the catalogue rows and served from `/uploads/<name>`.

## How the admin protection works

1. The browser gets a Google **ID token** and sends it to `POST /api/auth/google`.
2. The server verifies the token with Google's library (signature, expiry, audience = your client id) and requires
   `email_verified`.
3. It sets an **HttpOnly, SameSite=Lax (Secure in production)** session cookie holding a signed JWT.
4. The admin flag is **recomputed from the e-mail on every request** (`ADMIN_EMAIL`), never stored in the token.
5. Every write route runs `requireAdmin`. Hiding the Admin tab in the browser is only cosmetic; the server is the lock.

## Project structure

```
laptopy/
├─ server.js                     # entry point: load config, start listening, graceful shutdown
├─ api/index.js                  # serverless entry (Vercel) - rewrites every request here
├─ vercel.json                   # the rewrite + the files the function must bundle
├─ package.json  .env.example  .nvmrc  .editorconfig  .gitignore
├─ config/store.json             # store name, slogan, phone, WhatsApp, address, social links
├─ seed/laptops.seed.json        # the catalogue to seed from (918 configurations)
├─ seed/catalogue.version        # bump this to re-seed from the file above
├─ scripts/
│  ├─ build-seed.mjs             # rebuilds the seed catalogue from an Excel price list (npm run build:seed)
│  ├─ seed-photos.mjs            # loads a folder of photos into the images table (npm run seed:photos)
│  └─ build-zip.mjs              # builds the deployable zip, refusing secrets and photos (npm run build:zip)
├─ shared/
│  ├─ specs.js                   # spec parsing + comparison scoring (server AND browser)
│  └─ model-name.js              # the clean model name a card shows (no CPU, RAM, GPU in the title)
├─ src/
│  ├─ app.js                     # builds the Express app (security headers, compression, middleware order, routes)
│  ├─ container.js               # composition root: creates and wires repositories/services/controllers
│  ├─ config/                    # index.js (validated environment), store.js (store.json loader)
│  ├─ routes/                    # URL -> controller mapping (index, auth, laptops, advisor, config)
│  ├─ controllers/               # HTTP layer: read request, call service, send response
│  ├─ services/                  # laptop, laptop-image, laptop-import, price-list.normalizer, advisor (Robin), local advisor, session, google-auth, stock-query
│  ├─ providers/                 # anthropic.provider.js, openai-compat.provider.js (any OpenAI-compatible free tier)
│  ├─ prompts/                   # Robin's prompts
│  ├─ repositories/              # laptop.pg.repository.js (the only store), seed-version.js
│  ├─ validators/                # zod schemas for every request body
│  ├─ middleware/                # session, auth guards, origin check (CSRF), rate limits, error handler
│  ├─ storage/                   # pg-image-storage.js: photos in the database, served from /uploads/<name>
│  └─ utils/                     # logger, HttpError helpers
├─ public/                       # the website (served as static files)
│  ├─ index.html
│  ├─ css/                       # base, layout, components, motion
│  ├─ js/
│  │  ├─ main.js                 # boot + hash router
│  │  ├─ api.js  state.js  events.js  hooks.js  data.js  auth.js  effects.js  utils.js  icons.js
│  │  ├─ views/                  # header, hero, shop, product (device page), compare, admin, visit, footer
│  │  └─ components/             # laptopCard, priceSlider, chat (Robin), laptop3d, social, laptopArt
│  ├─ vendor/laptop-scene.js     # the 3D laptop (built bundle, includes three.js)
│  └─ assets/                    # logo, favicon, laptop-poster.webp (still picture when WebGL is unavailable)
├─ assets-src/laptop-scene/      # source of the 3D laptop (edit this, then run: npm run build:scene)
├─ test/                         # node --test suites (unit + integration)
└─ docs/                         # design-system.md, the price list and the Excel templates, screenshots
```

The photos are not in this folder: 591 files, 17 MB, and the site serves them from the `images` table.
See "Photos" above for how to load a folder of them into a new database.

**Dependency direction:** `routes -> controllers -> services -> repositories/providers`. Controllers never touch files
or APIs directly; services never touch `req`/`res`. Everything is created in `container.js`, so tests can swap
storage, Google and the AI provider for fakes.

## API

| Method & path | Who | Purpose |
|---------------|-----|---------|
| `GET /api/config` | public | store info + feature flags (no secrets) |
| `GET /api/auth/me` | public | current user or `null` |
| `POST /api/auth/google` | public | exchange a Google ID token for a session |
| `POST /api/auth/logout` | public | clear the session |
| `GET /api/laptops` | public | catalogue (`?all=1` only honoured for the admin) |
| `GET /api/laptops/:id` | public | one laptop |
| `POST /api/laptops` | **admin** | add a laptop |
| `GET /api/laptops/template.xlsx` | **admin** | download the Excel template |
| `POST /api/laptops/import?dryRun=1&replace=1` | **admin** | import an `.xlsx` / `.csv` sent as the raw body (`dryRun=1` = preview only) |
| `POST /api/laptops/:id/images` | **admin** | upload one photo (raw JPG/PNG/WebP body) |
| `DELETE /api/laptops/:id/images/:index` | **admin** | remove a photo |
| `PATCH /api/laptops/:id` | **admin** | change any fields (price, stock...) |
| `DELETE /api/laptops/:id` | **admin** | delete |
| `POST /api/chat` | public, rate-limited | chat with Robin (Server-Sent Events stream) |
| `POST /api/compare` | public, rate-limited | Robin's comparison verdict for 2-4 laptops |
| `GET /healthz` | public | liveness probe |

Errors are always JSON: `{ "error": { "code", "message", "fields?" } }`.

## Security

- Strict **Content-Security-Policy** (helmet): no inline scripts, no `eval`; only Google Sign-In and Google Fonts are allowed.
- Secrets only in environment variables; `SESSION_SECRET` is mandatory in production.
- Rate limits (chat is the strictest, because it can cost money), body size limit, zod validation on every input.
- CSRF defence: SameSite cookies + `Origin` check on state-changing requests.
- Output is escaped in the browser (`esc()`); Robin's replies are escaped before the small `**bold**` formatting is applied.
- Writes to `laptops.json` are serialised and atomic (temp file + rename).

## The 3D hero laptop

The laptop is modelled entirely in code (`assets-src/laptop-scene/main.js`, three.js): rounded aluminium body, keycaps in a real
keyboard layout, speaker grills, trackpad, hinge, glass-covered screen, studio image-based lighting, light spilling from the
screen onto the keys and a soft ground shadow. The screen shows the logo and the store name (taken from `config/store.json`).

- Edit the scene, then rebuild the single file the website loads: `npm run build:scene` (output: `public/vendor/laptop-scene.js`).
- Timings are in the `T` object at the top of the file (when the lid opens, how long it takes, when the screen lights up).
- It draws only while it is on screen and the tab is visible. With *reduce motion* enabled it shows the finished laptop without movement.
- No WebGL (very old devices) or a loading error: the site shows `public/assets/laptop-poster.webp` instead.
- `/?lapt=4.5` freezes the animation at second 4.5 (used to make screenshots and the poster).

## Tests

```bash
npm test      # 69 tests: auth, admin protection, validation, persistence, Excel import, photo upload, Robin, comparison, server boot
```

The suite uses fake Google and AI providers, so it needs no internet or keys.
The front-end was also checked end-to-end in a headless Chromium (filters, slider, compare, laptop pages and photo viewer, chat, Excel import, photo upload, admin, mobile).

## Deploying

### Option A – Vercel (or any host with no permanent disk) + a free Postgres database

The laptops **and** the uploaded photos are stored in PostgreSQL, so nothing is lost on a redeploy. Uploading Excel sheets,
the admin panel, photos and Robin work exactly as before.

1. Create a free database at <https://neon.tech> (or Supabase) and copy its **connection string**
   (`postgresql://user:password@host/dbname?sslmode=require`).
2. Push the project to GitHub, then on <https://vercel.com> choose **Add New -> Project** and import the repository.
3. In **Settings -> Environment Variables** add:
   `DATABASE_URL`, `SESSION_SECRET` (`openssl rand -hex 32`), `ADMIN_EMAIL`, `GOOGLE_CLIENT_ID`,
   `NODE_ENV=production`, `TRUST_PROXY=true` (and `ANTHROPIC_API_KEY` if you want the full AI).
4. Deploy. On the first start the tables are created. If the database is empty, load the starting catalogue once with
   `SEED_CATALOGUE=true` (locally: `DATABASE_URL=... SEED_CATALOGUE=true npm start`, or add it as an environment
   variable for one deploy and remove it after). After that the database is the only source of truth (changes from
   the Admin tab or an Excel import are kept forever) and no local file is read.
5. Add the Vercel URL to the Google OAuth client's *Authorized JavaScript origins*.

Notes: Vercel limits a request body to about 4.5 MB, so keep photos and Excel files under that. To use the same database
locally, put the same `DATABASE_URL` in `.env`. To move today's local catalogue into the database, run the Excel import
in the Admin tab once (or simply start with the seed catalogue).

### Option B – any Node host (Render, Railway, Fly.io, a VPS)

- Set `NODE_ENV=production`, `SESSION_SECRET`, `GOOGLE_CLIENT_ID`, `ADMIN_EMAIL` (and `ANTHROPIC_API_KEY`).
- Set `TRUST_PROXY=true` when the platform terminates HTTPS in front of the app.
- Set `DATABASE_URL` to the same (or another) PostgreSQL database. A persistent disk is no longer needed:
  the catalogue and the photos live in the database.
- Add your production URL to the OAuth client's *Authorized JavaScript origins*.

## Changing store details

Edit `config/store.json` (name, slogan, phone, WhatsApp number with country code and no `+`, address, social links)
and restart. Laptops are managed from the Admin tab, not from files.

## Credits

- Hero laptop idea: "Animated 3D MacBook Air" by @jahed on 21st.dev (the model and animation here are written from scratch).
- 3D engine: [three.js](https://threejs.org) (MIT). Brand icons: [Simple Icons](https://simpleicons.org) (CC0).
- Accessibility and UX checklist: the ui-ux-pro-max skill (see `docs/design-system.md`).


## Free AI for Robin (Google AI Studio)

Robin works with no key at all (the built-in rule-based advisor). To let a language model answer instead, on a
free tier:

1. Get an API key from <https://aistudio.google.com/apikey>.
2. Set three environment variables:

```
AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
AI_API_KEY=<your key>
AI_MODEL=gemini-4-hydrogen
```

The base URL is Gemini's OpenAI-compatible endpoint (documented at <https://ai.google.dev/gemini-api/docs/openai>).
`AI_MODEL` is required and must be a model your key can use on the free tier - the free-tier limits per model are
listed at <https://ai.google.dev/gemini-api/docs/rate-limits> (30 requests/minute, 100,000 tokens/minute, 300
requests/day at the time of writing). If the key, the model id or the quota is wrong, Robin logs it and answers
from the rule-based advisor: the chat never breaks.

The paid Anthropic path still works: set `ANTHROPIC_API_KEY` (and optionally `ANTHROPIC_MODEL`) and it is used
instead of the free provider.

**Privacy:** on an unpaid tier the provider may use submitted content to improve its products, and human
reviewers may read it. Robin is therefore instructed never to ask for or repeat a phone number, address, email,
ID or payment details; orders and delivery details go through WhatsApp, where a person handles them.

## Photos

The catalogue photos are not part of the project folder: 591 files, 17 MB, and the running site reads them from
the `images` table anyway (`GET /uploads/<name>`). To fill a fresh database, keep the photo folder somewhere and
point the loader at it:

```bash
DATABASE_URL="postgresql://..." npm run seed:photos -- --dir "/path/to/photos"
```

It stores each file under its own name, which is what the catalogue rows already reference. Files that are
already in the database are skipped; add `--force` to overwrite them. Running it twice is safe.

