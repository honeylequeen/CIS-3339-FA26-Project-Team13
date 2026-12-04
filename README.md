# Data Platform Project Setup

This project has been developed over time by students in the CIS 4339 course, and was extended by Team 13 in CIS 3339 (Fall 2026).

The current iteration is based on development done by:
* Jeremy Griffith and Edwin Charly in Spring of 2023
* Elliot Farmer Garcia, Agatha	Molski and Chris Blanco in Fall of 2022.

It's a MEVN app (MongoDB, Express, Vue 3, Node) that lets community health workers manage clients, events and services for their organization.

## Requirements

- Node.js **18 or newer** (tested with Node 20 and 22). Check with `node -v`.
- npm (comes with Node.js)
- Internet access. The database is a MongoDB Atlas cluster, and its connection string is in the committed `backend/.env`. Nothing needs to be installed for MongoDB.

## How to deploy and run (from a fresh clone)

Open two terminals in the project folder.

**Terminal 1: backend**

```
cd backend
npm install
npm run db:init     # creates the org, demo accounts and sample data (safe to re-run)
npm start           # API at http://localhost:3000
```

Check http://localhost:3000/health. It should show `{"status":"ok","db":"connected"}`. Optional: `npm test` runs the backend's automated tests.

**Terminal 2: frontend (production build)**

```
cd frontend
npm install
npm run build       # creates frontend/dist, must finish with no errors
npm run serve       # serves the production build at http://localhost:4173
```

Open http://localhost:4173 and log in with one of the demo accounts below.

For development with hot reload, use `npm run dev` in `frontend` instead (http://localhost:5173).

## Demo accounts

All lowercase:

| Role | Username | Password | Can do |
| --- | --- | --- | --- |
| Editor | `admin` | `admin` | Everything: view, create, update, delete, register/deregister clients for events |
| Viewer | `user` | `user` | View only. Edit pages are hidden, and the backend answers 403 to any change |

## Environment files (committed for grading)

Normally `.env` files are never committed. For this course the instructor requires them so grading is reproducible. These credentials are for this course project only, and the database user only has access to this project's database. **They should be rotated or deleted after grading.**

**`backend/.env`**

| Variable | What it does |
| --- | --- |
| `MONGO_URL` | Connection string for our MongoDB Atlas database |
| `PORT` | Port the backend listens on (`3000`) |
| `ORG_ID` | `_id` of the organization this backend serves (created by `db:init`) |
| `JWT_SECRET` | Secret used to sign login tokens |
| `CORS_ORIGIN` | Frontend address(es) allowed to call the API, comma separated: `http://localhost:5173,http://localhost:4173` |
| `SEED_VIEWER_USERNAME` / `SEED_VIEWER_PASSWORD` | Viewer account created by `db:init` (`user` / `user`) |
| `SEED_EDITOR_USERNAME` / `SEED_EDITOR_PASSWORD` | Editor account created by `db:init` (`admin` / `admin`) |

**`frontend/.env`**

| Variable | What it does |
| --- | --- |
| `VITE_ROOT_API` | Backend URL the frontend calls (`http://localhost:3000`). It's baked in when `npm run build` runs, so rebuild after changing it. |

## Database (MongoDB Atlas)

The database runs on a free MongoDB Atlas (M0) cluster, so it can be reached remotely from any computer:

- **Network access** allows `0.0.0.0/0`, so the grader's computer can connect.
- A dedicated database user is used only for this project.
- `npm run db:init` (in `backend`) creates everything the app needs. A grader never has to open MongoDB directly. See `backend/README.md` for exactly what it creates.

To use a different database, put its connection string in `MONGO_URL` and run `npm run db:init` again.

## Testing the security rules

- **Viewer denied:** log in as `user`. Edit buttons are hidden, and typing `/clientform` redirects to the dashboard. Calling the API directly with the viewer's token also fails, for example `DELETE http://localhost:3000/clients/<id>` with header `Authorization: Bearer <viewer token>` returns `403`.
- **Organization isolation:** `db:init` also creates a second "Other Test Org" with its own client, event and service. Log in as `admin` and open http://localhost:4173/clientdetails/6750000000000000000000b3. That client belongs to the test org, so the backend answers `404` and the page shows "Client not found". It also never appears in the client list. The same happens with the API: `GET http://localhost:3000/clients/id/6750000000000000000000b3` with the admin's token returns `404`.
- **Registration rules:** registering a client for the same event twice shows "Already registered" and creates no duplicate.

Full details of the rules, error codes and every endpoint are in `backend/README.md`.

## Deploying online (optional)

We run and demo the project locally with the production build (`npm run build` + `npm run serve`). To host it online:

1. **Database:** already online (Atlas). Nothing to do.
2. **Backend** (e.g. Render, Web Service): root directory `backend`, build command `npm install`, start command `npm start`. Add every variable from `backend/.env` in the host's environment settings, and set `CORS_ORIGIN` to the frontend's URL (e.g. `https://<name>.netlify.app`, no trailing slash). Run `npm run db:init` once from your own computer or the host's shell. Check `https://<backend>/health`.
3. **Frontend** (Netlify): the root `netlify.toml` already has the build settings, and `frontend/public/_redirects` handles the SPA fallback so refreshing pages like `/clientdetails/123` works. Set `VITE_ROOT_API` to the backend's URL in Netlify's environment variables, then deploy. Full steps are in `frontend/README.md`.

## Known limitations

- Login tokens last 1 day and are stored in `localStorage`. There's no refresh token or server-side logout.
- Only two roles exist (viewer and editor). There's no page for managing users or organizations; accounts come from `db:init`.
- Each backend instance serves one organization (`ORG_ID`): only that organization's users can log in. The test organization from `db:init` has data but no login, and is only used to show isolation.
- The committed `.env` files contain real (course-only) credentials because grading requires it. This is not safe practice for a real app.
- The automated tests (`npm test` in `backend`) test the route logic without a database. They don't replace testing against the live database and browser.
- `npm audit` reports warnings in some older dependencies from the original template. We didn't force-upgrade them because that would introduce breaking changes.
