# Healora — Backend API

REST API for **Healora**, a clinic management system and patient portal (*Your care, one login away*).
It covers patient accounts, doctor schedules, appointment booking, consultations, e-prescriptions,
lab orders and results, notifications, admin reports, and the audit log.

The frontend lives in a separate repo: [frontend-healora-system](../frontend-healora-system/README.md).
Only the **database** runs in Docker; the API and the web app run directly with Node.js.

## Tech stack

| Layer      | Technology |
|------------|------------|
| Runtime    | Node.js 20+ |
| Framework  | NestJS 10 (TypeScript) |
| ORM        | Prisma 5 |
| Database   | PostgreSQL 16 (Docker locally) |
| Auth       | JWT access and refresh tokens (refresh rotation), bcrypt, one-time codes for verification and 2FA, role-based access |
| Scheduling | `@nestjs/schedule` (appointment reminders every 5 minutes) |
| Messaging  | Nodemailer (SMTP) and Semaphore SMS; both fall back to the console in development |
| API docs   | Swagger at `/api/docs` (not in production) |
| Security   | Helmet, rate limiting, DTO validation, AES-256-GCM encryption of uploaded files, audit log |

---

## Requirements

| Tool | Version | Check with | Download |
|------|---------|------------|----------|
| Node.js | **20 or newer** (LTS recommended) | `node -v` | https://nodejs.org |
| npm | 10+ (comes with Node.js) | `npm -v` | — |
| Docker Desktop | Latest, with Docker Compose v2 | `docker compose version` | https://www.docker.com/products/docker-desktop |
| Git | Any recent version | `git --version` | https://git-scm.com |

On Windows, Docker Desktop needs **WSL 2** turned on. The Docker Desktop installer offers to set it up.

Free ports: **5433** (PostgreSQL in Docker) and **4000** (API).

> The database uses host port **5433**, not 5432, so it doesn't clash with a PostgreSQL installed directly on your computer.

---

## Installation

### 1. Clone and enter the project

```powershell
git clone https://github.com/teamsugalcode-rgb/backend-healora-system.git
cd backend-healora-system
```

### 2. Create your environment file

```powershell
Copy-Item .env.example .env      # PowerShell
# cp .env.example .env           # macOS / Linux / Git Bash
```

The defaults already match the local Docker database. For local development you don't need to change anything.

### 3. Start the database

Start **Docker Desktop** first, then:

```powershell
npm run db:up                    # same as: docker compose up -d
docker compose ps                # wait until STATUS shows "healthy"
```

This starts PostgreSQL 16 in a container named `healora-postgres`. Data is kept in the Docker volume `healora_pgdata`, so it survives restarts.

| Setting  | Value |
|----------|-------|
| Host     | `localhost` |
| Port     | `5433` |
| Database | `healora` |
| User     | `healora` |
| Password | `healora_dev_password` |

Connect with any client (pgAdmin, DBeaver, TablePlus) or from the command line:

```powershell
docker exec -it healora-postgres psql -U healora -d healora
```

### 4. Install dependencies

```powershell
npm install
```

This also generates the Prisma client.

### 5. Create the tables and load demo data

```powershell
npm run prisma:push              # create or sync tables from prisma/schema.prisma
npm run prisma:seed              # admin, demo staff, doctors and schedules, a demo patient, lab test catalog
```

The seed can run again safely. It updates the demo accounts instead of duplicating them.

### 6. Run the API

```powershell
npm run start:dev                # http://localhost:4000, restarts on file changes
```

- API base: http://localhost:4000/api
- Swagger docs: http://localhost:4000/api/docs
- Health check: http://localhost:4000/api/health (shows `"database":"up"` when connected)

Then start the frontend (see its README) and open http://localhost:3000.

---

## Demo accounts

Created by `npm run prisma:seed`. **For local development only. Change or remove them anywhere else.**

| Role | Email | Password | Notes |
|------|-------|----------|-------|
| Admin | admin@healora.local | `Admin@12345` | 2FA required |
| Doctor | dr.santos@healora.local | `Healora@12345` | Internal Medicine, Mon–Fri 08:00–17:00. 2FA required |
| Doctor | dr.reyes@healora.local | `Healora@12345` | Pediatrics. 2FA required |
| Doctor | dr.cruz@healora.local | `Healora@12345` | OB-GYN. 2FA required |
| Receptionist | reception@healora.local | `Healora@12345` | |
| Nurse | nurse@healora.local | `Healora@12345` | |
| Lab staff | lab@healora.local | `Healora@12345` | |
| Patient | patient@healora.local | `Healora@12345` | Juan Dela Cruz, penicillin allergy on file |

You can sign in with an email or a mobile number.

### Where are the one-time codes?

When SMTP and SMS aren't set up (the default), emails and texts are **printed in the API terminal**, not sent.
Look for lines like:

```
[Mail] [DEV EMAIL] to=admin@healora.local | Healora: sign-in code | Your Healora sign-in code is 482913.
[Sms] [DEV SMS] to=09171234567 | ...
```

You need these codes to:
- sign in as a doctor or admin (2FA)
- verify a newly registered patient account
- reset a password

To skip 2FA while testing locally, set `TWO_FACTOR_ENFORCED=false` in `.env` and restart the API.

---

## Features

| Area | What's included |
|------|-----------------|
| Accounts and security | Patient self-registration with consent and email/SMS verification. Login with email or mobile. Lockout after 5 failed attempts. Password reset by code. 2FA for doctors and admins. Inactivity timeout (15 min staff, 30 min patients). Refresh token rotation. |
| Patients | Clinic patient IDs (`HL-000001`). Front desk registers walk-ins. Duplicate detection and linking of a portal account to an existing record. Allergies, conditions and medications, with doctor verification. Data export and privacy requests (RA 10173). |
| Doctors and schedules | Weekly hours, slot length, and breaks. Blocked dates notify affected patients and the front desk. Public availability lookup. |
| Appointments | Online booking with double-booking protection at the database level. Rescheduling and cancellation with a cutoff. Walk-ins. Check-in with queue numbers. No-shows, and a confirmation requirement after repeated no-shows. Reminders by email and SMS. Calendar (.ics) file. |
| Consultations | Vitals with automatic BMI. Notes, diagnosis and plan. Internal notes hidden from nurses. Changes after completion need a reason and keep history. |
| Prescriptions | Allergy conflict warning. Controlled-drug rules (S2 license). Reference code and public QR verification that shows no medical details. Status changes. |
| Laboratory | Orders from the visit. Worklist by status. Structured results with automatic high/low flags. Encrypted PDF/image uploads. Doctor review and release. Sensitive tests can be released for in-clinic discussion only. Auto-release for routine tests. Trends. |
| Notifications | In-app, email and SMS. Messages never include diagnoses or results. |
| Admin | Users (staff and doctors), clinic settings, lab test catalog, reports (appointments, no-show rate, volume, lab turnaround, revenue), privacy requests, audit log. |

Not in this release: billing and payments, prescription refill requests, waitlist, guardian/dependent accounts, and lab machine (HL7) import.

---

## Environment variables

| Variable | Description | Local default |
|----------|-------------|---------------|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Credentials Docker uses to create the database | `healora` / `healora_dev_password` / `healora` |
| `POSTGRES_PORT` | Host port for PostgreSQL | `5433` |
| `DATABASE_URL` | Prisma runtime connection string | local Docker DB |
| `DIRECT_URL` | Prisma connection for migrate / db push | same as `DATABASE_URL` |
| `PORT` | API port | `4000` |
| `CORS_ORIGINS` | Allowed frontend origin(s), comma-separated | `http://localhost:3000` |
| `APP_URL` | Frontend URL used in emails and prescription QR codes | `http://localhost:3000` |
| `TZ_DISPLAY` | Clinic time zone (dates are stored in UTC) | `Asia/Manila` |
| `JWT_ACCESS_SECRET` / `JWT_ACCESS_EXPIRES_IN` | Access token secret and lifetime | dev value / `15m` |
| `JWT_REFRESH_SECRET` / `JWT_REFRESH_EXPIRES_IN` | Refresh token secret and lifetime | dev value / `7d` |
| `SESSION_TIMEOUT_STAFF_MIN` / `SESSION_TIMEOUT_PATIENT_MIN` | Inactivity timeout in minutes | `15` / `30` |
| `LOGIN_MAX_ATTEMPTS` | Failed logins before the account locks | `5` |
| `TWO_FACTOR_ENFORCED` | Require 2FA for doctors and admins | `true` |
| `UPLOAD_DIR` / `UPLOAD_MAX_MB` | Where uploaded lab reports are stored, and the size limit | `./uploads` / `10` |
| `FILE_ENCRYPTION_KEY` | 64 hex characters (32 bytes) for encrypting uploads | empty: derived from the JWT secret (dev only) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | Outgoing email | empty: printed to the console |
| `SMS_PROVIDER`, `SMS_API_KEY`, `SMS_SENDER_NAME` | SMS through `semaphore` (semaphore.co) | empty: printed to the console |

Outside local development:
- Use strong, unique JWT secrets and database passwords.
- Set `FILE_ENCRYPTION_KEY`. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Don't change it after files are stored, or they can't be decrypted.
- Never commit `.env`.

---

## Useful commands

```powershell
# Database (Docker)
npm run db:up                    # start
npm run db:down                  # stop, keep data
docker compose logs -f postgres  # follow logs
docker compose down -v           # remove the container AND all data (fresh start)

# App
npm run start:dev                # dev server with watch mode
npm run typecheck                # TypeScript check
npm run build                    # compile to dist/
npm run start:prod               # run the compiled build
npm run format                   # prettier

# Prisma
npm run prisma:push              # sync the schema to the database
npm run prisma:seed              # load demo data
npm run prisma:studio            # browse data at http://localhost:5555
npm run prisma:migrate           # create a migration (dev)
npm run prisma:migrate:deploy    # apply migrations (prod)
```

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `docker: command not found` | Install Docker Desktop and make sure it's running, then open a new terminal. |
| `P1010: User healora was denied access` or `password authentication failed` | You're probably connecting to a different PostgreSQL on port 5432. Check that `DATABASE_URL` uses port **5433**. If the Docker volume was created with other credentials, run `docker compose down -v` (this **deletes local data**), then `npm run db:up`. |
| `port 5433 is already allocated` | Choose another port. Set `POSTGRES_PORT` in `.env` and use the same port in `DATABASE_URL` and `DIRECT_URL`, then run `npm run db:up` again. |
| `P1001: Can't reach database server` | The container isn't running or isn't healthy yet. Check `docker compose ps`. |
| `Cannot find module ... bcrypt_lib.node` | The native module wasn't built. Run `npm rebuild bcrypt`. |
| Login gives "Too many attempts" | The rate limit is 10 logins per minute. Wait a minute. |
| Account locked | Reset the password with "Forgot password", or have an admin unlock it under **Users**. |
| No verification or 2FA code arrives | Without SMTP/SMS settings, codes are printed in the API terminal. |
