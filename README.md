# Fam Todo

Shared family todo lists. Icelandic UI, installable PWA, live sync, push notifications.
Node 26+ (current LTS), sign-in with passkeys, data in plain JSON files under `data/`.
Dependencies: `web-push`, `@simplewebauthn/server` and `@simplewebauthn/browser`.

## Run

```sh
npm install
node server.js invite "Anna"      # prints a one-time link like https://todo.olafurg.com/?i=...
npm start                          # http://localhost:8080
```

## Users and sign-in

No sign-ups and no passwords. An admin invites someone, they open the one-time link and create a **passkey** (Face ID, fingerprint or screen lock). After that they sign in with the passkey. Synced passkeys (iCloud Keychain, Google Password Manager) work on all of that person's devices. A phone can also sign in a computer with a QR code.

- Links work once and expire after 7 days. Making a new link for someone cancels their old one.
- Admins manage everything in the app (👤 button) or from the CLI. The first user is made admin automatically.
- Lost device: **Reset** removes that person's passkeys and sessions and gives a new link.
- Passkeys need HTTPS (or `localhost`). Plain `http://<lan-ip>:8080` can't sign in.

## Lists and sharing

Each list is **open** or **closed** (asked when you create it; new lists start closed).

- **Open**: every user has it. Leaving only hides it; it shows under "Aðrir opnir listar" in the drawer to join again.
- **Closed** (🔒): only the people on it see it.
- On a list you are an **owner** or a **member**. Anyone on it can add, check, edit and move items and rename it.
  Owners can also delete it, open or close it, add and remove people, and make others owner or member.
  Anyone can leave, except the last owner.
- Closing an open list keeps everyone who had it; opening a closed list gives it to everyone.
- Admins (users, links, tokens) get no extra rights on lists: a closed list is private from admins too.
- Each person orders their own lists. List names must be unique among the lists you can see.
- Removing a user: a list they were the only owner of goes to its longest-standing member
  (for an open list, the oldest user who has it). A closed list with nobody left is deleted.
- Lists from before sharing became open, owned by whoever created them (by name), else by the admins.

## Notes

A task can have a short note (one line, up to 200 characters; a link counts as just its site name).
Tap the task's text and then "+ Minnispunktur" to add one. The list shows one cut-off line: tap it to see
all of it, tap again to edit, empty it to remove it. Links open in a new tab.
A checked-off task keeps its note, also when it is added again.

## Sorting

⇅ in the header picks how the list on screen is sorted, for everyone on it: own order (drag with ⋮⋮, the default),
A–Ö (Icelandic order, case ignored), date added, or date last edited, each ascending or descending.
A sort stays on: new and edited items land in place, and drag handles hide. Switching back to own order
restores it as it was. "Afturkalla" in the toast undoes a sort change for 5 s.
Date added counts re-adding a checked-off item; date edited is the last text or note change (else date added).
Checked-off items stay newest first.

```sh
node server.js invite "Anna" [--admin]   # new user + link, or a new link for an existing user
node server.js users                     # list users
node server.js admin "Anna" [--off]      # make / unmake admin
node server.js reset "Anna"              # remove passkeys + sessions, print a new link
node server.js remove "Anna"             # delete user
node server.js token "OpenClaw" --as "Anna"  # API token for an agent, sees what Anna sees (shown once)
node server.js token-user "OpenClaw" --as "Anna"   # change which user an existing token acts as
node server.js tokens                    # list tokens
node server.js revoke-token "OpenClaw"
```

Env vars: `PORT` (8080), `HOST` (0.0.0.0), `DATA_DIR` (./data), `PUBLIC_URL` (used for links and as the passkey origin, must match the URL people use), `VAPID_SUBJECT` (mailto: for push).

### Upgrading from device keys

On first start, `data/devices.json` is converted: each name becomes a user, and each old device key becomes a one-time link valid for 90 days. Old links and installed Home Screen apps go straight to "create a passkey". Push subscriptions carry over. Then:

```sh
node server.js admin "<your name>"   # nobody is admin after migration
node server.js token "OpenClaw"      # agents need a new API token; old keys no longer work for the API
node server.js remove "OpenClaw"     # if an agent got migrated as a user
```

## Debian setup

```sh
# Needs Node 26+; Debian's apt nodejs is older, so install from nodejs.org or NodeSource.
sudo useradd -r -s /usr/sbin/nologin famtodo
sudo git clone <this repo> /opt/famtodo && cd /opt/famtodo && sudo npm ci --omit=dev
sudo chown -R famtodo /opt/famtodo
sudo cp deploy/famtodo.service /etc/systemd/system/ && sudo systemctl enable --now famtodo
sudo -u famtodo PUBLIC_URL=https://todo.olafurg.com node server.js invite "Anna" --admin
```

### Public HTTPS via Cloudflare Tunnel (no open ports)

Service workers and push need HTTPS, so use a tunnel for `todo.olafurg.com`:

```sh
cloudflared tunnel login
cloudflared tunnel create famtodo
cloudflared tunnel route dns famtodo todo.olafurg.com
# ~/.cloudflared/config.yml:
#   tunnel: famtodo
#   credentials-file: /root/.cloudflared/<id>.json
#   ingress:
#     - hostname: todo.olafurg.com
#       service: http://localhost:8080
#     - service: http_status:404
sudo cloudflared service install
```

Plain `http://<lan-ip>:8080` won't work for sign-in, offline mode or notifications: browsers require HTTPS for all three.

## Agent API (OpenClaw etc.)

Give the agent its own token: `node server.js token "OpenClaw" --as "Anna"` (or in the app: 👤 → Lyklar fyrir forrit, which makes a token that acts as you). Send it as `Authorization: Bearer <token>`.

A token acts as its user: it sees and changes exactly the lists that user can. A token without a user
(made with no `--as`, or before list sharing) only reaches open lists and can't create or manage lists.

`list` can be a list's id or its name (case-insensitive). Without it, items go to the user's first list.

| Method | Path | Body | |
|---|---|---|---|
| GET | `/api/lists` | | your lists: `open` (true/false), `role` (`owner`/`member`), `owners`, `members` (user ids), `openItems` = unchecked count |
| GET | `/api/people` | | every user's id and name |
| POST | `/api/lists` | `{"name":"Innkaup","open":false}` | new list, you own it (closed unless `"open":true`) |
| PATCH | `/api/lists/:id` | `{"name":"..."}`, `{"open":true}`, `{"sort":{"by":"alpha","dir":"asc"}}` | rename; open or close (owners); sort for everyone: `by` is `alpha`, `added` or `edited`, `dir` `asc` or `desc`; `"sort":null` = own order |
| DELETE | `/api/lists/:id` | | delete list and its items (owners) |
| POST | `/api/lists/:id/leave` | | leave (hides an open list); not the last owner |
| POST | `/api/lists/:id/join` | | rejoin an open list you left |
| PUT | `/api/lists/:id/people/:userId` | `{"role":"owner"}`, `{"role":"member"}` | add someone or change their role (owners) |
| DELETE | `/api/lists/:id/people/:userId` | | take someone off a closed list (owners) |
| POST | `/api/lists/reorder` | `{"ids":[...]}` | set your own list order |
| GET | `/api/items?list=Innkaup` | | one list's items (active first in the list's sort, then done) |
| GET | `/api/items` | | all your lists and their items |
| GET | `/api/items?format=text[&list=...]` | | `[ ] text  (id)` lines, each followed by its note (if any) on an indented line, grouped under `# List` without `list` |
| POST | `/api/items` | `{"text":"Mjólk","list":"Innkaup","note":"..."}` | add, `note` optional (goes to top; a matching done item on that list is unchecked instead) |
| PATCH | `/api/items/:id` | `{"done":true}`, `{"text":"..."}`, `{"note":"..."}`, `{"list":"..."}` | check, uncheck, edit, set the note (`""` or `null` removes it), move to another list |
| DELETE | `/api/items/:id` | | delete |
| POST | `/api/reorder` | `{"ids":[...]}` | set own order of a list's active items (shows when the list isn't sorted) |

```sh
curl -s -H "Authorization: Bearer $TOKEN" localhost:8080/api/items?format=text
curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"text":"Mjólk","list":"Innkaup"}' localhost:8080/api/items
```

Agent actions sync live and trigger notifications like anyone else's ("OpenClaw bætti við: Mjólk").
Notifications only go to people who have that list.

## Updating a running server

Every change comes with a prompt in `updates/` for the agent that runs the server. See `updates/README.md`.

## Files

- `server.js` server + CLI
- `auth.js` users, invites, passkeys, sessions, API tokens
- `public/` app (index.html, app.js, style.css, sw.js, icons)
- `scripts/icons.js` regenerates icons
- `updates/` step-by-step update prompts for the server's agent
- `data/` created at runtime: `db.json` (lists with their owners/members, items, each person's list order, push subs), `auth.json` (users, passkeys, sessions, hashed tokens), `vapid.json` (push keys). Back this up.
