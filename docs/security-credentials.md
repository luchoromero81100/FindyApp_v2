# Security: credentials and service-account files

This document covers how Findy must handle Firebase Admin credentials, GCP
service-account JSON files, and any other secret material. **Read this before
running anything in production or onboarding a new tenant.**

## TL;DR

- Service-account JSON files must never be committed to git.
- In Cloud Run, prefer **Application Default Credentials (ADC)** via the runtime
  service account — no JSON file required.
- For local development, you may keep a service-account file outside the repo
  (e.g. `~/.config/findy/firebase-service-account.json`) and point
  `FIREBASE_SERVICE_ACCOUNT_PATH` at it.
- For Cloud Run when ADC is not enough, use `FIREBASE_SERVICE_ACCOUNT_JSON` set
  via Secret Manager → env var.
- Tenant integration secrets (Quanam password, Supabase keys) live in Secret
  Manager and are referenced by name from `client_integrations.config_json`.

## Why this matters

Service-account JSON files grant the bearer the ability to mint Firebase ID
tokens for any user, sign as your project, and access your Cloud SQL/Storage
resources. A leaked file is equivalent to a full project takeover.

## Allowed credential sources for the backend

The `auth.js` middleware initializes `firebase-admin` using the first source it
finds, in this order:

1. **`FIREBASE_SERVICE_ACCOUNT_JSON`** — full JSON content as a string. Use this
   on Cloud Run when wiring the credential through Secret Manager.
2. **`FIREBASE_SERVICE_ACCOUNT_PATH`** — path to a JSON file on disk. Local dev
   only. The path **must be outside the repository** (the auth middleware logs
   a warning if it isn't).
3. **Application Default Credentials** — used when neither of the above is set.
   This is the recommended Cloud Run setup: assign the Firebase Admin role to
   the runtime service account and remove the JSON entirely.

## What to do if a service-account file was ever committed

Even if the file is now in `.gitignore`, a previous commit can still expose the
key in the git history.

1. **Rotate the key immediately.**
   - Firebase Console → Project Settings → Service Accounts → Generate new
     private key. Update `FIREBASE_SERVICE_ACCOUNT_JSON` in Secret Manager.
   - GCP Console → IAM → Service Accounts → delete the old key.
2. **Verify history.** Run:
   ```bash
   git log -p --all -- firebase-service-account.json
   git log -p --all -- '*service-account*.json'
   ```
   If anything shows up, treat the credential as compromised.
3. **Optional, but ideal:** scrub the file from history with
   `git filter-repo` and force-push. Note that anyone who already cloned the
   repo retains the old credential, which is why rotation in step 1 is
   non-negotiable.
4. **Audit access logs.** Firebase Auth and IAM both keep credential-usage
   logs; check for unfamiliar IPs or token issuance during the exposure
   window.

## Tenant integration secrets

Per-tenant secrets (Quanam password, Supabase anon key, etc.) follow a
different rule:

- They are referenced **by name** in `client_integrations.config_json`
  (`passwordSecret: "la-isla-quanam-password"`).
- The actual values live in **Google Cloud Secret Manager** when
  `USE_SECRET_MANAGER=true`.
- For local dev (`USE_SECRET_MANAGER=false`), the same names map to env vars
  (`la-isla-quanam-password` → `LA_ISLA_QUANAM_PASSWORD`).
- The DB never stores raw secret values, only the secret-name pointer.

See `backend/src/services/SecretService.js` for the resolution code.

## Logging discipline

- The logger never prints secret values. If you add new logs, do not log
  `config.password`, `config.anonKey`, or any field whose name contains
  `Secret`.
- Stack traces from upstream HTTP calls may include URLs with credentials in
  query strings — avoid putting credentials in URLs.

## Future work

- Add a CI lint step that fails the build on any file matching
  `*service-account*.json` or `firebase-adminsdk-*.json`.
- Consider Workload Identity Federation for Cloud Run → Secret Manager so the
  Cloud Run service account doesn't need long-lived keys at all.
