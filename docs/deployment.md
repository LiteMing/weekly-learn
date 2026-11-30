# Deployment

## Local

`npm run dev` starts the Vite frontend and local API. The development database is isolated from production and seeded with synthetic sample accounts and content.

Set local values in the ignored `.dev.vars` file. Start from `.dev.vars.example`, then provide a private teacher password. Do not commit secrets or copy production records into a development database.

## VPS

Build the self-hosted release with `npm run build:vps`. The resulting `artifacts/vps-release/` contains the frontend, bundled Node server, migrations, and sample content. Configure `DATABASE_PATH`, `RELEASE_ROOT`, `PUBLIC_ORIGIN`, `PORT`, and `TEACHER_PASSWORD` through the service manager. Keep the SQLite database, environment file, account imports, backups, and logs outside the release directory.

Apply migrations with the release server's `--init` mode before switching traffic to the new version. Back up the database first. Keep the previous release available for rollback. The server listens on loopback by default and should sit behind a reverse proxy configured for the deployment environment.

## Cloudflare

The application also supports Cloudflare Pages Functions and D1. Set the D1 binding and apply the migrations before deployment. Configure `TEACHER_PASSWORD` and, when needed, model credentials as platform secrets. Set the non-secret model endpoint and model name in the deployment environment.

## AI integration

The model client expects an HTTPS OpenAI-compatible `POST /chat/completions` endpoint with JSON-object responses. AI remains disabled until the API key, base URL, and model identifier are all configured. Model use, data processing, spending limits, and applicable education requirements should be reviewed for each deployment.
