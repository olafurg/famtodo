# Update 0010: short notes on tasks (app + server, small data addition)

You are updating the Fam Todo server on this Debian machine. Same install facts as in
`updates/0001-node26-passkeys.md`. Apply earlier updates first if needed.

## What changed

- A task can have a short note (one line, up to 200 characters, links count as just their site name).
  Tap a task's text, then "+ Minnispunktur". The list shows one cut-off line under the task; tap it to
  see all of it, tap again to edit. Links in notes open in a new tab.
- Data: an item may get a `note` field (text; absent = no note). Nothing is migrated.
- Changing a note sets the item's `editedAt`, so it counts for the "Síðast breytt" sort.
- API: `POST /api/items` and `PATCH /api/items/:id` accept `"note"` (`""` or `null` removes it).
  `GET /api/items?format=text` prints a note on its own indented line under the item. If something on
  this machine parses that text output line by line, tell the human.
- Older server versions ignore the new field, so rolling back is safe.

**Already applied?** If `curl -s http://127.0.0.1:8080/app.js | grep -c 'function noteEl'` prints 1,
the running server has it: skip to "Verify".

## Precautions

Back up the data first: `sudo cp -a /opt/famtodo/data /opt/famtodo/data.bak-0010`
(skip if that folder already exists).

## Steps

1. Note the current commit (`sudo -u famtodo git -C /opt/famtodo rev-parse HEAD`), then
   `sudo -u famtodo git -C /opt/famtodo fetch origin` and fast-forward to master (`git pull --ff-only`).
   If there are local changes, stop and ask.
2. `cd /opt/famtodo && sudo -u famtodo npm ci --omit=dev`
3. `sudo systemctl restart famtodo`; `sudo journalctl -u famtodo -n 20 --no-pager` shows `Fam Todo on ...`
   and no errors.

## Verify

- `curl -s https://todo.olafurg.com/app.js | grep -c 'function noteEl'` prints 1.
- Tell the human: reload the app, tap a task's text, tap "+ Minnispunktur", write something with a link
  and press Enter. The note shows under the task and the link opens. Do not add notes to their tasks yourself.

Then append `0010-task-notes.md` to `/opt/famtodo/data/updates-applied.txt`.

## Roll back

Check out the noted commit, `sudo -u famtodo npm ci --omit=dev`, `sudo systemctl restart famtodo`.
Notes stay in `db.json` but the old version doesn't show them; they come back if you update again.
Only restore `data.bak-0010` if the human asks, since it would drop changes made since the update.
