# WorkNest

**Local Job & Skill Matching Portal for Daily-Wage Workers** — workers (electrician, plumber, mason, painter, carpenter...) create a profile, employers post jobs on a map, the portal matches the nearest suitable workers with a score, and the whole job is tracked live until it is completed and rated.

## Features
| Who | What |
|---|---|
| Everyone | Phone + password login (no OTP), English / हिन्दी / ಕನ್ನಡ, live alerts, glass + neumorphic design that works on a phone |
| Worker | Profile photo, skills, wage, area, location, UPI id, Available toggle, **ID verification**, offers (accept / reject), live journey, "I have arrived", mark job complete, **payment status**, earnings, reviews |
| Employer | Post a job with map location and photo, see nearby workers with a **match score out of 100** and Verified / Trusted badges, hire, follow the worker live, **pay (cash, UPI or Razorpay online)**, rate after completion |
| Admin | Reports, **ID checks queue** (approve / reject with reason, photos shown only here), **payments** (disputes, online payout), remove badges, block or unblock users, all jobs |

**Match score (100):** Skill 40 + Distance 25 (0 beyond 10 km) + Available 15 + Rating 10 (new workers get 5) + Wage fit 10.

## Technology
Frontend: HTML, CSS, JavaScript (no framework) · Leaflet + OpenStreetMap · Socket.io client
Backend: Node.js, Express, Socket.io, Mongoose, Sharp · Database: MongoDB (Atlas) · Login: JWT + bcrypt
Services: Cloudinary (photos) · Razorpay (online payment, test mode first)

## Folder map
```
backend/    server.js, app.js, realtime.js
  models/     User, WorkerProfile, Job, Booking, JobClaim, Review, Notification, Image, IdVerification, Payment
  routes/     auth, worker, jobs, bookings, notifications, admin, images, verification, payments, razorpayWebhook
  utils/      matching, validate, jobValidation, ratings, notify, storage (Cloudinary), razorpay, idNumber, trust
  scripts/    seedAdmin.js, seedDemo.js
  test/       e2e, edge, realtime, phase6, phase9 (257 checks) + cloud.js with pretend Cloudinary and Razorpay (62 checks)
frontend/   index, login, register, dashboard, worker-profile, verify-id, worker-reviews,
            employer-jobs, job-matches, bookings, track, admin  (+ css/ js/)
netlify.toml · render.yaml · DEPLOY.md · VIVA_NOTES.md
```

## Run on your computer (Windows, step by step)
1. Install **Node.js 20** (nodejs.org) and **VS Code** with the **Live Server** extension.
2. Make a free **MongoDB Atlas** database (see DEPLOY.md, part 1) and copy its connection string.
3. Open a terminal in the project folder:
   ```
   cd backend
   copy .env.example .env
   ```
   Open `.env`, paste your `MONGODB_URI` (keep `/worknest` after `mongodb.net/`), write any long text in `JWT_SECRET`, and set `CLIENT_ORIGIN=*`.
4. ```
   npm install
   npm run seed:admin
   npm run seed:demo
   npm run dev
   ```
   You should see `MongoDB connected` and `API running on port 5000`.
5. In VS Code right-click `frontend/index.html` > **Open with Live Server**.

## Demo accounts (after `npm run seed:demo`; password for all: `demo1234`)
Workers `9100000001` Ravi Kumar (electrician, verified, rated) · `9100000004` Basavaraj (plumber) · and 6 more  
Employers `9200000001` Meena Hardware (has 2 open jobs) · `9200000002` · `9200000003`  
Admin: the phone and password you put in `.env` (`ADMIN_PHONE`, `ADMIN_PASSWORD`).
The demo data also has one worker (Anil Jadhav) with an ID check waiting, and a disputed payment, so the admin panel has something to review. Ravi Kumar shows the **Trusted** badge.

## Photos (Cloudinary) and online payment (Razorpay)
Both are optional while testing. With the Cloudinary lines empty, photos are kept in the database; with Razorpay lines empty, the "Pay online" button is hidden (cash and UPI always work). Steps to switch them on are in DEPLOY.md, parts 5 and 6.
**Important:** the automatic tests check our code against *pretend* Cloudinary and Razorpay servers. Please test once with your own real (test-mode) accounts, as in DEPLOY.md.

## Automatic tests (optional)
Needs a **test** database (the tests erase it!). Start the server with a test `MONGODB_URI` and `LOCATION_MIN_INTERVAL_MS=1000`, then `npm run test:e2e` with `TEST_API` and `TEST_MONGO` set. Never point it at your real data. `test/cloud.js` also needs `npm run test:mocks` running and a second server with Cloudinary/Razorpay variables pointing to the mocks (see the top of that file). The pretend Cloudinary needs a throw-away certificate: `openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/mock.key -out /tmp/mock.crt -days 3 -subj /CN=127.0.0.1`, and the tests run with `NODE_TLS_REJECT_UNAUTHORIZED=0`.

## If something goes wrong
* `npm error ENOENT package.json` — you are in the wrong folder. Run `cd backend` first.
* "This mobile number is already registered" for every number — the database already has an old `users` collection. Use a new database name in `MONGODB_URI`.
* Map is grey — OpenStreetMap needs internet.
* Live GPS does nothing on a phone — GPS works only on HTTPS (Netlify and Render are HTTPS). On a laptop use the **Demo: simulate my movement** button on the tracking page.
