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

## One-time setup

1. Repo: **https://github.com/cbfp-projects/felix-care** (Pages → Actions)
2. Secrets (same idea as fridge-monitor; can reuse values):

   | Secret | Description |
   |--------|-------------|
   | `HOUSEHOLD_SECRET` | Household password |
   | `CONTENTS_WRITE_TOKEN` | Fine-grained PAT · **Contents: Read and write** on this repo |

3. Deploy workflow once, open the site, enter password on first save.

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
