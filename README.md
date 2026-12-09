# Event Management Backend

REST API in Node.js + Express with JWT login and an admin role.

## Run

    npm install
    npm start        # http://localhost:4000
    npm test

A default admin is created on first run: `admin@events.com` / `admin123` (change it).
Set `JWT_SECRET` in the environment for anything beyond local testing.

## How it works

- Anyone can register and log in. Normal users get the `user` role.
- A user creates an event; it stays `pending` until an admin approves it. Admin-created events are approved straight away.
- Only approved events show in the public list. Organisers see their own events at `/events/mine`.
- Editing an event as a normal user sends it back to `pending`.
- Registering checks: logged in, event approved, not already over, not registered before, seats left.

## Endpoints

| Method | URL | Access |
|--------|-----|--------|
| POST | /auth/register | public |
| POST | /auth/login | public |
| POST | /events | logged in |
| GET | /events?date=YYYY-MM-DD&location=text | public (admin can add `status=`) |
| GET | /events/mine | logged in |
| GET | /events/:id | public if approved |
| PUT | /events/:id | owner or admin |
| DELETE | /events/:id | owner or admin |
| PATCH | /events/:id/status | admin (`approved` / `rejected`) |
| POST | /events/:id/register | logged in |
| DELETE | /events/:id/register | logged in (cancel) |
| GET | /registrations/mine | logged in |
| GET | /events/:id/attendees | organiser or admin |

Send the token as `Authorization: Bearer <token>`.
