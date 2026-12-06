# KhmerCraft

Multi-vendor marketplace for Cambodian stores.

- `apps/web` — Angular app: marketplace, seller portal (`/seller/...`) and admin (`/admin/...`)
- `apps/api` — Express + MongoDB API (see `apps/api/README.md`)

## Run it locally

You need Node.js 20+ and a MongoDB (local install or your own free Atlas cluster).

```bash
npm install
cd apps/api && npm install && cp .env.example .env.local && cd ../..
cd apps/web && npm install && cd ../..
```

Open `apps/api/.env.local` and set at least:

- `MONGODB_URI` — your own database
- `JWT_SECRET` — any random string of 32+ characters (`openssl rand -hex 32`)

Then, from the project root:

```bash
npm run dev
```

- Marketplace: http://localhost:4200
- API: http://localhost:3001

Email, Google/Telegram sign-in and ABA PayWay are optional — leave their
settings empty and the rest of the app still works. To test payments, register
your own sandbox account at sandbox.payway.com.kh and fill in `PAYWAY_*`.
