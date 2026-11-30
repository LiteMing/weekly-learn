# Self-hosting on a VPS

The VPS adapter uses Node.js 22.12+ and SQLite. `npm run build:vps` creates a release directory that can be copied to a Linux server without installing the development dependencies there.

## Runtime layout

- Run the service as a dedicated, unprivileged operating-system user.
- Bind the Node server to loopback and proxy public HTTPS traffic through a reverse proxy.
- Store the database, environment file, backups, and logs outside the release directory.
- Configure the reverse proxy to forward only the intended application routes and to set trusted client-address headers.
- Keep secrets in the service manager's protected environment file, never in Git or the release archive.

## Release procedure

1. Run `npm test`, `npm run build:vps`, and the relevant browser tests locally.
2. Create and verify a SQLite backup while the service is running.
3. Upload the release to a new versioned directory.
4. Stop the service, apply migrations with that release's `server.mjs --init`, then switch the current-release link.
5. Restart the service and check the health endpoint, static pages, authenticated routes, and database integrity.
6. Keep the previous release and database backup available until the new release is verified.

Example initialization, with paths supplied by the operator:

```sh
DATABASE_PATH=/var/lib/weekly-learn/app.sqlite \
RELEASE_ROOT=/opt/weekly-learn/releases/release-id \
node /opt/weekly-learn/releases/release-id/server.mjs --init
```

The service must receive a private `TEACHER_PASSWORD` and an explicit public origin. Do not import real accounts or student learning records into local fixtures. Use a separate, explicitly authorized test database for production verification.
