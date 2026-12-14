# Update 0003: multiple lists

You are updating the Fam Todo server on this Debian machine. Same install facts as in
`updates/0001-node26-passkeys.md` (code in `/opt/famtodo` owned by `famtodo`, systemd unit `famtodo`,
data in `/opt/famtodo/data`, public URL `https://todo.olafurg.com`). Apply 0001 and 0002 first if needed.

## What changed

- Everyone can create, rename, delete and reorder lists. The header shows the current list's name;
  ☰ (or tapping the name) opens a drawer with all lists: tap to switch, ⋯ to rename or delete,
  drag ⋮⋮ to reorder, "+ Nýr listi" to add. Swiping sideways on the list also switches lists.
- Fixes dragging items to reorder, which stopped after one step on touch screens.
- On first start, `data/db.json` gets a `lists` array. All existing items go into a list named
  **"Listi"**, which can be renamed in the app.
- Notifications are titled with the list name, and tapping one opens that list.
- API: items take an optional `list` (id or name); there are new `/api/lists` endpoints (see README).
  Calls without `list` keep working and use the first list. `GET /api/items?format=text` without
  `list` now groups lines under `# <list name>` headings.

**Already applied?** If `sudo grep -c '"lists"' /opt/famtodo/data/db.json` prints 1 or more, skip to "Verify".

## Steps

1. Back up data: `sudo cp -a /opt/famtodo/data /opt/famtodo/data.bak-0003-$(date +%Y%m%d%H%M)`
   and note `sudo -u famtodo git -C /opt/famtodo rev-parse HEAD` for rollback.
2. `sudo -u famtodo git -C /opt/famtodo fetch origin`, then check out / fast-forward to the branch or
   commit the human named (`git pull --ff-only`). If there are local changes, stop and ask.
3. `cd /opt/famtodo && sudo -u famtodo npm ci --omit=dev`
4. `sudo systemctl restart famtodo`, then `sudo journalctl -u famtodo -n 20 --no-pager`
   should show `Fam Todo on http://127.0.0.1:8080`.
5. **Agents:** if you or another agent call the API, nothing has to change. To target a list, add
   `"list":"<name>"` to POST bodies, or `?list=<name>` to GET. If an agent parses
   `?format=text` output without `list`, warn the human: it now has `# List` heading lines.
6. **Ask the human** what the first list should be called (it is "Listi" now). Rename it with
   `curl -s -X PATCH -H "Authorization: Bearer <token>" -H 'Content-Type: application/json' -d '{"name":"<new>"}' http://127.0.0.1:8080/api/lists/<id>`
   (id from `GET /api/lists`), or tell them to tap the list chip in the app.

## Verify

- With an agent token: `curl -s -H "Authorization: Bearer <token>" http://127.0.0.1:8080/api/lists`
  shows the lists, and `.../api/items?format=text` shows every old item under `# Listi` (or its new name).
- Ask the human to open the app: list chips appear under the header, and the items are all there.

Then append `0003-lists.md` to `/opt/famtodo/data/updates-applied.txt`.

## Roll back

`sudo systemctl stop famtodo`, check out the noted commit, restore `data/db.json` from the backup
(items added to non-first lists since the update would otherwise all show in one list),
`sudo -u famtodo npm ci --omit=dev`, `sudo systemctl start famtodo`.
