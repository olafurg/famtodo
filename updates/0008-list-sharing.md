# Update 0008: list sharing and permissions

You are updating the Fam Todo server on this Debian machine. Same install facts as in
`updates/0001-node26-passkeys.md` (code in `/opt/famtodo` owned by `famtodo`, systemd unit `famtodo`,
data in `/opt/famtodo/data`, public URL `https://todo.olafurg.com`). Apply earlier updates first if needed.

## What changed

- Each list is now **open** (every user has it) or **closed** (only people added to it).
  The app asks when a list is created; new lists start closed.
- On each list a person is an **owner** or a **member**. Owners can delete the list, open or close it,
  add and remove people, and make others owner. Anyone can leave a list, except its last owner.
  Leaving an open list only hides it ("Aðrir opnir listar" in the drawer lets you join again).
- Admins get no special rights on lists. A closed list is private from admins too.
- Each person now orders their own lists. Notifications go only to people who have the list.
- **Data migration (automatic, on first start):** every existing list becomes **open**, owned by
  the user whose name is in its `by` field, or by all admins if that is empty or unknown
  (the original first list has no creator, so admins own it; with no admins, the oldest user).
  Nothing is hidden from anyone.
- **API tokens now act as a user.** A token sees exactly the lists its user sees. Existing tokens
  have no user, so they only reach open lists (all existing lists, so nothing breaks today), and
  cannot create or manage lists. New CLI command `token-user <token> --as <user>` sets it.
  Tokens made in the app act as the admin who made them.
- **API changes** (README has the full table):
  - `GET /api/lists`: `open` is now a true/false flag; the unchecked count moved to `openItems`.
  - `POST /api/lists` takes `"open": true|false` (default false = closed).
  - New: `/api/lists/:id/leave`, `/join`, `/people/:userId` (PUT role, DELETE), `GET /api/people`.
  - Without `list`, items go to the caller's first list (their own order) instead of a global first list.
  - Deleting the last list is now allowed (a user with no lists sees an empty screen with "+ Nýr listi").

**Already applied?** If `sudo grep -c '"owners"' /opt/famtodo/data/db.json` prints 1 or more,
the migration has run: skip to step 5.

## Steps

1. Back up data: `sudo cp -a /opt/famtodo/data /opt/famtodo/data.bak-0008-$(date +%Y%m%d%H%M)`
   and note `sudo -u famtodo git -C /opt/famtodo rev-parse HEAD` for rollback.
2. `sudo -u famtodo git -C /opt/famtodo fetch origin` and fast-forward to master
   (`git pull --ff-only`). If there are local changes, stop and ask.
3. `cd /opt/famtodo && sudo -u famtodo npm ci --omit=dev`
4. `sudo systemctl restart famtodo`, then `sudo journalctl -u famtodo -n 20 --no-pager`
   should show `Fam Todo on http://...` and no errors.
5. **Show the human who owns what.** Run (read-only):
   ```sh
   cd /opt/famtodo && sudo -u famtodo node -e '
   const db=require("./data/db.json"),a=require("./data/auth.json");
   const n=(id)=>(a.users[id]||{}).name||id;
   for (const l of db.lists) console.log(`${l.name}: ${l.open?"open":"closed"}, owners: ${l.owners.map(n).join(", ")||"(none)"}`);'
   ```
   Tell the human the result. **Ask the human** whether these owners are right; owners can change
   them in the app (☰ → ⋯ on a list → "Gera að eiganda" / "Gera að meðlim"). If no admin uses the
   app, tell the human who owns each list so that person can do it.
6. **Tokens.** Run `sudo -u famtodo node /opt/famtodo/server.js tokens`. For each token marked
   "open lists only", **ask the human** which person it should act as (it will see and change what
   that person can, including their closed lists), or whether it should stay limited to open lists.
   Never guess. Then for each answer:
   `cd /opt/famtodo && sudo -u famtodo node server.js token-user "<token name>" --as "<person>"`
   (safe to re-run; the token value does not change, so agents need no new config).
7. **Agents:** if an agent reads `open` from `GET /api/lists` as a number, warn the human: it is now
   true/false and the count is `openItems`. Everything else agents used keeps working.

## Verify

- `sudo -u famtodo node /opt/famtodo/server.js tokens` shows each token as "as <person>" or
  "open lists only", matching what the human chose.
- With a token: `curl -s -H "Authorization: Bearer <token>" http://127.0.0.1:8080/api/lists`
  lists every old list with `"open":true` and a `role`.
- Ask the human to open the app, tap ☰ and create a list: the dialog offers 🔒 Lokaður / Opinn.
  Then ⋯ on a closed list shows "Fólk" with "Bæta við". Someone not added should not see it.

Then append `0008-list-sharing.md` to `/opt/famtodo/data/updates-applied.txt`.

## Roll back

`sudo systemctl stop famtodo`, check out the noted commit, restore `data/db.json` and
`data/auth.json` from the backup (the old code ignores the new fields, but restoring is cleaner;
closed lists made since the update would become visible to everyone under the old code),
`sudo -u famtodo npm ci --omit=dev`, `sudo systemctl start famtodo`.
