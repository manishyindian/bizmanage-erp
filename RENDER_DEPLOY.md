# Render demo deployment

The live deployment is the `bizmanage-erp-demo` Docker web service in Oregon,
connected to the existing `bizmanage-db` PostgreSQL database in the same
region. The Blueprint in `render.yaml` configures only the web service; it does
not create a second database.

## Existing service

The service auto-deploys from `main` when a commit is pushed. Its public URL is
`https://bizmanage-erp-demo.onrender.com`.

If recreating the web service with the Blueprint, set `DATABASE_URL` to the
internal connection URL of the existing `bizmanage-db` database. Do not add a
new database resource. Keep the service in Oregon so it can connect over
Render's private network.

Render generates `SESSION_SECRET` and `ADMIN_PASSWORD`; the login username is
`admin`. To retrieve the generated password, open the service's **Environment**
settings in Render and reveal `ADMIN_PASSWORD`. Do not put secrets in Git or
share them in chat.

The Dockerfile builds the frontend with Node.js and runs the API with Python.
The React app and API share one origin, so the existing HttpOnly session cookie
does not require cross-origin settings.

Render generates `SESSION_SECRET` automatically. The application creates the
admin account only when the database has no admin, and only seeds synthetic
sample records when demo mode is enabled and the business tables are empty.

## Free-plan limitations

- The web service sleeps after about 15 minutes without traffic; the first
  request after that can take a while to respond.
- The existing free PostgreSQL database expires on January 9, 2027 unless it
  is upgraded. Free databases are suitable for a short presentation demo, not
  durable business data.
- The free service has no persistent disk. Automatic scheduled file backups
  are intentionally disabled for this deployment; use **Download JSON Backup**
  in the app and save the file somewhere safe if you need a copy.
- Do not enter real customer, employee, payment, or company data in this public
  demo. It is populated with fictional sample records.

To keep the app and database beyond the free-plan limits, upgrade the Render
service/database and add persistent backup storage before using it for ongoing
presentations or real data.
