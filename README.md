# Vendor Onboarding Automation (Zamp PS-2)

A live, runnable pipeline that takes a vendor submission (form + documents) and returns
approved / pending / rejected with visible reasoning and a drafted vendor email.

> Work in progress: milestone 1 (scaffold) is done. Full docs arrive in milestone 6.

## Structure
- `server/` Express + TypeScript API; also serves the built React app from `server/public`.
- `client/` React + Vite + Tailwind. `vite build` writes straight into `server/public`.
- `samples/` sample documents and generator (milestone 4).
- `supabase/schema.sql` database schema (milestone 2).

## Run locally
```bash
npm install
cp .env.example .env   # fill in keys
npm run dev            # Express on :3000, Vite on :5173 (proxies /api)
```
Production-style: `npm run build && npm start`, then open http://localhost:3000.

## Deploy (Render, free tier)
- Build command: `npm install --include=dev && npm run build`
- Start command: `npm start`
- Health check: `/health`
- Set the env vars from `.env.example` in the Render dashboard (or use `render.yaml`).

## Decisions
- npm workspaces (`server`, `client`) so a single root `npm install` installs both.
- Node 22 LTS (`.node-version`): the spec says Node 20, but Node 20 reached end-of-life in
  April 2026 and Vite 8 needs >= 20.19. The code uses nothing Node-22-specific.
