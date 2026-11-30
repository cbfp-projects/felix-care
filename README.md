# Félix Care

Barebones phone/web logger for Félix feeds (biberon) and diapers. Same household
pattern as [fridge-monitor](https://github.com/cbfp-projects/fridge-monitor):
JSON in the repo, React SPA on GitHub Pages, optional GitHub Contents write.

**Live (after first deploy):** https://cbfp-projects.github.io/felix-care/

Offline markdown mirror (mgmt): `Administration/Family/Baby/felix-care-log.md`

## App

- **Diaper** — pee / poop · time defaults to **now** (editable)
- **Biberon** — volume ml · start time defaults to **now − 30 min** (editable)
- Submit appends to `data/log.json` (or localStorage when GitHub isn’t configured)
- Recent list on the home screen; richer stats later

## Architecture

- **Read:** `data/log.json` via GitHub Contents API (or `web/public/data/log.json` locally)
- **Write:** Contents API (~1–3s) with household password · optimistic UI
- **Deploy:** push to `main` touching `web/` → GitHub Pages Action

## One-time setup (cloud sync for phones)

Without secrets, the site works but saves stay **on that device** (localStorage).
To share one log across phones (like fridge-monitor), do this once:

### 1. Create / update a fine-grained PAT

1. Open [GitHub → Settings → Developer settings → Fine-grained tokens](https://github.com/settings/personal-access-tokens)
2. **Generate new token** (or edit the one already used for fridge-monitor)
3. **Resource owner:** `cbfp-projects`
4. **Repository access:** Only select repositories → include **`felix-care`**
   (you can also keep `fridge-monitor` on the same token)
5. **Permissions → Repository permissions → Contents:** **Read and write**
6. Generate and **copy the token** (`github_pat_…`) — you won’t see it again

### 2. Add repo secrets on felix-care

1. Open https://github.com/cbfp-projects/felix-care/settings/secrets/actions
2. **New repository secret** → name `CONTENTS_WRITE_TOKEN` → paste the PAT
3. **New repository secret** → name `HOUSEHOLD_SECRET` → choose a short household
   password (same value as fridge-monitor is fine; the app asks for it on save)

### 3. Redeploy so the live site embeds the secrets

1. https://github.com/cbfp-projects/felix-care/actions → **Deploy to GitHub Pages**
2. **Run workflow** → branch `main` → Run
3. Wait until green

### 4. Confirm on your phone

1. Open https://cbfp-projects.github.io/felix-care/ (hard-refresh / clear site data if the old bundle was cached)
2. Header should say **household sync** (not “this device only”)
3. Tap Diaper or Biberon → enter the household password → Submit
4. On the other phone, refresh — the new entry should appear

**Note:** The PAT is baked into the public Pages JS (same tradeoff as fridge-monitor).
Keep it fine-grained to **Contents** on these household repos only; rotate if needed.

## Local development

```bash
cd web
npm install
npm run dev
```

Without env vars the app uses local mock JSON + **localStorage** for saves.

To hit GitHub from localhost, `web/.env.local`:

```bash
VITE_REPO_OWNER=cbfp-projects
VITE_REPO_NAME=felix-care
VITE_DEFAULT_BRANCH=main
VITE_CONTENTS_TOKEN=ghp_...
VITE_HOUSEHOLD_SECRET=....
```
