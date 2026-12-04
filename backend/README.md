# Backend

This implementation is for NodeJS based on [Express](https://expressjs.com/) and [MongoDB](https://www.mongodb.com/) and uses [mongoose](https://mongoosejs.com/) as the ODM.

## Requirements

- Node.js **18 or newer** (tested with Node 20 and 22). Check with `node -v`.
- No C++ build tools are needed. Passwords are hashed with `bcryptjs` (the bcrypt algorithm in plain JavaScript). The native `bcrypt` package failed to install on Windows with Node 22, so we replaced it.
- A MongoDB database. We use a free **MongoDB Atlas** cluster so the grader can reach it remotely. The connection string is already in the committed `backend/.env`.

## Project setup

From the `backend` folder:

    npm install

## Environment variables

The backend reads `backend/.env`, which is committed to the repo for grading (normally you'd never commit this file). The server checks these when it starts and refuses to start if one is missing or invalid.

| Variable | What it does |
| --- | --- |
| `MONGO_URL` | MongoDB connection string (our Atlas cluster and the `team13` database). |
| `PORT` | Port the API listens on. `3000` matches the frontend's `VITE_ROOT_API`. |
| `ORG_ID` | The `_id` of this instance's organization. `db:init` creates it. Only users of this organization can log in, and `GET /org` returns its name for the header. |
| `JWT_SECRET` | Secret used to sign and check login tokens. Course-project only. |
| `CORS_ORIGIN` | The frontend address(es) allowed to call the API, separated by commas, each exact with no trailing slash. Ours allows the dev server (`http://localhost:5173`) and the production preview (`http://localhost:4173`). |
| `SEED_VIEWER_USERNAME` / `SEED_VIEWER_PASSWORD` | The viewer account `db:init` creates (`user` / `user`). |
| `SEED_EDITOR_USERNAME` / `SEED_EDITOR_PASSWORD` | The editor account `db:init` creates (`admin` / `admin`). |

## Initialize the database (D1)

    npm run db:init

This replaces the old manual collection setup and the `create_hash.js` utility. It:

1. Checks `.env` first and stops with a list of problems (exit code 1) if anything is missing or malformed.
2. Creates the organization whose `_id` is `ORG_ID` ("Community Health Center").
3. Creates the `user` (viewer) and `admin` (editor) accounts. Passwords are hashed with bcrypt; no plaintext password is ever stored.
4. Adds sample services, clients and events, including event registrations.
5. Adds a second **test organization** ("Other Test Org") with one client, event and service. It exists only so organization isolation can be tested (see below).
6. Creates the indexes the app depends on (unique `username`, org lookups).
7. Prints a summary of what it created or found.

It's safe to run more than once. Every sample record has a fixed `_id` and users are matched by username, so a second run reports `exists` instead of creating duplicates. It **never deletes** data and won't overwrite sample records you edited in the app. The only thing it refreshes is the demo accounts' passwords, so `admin` / `admin` and `user` / `user` always work.

## Run the backend

    npm start

You should see `API server started`. Check it with:

    http://localhost:3000/health   ->  { "status": "ok", "db": "connected" }

If it prints `Unable to start API; check database configuration`, a value in `backend/.env` is missing or wrong, or the database can't be reached.

(`npm run dev` does the same with auto-restart, but needs `nodemon` installed globally: `npm install -g nodemon`.)

## Run the tests

    npm test

Runs the automated tests in `backend/test/` with Node's built-in test runner (no database needed). They cover the error format and `/health` (B2), the viewer/editor rules and organization isolation (S1), and the registration rules (B1).

## Security rules (S1)

`auth/authMiddleWare.js` has two middleware functions:

- `requireAuth`: rejects with **401** if there's no valid JWT (or it has no organization).
- `requireRole('editor')`: rejects with **403** if the logged-in user isn't an editor.

| Operation | Requires |
| --- | --- |
| Read clients, events, services | `requireAuth` |
| Create, update, delete, register, deregister | `requireAuth` + `requireRole('editor')` |
| `POST /users/login`, `GET /org`, `GET /health` | nothing (public) |

**Organization isolation:** the login token holds the user's `orgId`. Every client, event and service query goes through the shared helper `withOrg(filter, req)` in `utils/organization.js`, which adds the organization from the token to the filter. The organization never comes from the request body or URL, and request bodies are limited to known fields. Asking for another organization's record returns **404**, as if it didn't exist.

**How to check it:** `db:init` creates a client in the test organization with id `6750000000000000000000b3`. Logged in as `admin`, `GET /clients/id/6750000000000000000000b3` returns `404 { "error": "Client not found" }`, and it never appears in any list. In the app, open `/clientdetails/6750000000000000000000b3`.

Also:
- CORS only allows the origins in `CORS_ORIGIN`. Other browser origins get `403`.
- A failed login always returns `401 { "error": "Invalid username or password" }`, whether the username exists or not.
- Login tokens expire after 1 day.

## Event registration (B1)

`PUT /events/register?event=<eventId>&client=<clientId>` and `PUT /events/deregister?event=<eventId>&client=<clientId>`. Editors only.

| Situation | Response |
| --- | --- |
| Client or event missing, or in another organization | `404 { "error": "..." }` |
| First successful register / deregister | `200 { "eventId": "...", "clientId": "..." }` |
| Already registered | `200 { "message": "Already registered" }` (no duplicate) |
| Deregister someone who isn't registered | `200 { "message": "Not registered" }` |

The duplicate check happens inside a single database update, so even several clicks at once can only add a client once.

## Errors and health check (B2)

`middleware/errors.js` holds one error handler, registered after all routes in `app.js`. Every error comes back as:

```json
{ "error": "Human readable message" }
```

| Error | Status |
| --- | --- |
| Invalid data, invalid id, invalid JSON, bad search type, delete blocked (client registered for events, event has attendees, service used by events) | 400 |
| Not logged in / bad or expired token / wrong login | 401 |
| Viewer trying to change data, browser origin not allowed | 403 |
| Record not found (or in another organization), unknown route | 404 |
| Anything unexpected | 500 `{ "error": "Internal server error" }` |

Stack traces, raw Mongo errors, tokens and connection strings are never sent in a response or logged.

`GET /health` needs no login and returns `{ "status": "ok", "db": "connected" }` (or `"disconnected"`).

## API endpoints

| Method | Path | Access |
| --- | --- | --- |
| POST | `/users/login` | public |
| GET | `/org`, `/health` | public |
| GET | `/clients`, `/clients/id/:id`, `/clients/search`, `/clients/byzip` | logged in |
| POST / PUT / DELETE | `/clients`, `/clients/update/:id`, `/clients/:id` | editor |
| GET | `/events`, `/events/id/:id`, `/events/search`, `/events/attendance`, `/events/client/:id`, `/events/client/:id/not-registered`, `/events/attendees/:id`, `/events/service/:id` | logged in |
| POST / PUT / DELETE | `/events`, `/events/update/:id`, `/events/register`, `/events/deregister`, `/events/:id` | editor |
| GET | `/services`, `/services/id/:id`, `/services/search` | logged in |
| POST / PUT / DELETE | `/services`, `/services/update/:id`, `/services/:id` | editor |