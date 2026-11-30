# 每周自检

A mobile-first weekly English self-check and practice platform for middle-school learners. The app combines weekly assignments, vocabulary cards, an unlimited practice ladder, learning columns, and a class-scoped teacher dashboard.

The repository contains sample curriculum and synthetic test fixtures. It does not contain production databases, student rosters, names, credentials, or deployment snapshots. Class identifiers are supplied by each installation and are not tied to a particular school.

## Local development

Requirements are Node.js 22.12+ and npm.

```powershell
npm ci
npm run dev
```

Open `http://127.0.0.1:5174`. Local initialization creates an isolated development database and synthetic demo accounts. Production accounts and class assignments must be configured separately. Never copy a production database or roster into this repository.

## Validation

```powershell
npm test
npm run build
npm run test:e2e
```

VPS packaging is available with `npm run build:vps`. Deployment configuration and credentials must be supplied by the operator. `.dev.vars` is ignored by Git.

## Architecture

- `src/` contains the React application and mobile-first learning flows.
- `server/` contains API handlers shared by the local/VPS adapter and Cloudflare Functions.
- `shared/` contains content schemas, learning rules, and score calculations.
- `content/` contains sample learning content, not student data.
- `migrations/` contains the SQLite/D1 schema history.

See `docs/architecture.md`, `docs/content-authoring.md`, and `docs/deployment.md` for implementation details.
