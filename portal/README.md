# VIDYORA Portal

This is the logged-in web app for VIDYORA: login and registration, plus the admin, teacher and student areas. It is plain HTML, vanilla JS (ES modules) and CSS. There is no framework, no build step and no CDN, so it works offline.

The backend serves it at `http://localhost:5000/portal/` and the API lives on the same origin at `/api/v1`. The API contract, permissions and design tokens are in `../docs/ARCHITECTURE.md`.

## Structure

```
portal/
├── index.html            → redirects by role (admin/teacher/student) or to login
├── login.html  register.html  forgot-password.html  reset-password.html  security-setup.html (§35)
├── profile.html  notifications.html  ai.html  offline.html  403.html
├── live.html?class=<id>  recording.html?id=   v4: VIDYORA Live classroom, recording player
├── manifest.webmanifest  sw.js          PWA (scope /portal/)
├── admin/  {index,reports,users,courses,batches,classes,materials,tests,test-edit,assignments,assignment,
│            enquiries,announcements,roles,settings,ai,audit,recordings,youtube,email,system-health,integrations}.html
├── teacher/{index,batches,classes,materials,tests,test-edit,assignments,assignment,doubts,announcements,recordings}.html
├── student/{index,courses,timetable,materials,tests,test,result,assignments,doubts,progress,attendance,recordings}.html
└── assets/
    ├── favicon.svg
    ├── css/
    │   ├── tokens.css      design tokens (colours, spacing, radius, fonts)
    │   ├── base.css        reset, typography, utilities
    │   ├── layout.css      app shell (sidebar + topbar, mobile off-canvas), auth pages
    │   └── components.css  buttons, forms, tables, cards, stats, badges, tabs, modal,
    │                       toast, states, pagination, permissions matrix …
    └── js/
        ├── core/
        │   ├── api.js      the ONLY place that calls the backend (fetch wrapper, ApiError, 401 → login,
        │   │               apiUrl() for file links, upload() = XHR multipart with progress + abort)
        │   ├── auth.js     getMe (cached), hasPermission, requireAuth, logout, safeNext
        │   ├── shell.js    bootPage(): guard + sidebar/topbar (with notification bell); pageHeader()
        │   ├── notifications.js  topbar bell: unread badge, 60 s polling (visible tab only), dropdown of
        │   │               the latest 8, mark read / all read; item renderer shared with notifications.html
        │   ├── menu.js     sidebar config per area, each item has a required permission
        │   ├── ui.js       formatting (en-IN / IST), states, toast, modal/confirm, forms, tables, tabs
        │   ├── html.js     auto-escaping html`` tagged template + escapeHtml
        │   └── icons.js    inline SVG icons
        └── pages/
            ├── auth/       index (role redirect), login (+ 2FA step), register, forbidden, brand panel,
            │               security-setup (forced 2FA enrollment)
            ├── shared/     profile, notifications page, constants, lookups, render helpers, and modules
            │               shared by admin + teacher: batches (+ Progress tab), classes (Start/End,
            │               copy link), attendance (modal), materials (upload/link), material-links,
            │               tests (list/meta/publish/close/results), test-edit (question editor),
            │               announcements; charts (inline SVG/CSS, table fallback); progress view;
            │               qr (QR encoder → SVG), twofactor (enrollment flow, recovery codes),
            │               account-security (Profile → Security: 2FA + sessions)
            ├── live/       v4 VIDYORA Live: live.js (pre-join + room UI), signaling.js (WebSocket + backoff),
            │               peer.js (RTCPeerConnection per peer), audio.js (levels), whiteboard.js, recorder.js, icons.js
            ├── recording.js  v4 player (recording.html)
            ├── admin/      one module per admin page
            ├── teacher/    one module per teacher page
            └── student/    one module per student page (+ common.js)
```

Every HTML file is a thin shell (with the PWA head tags). It loads the four stylesheets and one page module from `assets/js/pages/<area>/<page>.js`.

## Key rules

- **Security.** Auth uses the httpOnly `vid_token` cookie. JS never reads or stores a token, and every request uses `credentials: 'same-origin'`.
- **Escaping.** All markup is built with the `html` tagged template, which escapes every value you put into it. Use `raw()` only for trusted markup, never for user data.
- **Links.** Links coming from data (meeting, recording and material URLs) go through `safeUrl()`, which allows http(s) only. The `#` placeholder counts as "no link".
- **Redirects.** `?next=` on the login page only accepts same-origin `/portal/...` paths, which prevents open redirects.
- **Permissions.** Frontend permission checks only shape the UI. The backend enforces the real rules.
- **Dates.** Dates are shown in `en-IN` / `Asia/Kolkata`. `datetime-local` inputs are read as IST and converted to UTC ISO strings (`istInputToIso`, `isoToIstInput`).

## v2 features (see ../docs/ARCHITECTURE.md §10–§15)

| Area | What | API |
|---|---|---|
| Everyone | Bell + `notifications.html` (All/Unread, category filter, read-all) | `/notifications*` |
| Auth | Forgot / reset password; `dev_reset_url` shown as a link labelled **Development only** | `/auth/forgot-password`, `/auth/reset-password` |
| Classes | Start / End, auto Jitsi link + copy, Attendance modal (Present/Late/Absent, mark all) | `/classes/:id/start`, `/end`, `/attendance` |
| Student | Join via API (opens `meeting_url` in a new tab, 409 message shown), Attendance, Progress | `/student/classes/:id/join`, `/student/attendance`, `/student/progress` |
| Tests | Admin/teacher list + editor + publish/close + results; student tests, exam UI (timer from `ends_at` corrected with `server_time`, autosave 20 s + debounced, localStorage backup, auto-submit), result review | `/tests*`, `/questions/:id`, `/student/tests*` |
| Materials | Upload (drag & drop, 25 MB/type check, XHR progress, cancel) or link; Open / Download via the protected file URL | `/materials/upload`, `/materials/:id/file` |
| Admin | Reports (7/30/90 days), Announcements, Site settings, enquiry → student, user drawer with progress, reset password, batch Progress tab | `/reports/overview`, `/notifications/broadcast`, `/settings`, `/enquiries/:id/convert`, `/users/:id/progress`, `/users/:id/reset-password`, `/batches/:id/progress` |

## v3 features (see ../docs/ARCHITECTURE.md §16–§21)

| Area | What | API |
|---|---|---|
| Assignments (admin/teacher) | Shared module `pages/shared/assignments.js`: list + filters, create/edit with optional attachment (multipart only when a file is chosen, JSON otherwise), publish / close / delete (409 → "close it instead"). `assignment.html?id=` (`assignment-detail.js`): details, stats, submissions tabs (All / Pending / To grade / Late / Graded), view text answer + open file, grade modal (marks, feedback, graded or returned for rework), Export CSV | `/assignments*`, `/submissions/:id/grade`, `/exports/assignment-grades.csv` |
| Assignments (student) | Tabs To do / Submitted / Graded / Missed / All, due countdown (refreshes every minute), submit/resubmit modal (text + file, drag & drop, progress, cancel), marks + feedback | `/student/assignments*` |
| Files | `pages/shared/filepick.js`: one picker for every v3 upload (type + size check, image preview via a `data:` URL — the CSP has no `blob:`), `fileLink()` for protected `/api/v1/...` file URLs with image thumbnails | — |
| Doubts | Student may attach a photo (png/jpg/webp, 10 MB); teacher answers may attach an image or PDF; both shown as thumbnails/links | `/student/doubts`, `/doubts/:id/answer`, `/doubts/:id/attachment`, `/answer-attachment` |
| AI assistant | `ai.html` (`pages/shared/ai.js`, `markdown.js`, `css/ai.css`): conversations, course/subject picker, streaming via `streamSSE()` in `core/api.js` (fetch + ReadableStream, POST), Stop (AbortController), "AI-generated" label, "Ask my teacher" (students), daily usage meter, disabled state. `admin/ai.html`: switch, daily limits, usage chart + top users. The markdown renderer escapes first and only emits p/br/strong/code/pre/ul/ol/li | `/ai/*` |
| Profile & people | Avatar upload/remove (2 MB), teacher profile (teachers), "Download my data"; `avatar()` in `core/ui.js` renders photo or initials (broken image → initials); admin user drawer edits teacher profiles incl. `is_public`/`sort_order`; users list **Anonymize** action (`users.delete`, §25.7 — removes PII, keeps academic records; hidden once anonymized) | `/auth/me/avatar`, `/auth/me/teacher-profile`, `/users/:id/teacher-profile`, `/auth/me/export`, `/users/:id/anonymize` |
| Calendar & exports | "Add to calendar (.ics)" on the student timetable and the classes pages; Export CSV on users, enquiries, batch attendance, test results, assignment grades (shown with `reports.export`, or the scoped permission the endpoint accepts) | `/student/calendar.ics`, `/classes/calendar.ics`, `/exports/*.csv` |
| Notifications | `class_reminder` (clock icon) and `assignment_*` (assignment icon) types + filter categories | — |
| PWA | `manifest.webmanifest`, `sw.js`, `offline.html`, PNG icons in `assets/icons/` (generated by `../scripts/gen-portal-icons.mjs`), "Install app" in the user menu, update bar ("Reload") when a new worker is waiting (`core/pwa.js`) | — |
| Security (§21/§25) | Reset token removed from the address bar on load; exam backup stores only `{question_id: option}` per attempt and is cleared on submit/409/logout; strong-password rule client-side (`core/password.js`); students never get other students' contact details | — |

### Service worker rules
- Never handles `/api/`, non-GET or cross-origin requests — API data is never cached.
- Navigations: network first, `offline.html` when offline. Static `/portal/assets/*`: cache first in production;
  on `localhost`/`127.0.0.1` network first (so edits show immediately during development).
- **Bump `VERSION` in `sw.js` on every deploy.** The new worker installs, the page shows "A new version is available —
  Reload"; Reload activates it (skipWaiting + clients.claim) and old caches are deleted.
- New pages: run `node scripts/portal-head-tags.mjs` (from the repo root) to add the manifest / apple-touch-icon / app meta tags.

Charts are hand-written SVG/CSS in `pages/shared/charts.js` (`columnChart`, `hBars`, `ring`). Every chart has an
accessible name and a “Show as table” fallback. Marks use one hue, and text labels identify each value.

## v4 features (see ../docs/ARCHITECTURE.md §22–§27)

| Area | What | API |
|---|---|---|
| VIDYORA Live (`live.html?class=`) | **Pre-join**: camera/mic preview, device pickers, mic level, name (read-only, never email/phone), recording notice, clear messages for blocked / missing / busy devices, "Join without camera and microphone". **Room**: stage + up to 8 tiles (active speaker from WebAudio levels, name labels, mic-off/hand icons, pin to stage), mic / camera / screen share / raise hand / whiteboard / chat / people / record / leave; host (batch teacher) and observer (admin) also get Start class, Mute one / Mute all, Remove (students), Lock room, Let students draw, End class. Students wait on a waiting screen until the class is live. Chat is escaped with timestamps (history from `welcome`). Keyboard: every control is a button; Alt+A mic, Alt+V camera, Alt+H hand, Alt+C chat. Phone: stage + horizontally scrolling tiles, chat/people as a bottom sheet | `GET /live/classes/:id`, WS `/live/ws?class_id=` |
| Signaling + media | `signaling.js`: JSON over WebSocket, reconnect with exponential backoff (1 s → 15 s + jitter, "Retry now"), keep-alive pings; close codes 4000/4001/4008/4403/4404/4409/4423 end the session with a clear page; repeated opaque failures re-check the session (→ login). `peer.js`: one `RTCPeerConnection` per peer (mesh), ICE servers from `welcome.ice_servers`. The **lower user id always makes the first offer** (the other side attaches its tracks on the offered transceivers), later renegotiations (screen share, camera added, ICE restart) use perfect negotiation; signals are processed strictly in order. Screen share = a second video track; a `{meta:{screen}}` signal tells peers which stream is the screen | — |
| Whiteboard | 1600×900 canvas, normalised coordinates, pen colours / sizes / eraser, host Clear and "Show to everyone" (puts the board on every stage); ops sent as `wb{op}` in ~70 ms segments, replayed from `wb_history` | WS `wb`, `wb_allow` |
| Live recording (host with `recordings.record`) | Consent checkbox → `recorder.js` composes the stage (screen share > whiteboard > teacher camera) + participant tiles on a 1280×720 canvas (requestAnimationFrame, 25 fps; timer fallback while the tab is hidden), mixes every participant's audio (AudioContext → MediaStreamDestination), MediaRecorder (first supported of webm vp9/vp8 + opus, mp4), 5-s chunks uploaded strictly in order with retry/backoff (a 409 "expected index N" for an already-stored chunk counts as done), REC timer + upload status bar, `recording{state}` broadcast so everyone sees REC + a one-time notice; `beforeunload` warning while recording/uploading, keepalive abort on page close; Stop / End class finishes the upload and completes | `POST /recordings`, `PUT /recordings/:id/chunks/:i` (`api.raw`), `/complete`, `/abort` |
| Recordings (admin/teacher) | `pages/shared/recordings.js`: filters (course/batch/status/source/search), table with status / source / size / duration / visibility / YouTube status, upload (2 GB, progress + cancel), external link (https only), edit (title, visibility, retention, YouTube link), delete, storage meter, "Publish to YouTube" (3-item consent checklist + privacy, `recordings.publish`) or paste a YouTube link; polls while processing/publishing | `/recordings*`, `/recordings/:id/youtube` |
| Player | `recording.html?id=`: `<video>` streaming `/recordings/:id/stream`, class/course info, chat transcript (staff), external links; position + watched state in localStorage only (`vid:rec-pos:<id>`, `vid:rec-watched`) | `/recordings/:id`, `/classes/:id/chat` |
| Student library | `student/recordings.html`: grouped by course → subject, search, watch progress from localStorage; dashboard "Latest recordings" card; timetable "Watch recording" opens the portal player in the same tab | `/student/recordings` |
| YouTube (`youtube.manage`) | `admin/youtube.html`: setup guide, redirect URI + Copy, client ID / write-only secret, Connect / Disconnect, channel card, publish queue (polls) | `/youtube/*` |
| Hooks | Menu: Recordings (`recordings.read`), Recorded classes (`student.self`), YouTube channel (`youtube.manage`). `render.js` `isLiveRoom(c)` (`meeting_provider === 'vidyora_live'`): staff "Join live room" and teacher **Start** (POST start → live room, same tab); student **Join** → POST `/student/classes/:id/join` → same-tab navigation to `join_url` when it is the live room, else the external link in a new tab. Notification icon/category for `recording_ready` | — |

**Mesh limits & browser notes.** Every participant uploads its video once per other participant, so a full room
(6 students + teacher + observer = 8) needs roughly 7 × 0.5–1 Mbit/s upstream per person at 640×360; fine on a LAN or
good broadband, heavy on mobile data. Without `ICE_SERVERS` (STUN/TURN) peers only connect on the same machine/LAN.
Recording runs in the host's tab: keep it open and in the foreground (background tabs throttle drawing).
Safari: no `captureStream` on canvas in older versions (Record button hidden when unsupported), WebM recordings play
in Safari 17.4+; iOS has no screen share (button hidden on phones). MediaRecorder WebM files have no duration header,
so some players show the length only after loading.

## v5 features (see ../docs/ARCHITECTURE.md §28)

| Area | What | API |
|---|---|---|
| Email (`settings.manage`, super admin) | `admin/email.html` (menu Administration → Email): delivery card (SMTP vs dev outbox, sender, host — never user/password), "Send test email" form (result in an `aria-live` region, 429 explained), SMTP setup guide for `backend/.env` (open by default in outbox mode), outbox table (kind filter in `?kind=`, pagination, status + error). **View** opens the mail in a modal: HTML only inside `<iframe sandbox="" srcdoc>` (no scripts, no same-origin), plain text in a `<pre>`; `redacted:true` (password-reset bodies in production) shows a notice instead | `/email/status`, `/email/outbox`, `/email/outbox/:id`, `POST /email/test` |

## Account security (see ../docs/ARCHITECTURE.md §35)

| Area | What | API |
|---|---|---|
| Sign-in second step (`login.js`) | A right password for a 2FA account answers `two_factor_required` (no session yet): the form is replaced by **Two-step verification** — 6-digit code (`inputmode=numeric`, `autocomplete=one-time-code`, auto-submits at 6 digits), "Use a recovery code instead", "← Back to sign in". 400 = wrong code inline (input cleared), 401 = challenge expired → back to the password step with a message, 429 = 2FA locked (15 min) explained. A recovery-code sign-in shows "N recovery codes left" before continuing. A full login with `two_factor_setup_required` goes to `security-setup.html?next=<dest>` | `POST /auth/login`, `POST /auth/2fa/verify` |
| Forced enrollment (`security-setup.html`, `pages/auth/security-setup.js`) | Standalone auth-style page (no app shell: the shell calls endpoints that are blocked until 2FA is on). Explains the policy, runs the enrollment flow, then continues to `?next=` (via `safeNext`, never itself) or home; "Sign out". Already enabled / not required → continues immediately. `core/api.js` sends any 403 `TWO_FACTOR_REQUIRED` there once (like the 401 → login redirect), and `requireAuth` does the same when `/auth/me` says `two_factor_setup_required` | `/auth/me`, `/auth/2fa/status` |
| Enrollment flow (`pages/shared/twofactor.js`) | Shared by Profile and the setup page: 1 confirm password → 2 QR code (SVG) + setup key in groups of 4 + Copy, account/issuer → 6-digit code → 3 the 10 recovery codes with **Download .txt** (Blob + `a[download]`), **Print** (print stylesheet shows only the codes), **Copy**, and an "I have saved my recovery codes" checkbox that enables Continue. Step headings get focus; errors are inline (`aria-live`). The secret is dropped from memory after enabling | `POST /auth/2fa/setup`, `POST /auth/2fa/enable` |
| Profile → Security (`pages/shared/account-security.js`) | 2FA status (on since, recovery codes left, "required for your role"); Turn on (modal with the flow); Turn off (password + code *or* recovery code; when the role requires 2FA the user goes straight to setup again); New recovery codes (password + code → codes modal). **Where you're signed in**: device summary, auth method, approximate IP, signed in / last active (IST), "This device" badge, Revoke per row (revoking this device = sign out → login page), "Sign out all other sessions" | `/auth/2fa/*`, `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `POST /auth/sessions/revoke-others` |
| Admin users (`admin/users.js`) | "2FA" badge for `two_factor_enabled`; **Sessions** action (`users.update`) → modal with the user's sessions, Revoke per row and "Sign out everywhere"; **Reset 2FA** (super admin only, only when 2FA is on, not for yourself) with a danger confirmation | `GET /users/:id/sessions`, `DELETE /users/:id/sessions/:sid`, `POST /users/:id/sessions/revoke-all`, `POST /users/:id/2fa/reset` |
| Settings → Security (`admin/settings.js`) | Checkbox per role ("Require two-step verification for"); only a super admin can save (others see it read-only). Warns when your own role is selected and you have no 2FA — after saving you are sent to the setup page | `GET/PUT /settings/security` |

**QR codes** are drawn locally by `pages/shared/qr.js` (no library, no external service): byte mode (UTF-8), error
correction L/M/Q/H (M used), versions 1–40, Reed–Solomon over GF(256), all 8 masks scored with the ISO penalty rules,
format + version information; output is an SVG (`role="img"`, `aria-label`, 4-module quiet zone) whose geometry is
numbers only. Verified by rendering many strings (1–1200 bytes, versions 1–29, UTF-8, every mask) in Chrome and decoding
them with `BarcodeDetector`; the E2E spec decodes the real setup QR the same way when the API is available.
E2E: `qa/specs/security2fa.js`. Service worker cache bumped to `v3.3.0`.

## Analytics & operations (see ../docs/ARCHITECTURE.md §36)

| Area | What | API |
|---|---|---|
| Live participation (`attendance.manage`) | "Participation" next to "Attendance" on the admin/teacher classes lists and "Live participation" in the attendance sheet (`pages/shared/participation.js`, stacked modal). Roster merged with live joins: attendance badge, joined / left (IST), time in class, sessions, "In the room now", summary; **Export CSV** | `/classes/:id/participation`, `/classes/:id/attendance`, `/exports/participation.csv?class_id=` |
| Recording viewers (`recordings.read`) | "Viewers" card on `recording.html` (`pages/shared/recording-viewers.js`): unique viewers, views, last viewed, "x of n enrolled students watched" + not-watched list; "Views" column on the recordings list | `/recordings/:id/views`, `/batches/:id` |
| Audit log (`audit.read`) | Search, action (suggestions), entity, user picker (`users.read`) or click a user, IST From/To dates, chips, URL state, Clear filters; **Export CSV** for super admins only (follows the filters, is itself audited) | `/audit-logs?action&entity&user_id&from&to&search`, `/audit-logs/facets`, `/exports/audit-logs.csv` |
| Insights (`reports.read`) | Section on the admin dashboard (`pages/shared/insights.js`; on the teacher dashboard only if teachers are granted `reports.read` — then scoped to own batches): period / custom IST range, course + batch filters, KPI tiles, attendance trend (`lineChart`), score distribution (`columnChart`), submission bars, active students, doubt response time | `/reports/insights` |
| System health (`settings.manage`) | `admin/system-health.html` (menu Administration → System health): overall banner + RAG cards (Healthy / Needs attention / Down / Not set up — text + icon, never colour alone) for server & DB, email, recordings storage, YouTube, AI; auto-refresh every 60 s | `/health/ready`, `/health`, `/email/status`, `/email/outbox`, `/recordings/storage`, `/recordings`, `/youtube/status`, `/ai/status` |

Charts (`pages/shared/charts.js`) are inline SVG/CSS without libraries: `role="img"` + `<title>`/`<desc>`, a native
`<title>` tooltip per mark and a "Show as table" `<details>` fallback. Styles for these pages live in
`assets/css/analytics.css` (linked by admin index/audit/classes/system-health, teacher index/classes, recording.html).
E2E: `qa/specs/analytics.js`. Service worker cache bumped to `v3.4.0`.

## Meeting integrations (see ../docs/ARCHITECTURE.md §38)

| Area | What | API |
|---|---|---|
| Integrations page (`settings.manage`) | `admin/integrations.html` (menu Administration → Meeting integrations, `pages/admin/integrations.js`): one card per provider (`#int-zoom`, `#int-google_meet`, `#int-teams`, `data-connected="1\|0"`) with status badge (Connected / Not connected / Not set up), account, last test + error, meeting/import counts; credentials form (secrets are write-only password fields, "•••• saved", empty = keep; Zoom webhook secret can be removed); **Save**, **Test connection** (result in a `role=status` region), **Connect with Google** (Meet), **Disconnect** (confirm); copyable Google redirect URI and Zoom webhook URL; numbered setup guide per provider. "Recordings" card: auto import + auto YouTube privacy (off / private / unlisted). `?connected=google_meet` / `?error=<reason>` shown once | `/integrations`, `/integrations/:provider`, `/integrations/:provider/{config,test,disconnect}`, `/integrations/google_meet/connect`, `/integrations/settings` |
| Class form | "Where will the class happen?" (`meeting_provider`): VIDYORA Live / Zoom / Google Meet / Microsoft Teams / Other link from `GET /integrations/available` (not connected → disabled "(not connected)"; falls back to VIDYORA Live + Other link). The meeting link field only shows (and is required) for Other link. `meeting_provider` is sent on create and when changed on edit; `meeting_url` only for Other link. A pending provider meeting toasts "Creating the Zoom meeting…" | `/integrations/available`, `POST/PATCH /classes` |
| Classes list (staff) | Provider badge + "Meeting ready" / "Creating meeting…" / "Meeting failed" (+ error, **Retry**); **Start as host** (fresh host link, new tab; **Start** on a provider class marks it live and opens the host link); recording import state ("Recording: waiting for Zoom", "Importing recording…", "Recording imported" → player, "No recording found", "Import failed") + **Check now**. Re-polls every 5 s while a meeting is being created or a recording imported. The manual "Recording" link and the upload page stay as the fallback | `/classes/:id/meeting/{host,retry,recording/check}` |
| Participation modal | Provider classes get "From the <provider> meeting": participant report (name, email, joined, left, time, matched student) or the reason it is not available; **Mark present from meeting report** (`#mark-from-report`) confirms the matched students not yet present/late, then saves them through the attendance API | `/classes/:id/meeting/participants`, `PUT /classes/:id/attendance` |
| Students | Timetable/dashboard show "on Zoom" (etc.) in the class meta; **Join class** uses the usual `POST /student/classes/:id/join` and opens the returned provider link in a new tab; a 409 ("not ready yet") is shown as a warning toast | `/student/classes/:id/join` |

E2E: `qa/specs/integrations.js` (local provider mock `backend/test/mocks/meeting-providers.js`, own isolated server).
Service worker cache bumped to `v3.5.1`.

## Course builder (see ../docs/ARCHITECTURE.md §39)

| Area | What | API |
|---|---|---|
| Course builder list (`courses.manage` → every course; `curriculum.edit` → courses where the teacher has a batch) | `admin/course-builder.html`, `teacher/course-builder.html` (thin wrappers over `pages/shared/course-builder.js`; menu Academics / Teaching → Course builder). Search + status filter, status badge, module / lesson counts, **Open builder** (`?id=`); admins: **New course** (created as `draft`, category picker) and **Duplicate** (result shows copied modules/lessons and the `unlinked` count) | `/builder/courses`, `/categories`, `POST /courses`, `/courses/:id/duplicate` |
| Editor (`?id=`) | Status bar: badge, totals, **Publish** (409 → `error.details` list), **Unpublish**, **Archive**, publish checklist from `publish_issues`, **Preview as student** (`/portal/learn?course=`). Course details form + cover upload/remove (course managers only). Curriculum tree: modules (optional subject) and lessons with type icon, duration, Draft/Published, Free preview and "Content missing" badges; add/edit/delete via dialogs. Lesson dialog per type: video (recording picker / YouTube link / MP4 upload with progress), notes (material picker + "Public file on website" for managers), live class / test / assignment pickers (searchable, debounced), text (Markdown with hint + escape-first preview via `pages/shared/markdown.js`; the saved `body_html` from the server is shown as-is). Reorder by HTML5 drag-and-drop **and** "Move up/down" buttons (lessons cross module boundaries), announced in an `aria-live` region; every reorder PUTs the full order and re-renders from the response (reload on error). 403 → "You can’t edit this course" | `/courses/:id/curriculum`, `/courses/:id/curriculum/order`, `/courses/:id/curriculum/sources`, `/courses/:id/{publish,unpublish,archive,cover}`, `/courses/:id/modules`, `/modules/:id`, `/modules/:id/lessons`, `/lessons/:id` |
| Course progress (`batches.read`; teachers own batches) | `admin/course-progress.html`, `teacher/course-progress.html` (`pages/shared/course-progress.js`): batch picker (`?batch=`), summary tiles (students, average %, completed), table with progress bar, completed/total, % per module, last activity (IST); **Export CSV**. No emails. Also linked from the batch details dialog ("Curriculum progress") | `/batches`, `/batches/:id/curriculum-progress`, `/exports/curriculum-progress.csv?batch_id=` |

Styles: `assets/css/course-builder.css` (linked by the four pages). Stable E2E hooks: `#cb-new-course`, `#cb-search`,
`#cb-status`, `#cb-list`, `[data-open-course]`, `#cb-course-form`, `#cb-add-module`, `#cb-tree`, `[data-module-id]`,
`[data-lesson-id]`, `[data-move="up"|"down"]`, `[data-action="add-lesson"|"edit-lesson"|…]`, `#cb-lesson-dialog`,
`#cb-publish`, `#cb-unpublish`, `#cb-archive`, `#cb-preview`, `#cb-issues`, `#cb-live`, `#cp-batch`, `#cp-table`, `#cp-export`.
E2E: `qa/specs/coursebuilder.js`. Service worker cache bumped to `v3.6.0`.

## Adding a page

1. **Create the HTML shell.** Copy any existing page, for example `admin/audit.html`, to `admin/reports.html`. Change the `<title>` and the module `src` to `/portal/assets/js/pages/admin/reports.js`.
2. **Create the module.**

   ```js
   import { bootPage, pageHeader } from '../../core/shell.js';
   import { api } from '../../core/api.js';
   import { html, setHtml, withStates, renderTable } from '../../core/ui.js';

   const { user, content } = await bootPage({
     area: 'admin', page: 'reports', permission: 'reports.read', title: 'Reports',
   });
   setHtml(content, html`${pageHeader('Reports', 'Subtitle')}<section class="card" id="list"></section>`);
   const list = content.querySelector('#list');
   withStates(list, () => api.list('/reports'), ({ items }) => {
     setHtml(list, renderTable({ columns: [{ label: 'Name', render: (r) => r.name }], rows: items }));
   });
   ```

   `bootPage` redirects to the login page when the user is not signed in, and to `403.html` when they lack the permission. `withStates` shows a loading skeleton, then either the content or an error state with a retry button.
3. **Add it to the menu.** Add an entry in `core/menu.js` with `key: 'reports'` and the required `permission`. The sidebar hides it from users who lack that permission.

## Checks

```bash
export PATH="$HOME/.local/node/bin:$PATH"
for f in $(find portal/assets/js -name '*.js'); do node --input-type=module --check < "$f" || echo "FAIL $f"; done
```

Browser end-to-end tests live in `../qa` (`cd qa && npm run e2e`): an isolated backend on port 5055 with a temp DB,
headless Google Chrome at 360 px and 1280 px, every page and flow of every role. Never use port 5000 or
`backend/data/vidyora.db` for tests.

Toasts: at most 3 are shown at once (oldest removed) so a burst of actions never covers dialog buttons.

Demo logins (dev only, shown on the login page when it runs on localhost) are `superadmin@`, `admin@`, `teacher@` and `student@vidyora.local`, all with password `Vidyora@123`.
