# Update 0009: list sorting with undo (app + server, small data addition)

You are updating the Fam Todo server on this Debian machine. Same install facts as in
`updates/0001-node26-passkeys.md`. Apply earlier updates first if needed.

## What changed

- A ⇅ button in the header sorts the list on screen for everyone on it: own order (the default,
  as before), A–Ö, date added or date last edited, each ascending or descending. The sort stays on
  until someone changes it. A toast with "Afturkalla" undoes a sort change for 5 seconds.
- Data: a list may get a `sort` field (`{ "by": "alpha"|"added"|"edited", "dir": "asc"|"desc" }`,
  absent = own order). Items get `editedAt` when their text changes and `addedAt` when a checked-off
  item is re-added. Nothing is migrated: old items without these fall back to `createdAt`.
  The manual order (`pos`) is never changed by sorting.
- API: `PATCH /api/lists/:id` accepts `{"sort": {...}}` or `{"sort": null}` (see README).
- Older server versions ignore the new fields, so rolling back is safe.

**Already applied?** If `grep -c "cleanSort" /opt/famtodo/server.js` prints 1 or more and
`systemctl show famtodo -p ActiveEnterTimestamp` is later than the file's commit time
(`git -C /opt/famtodo log -1 --format=%cd -- server.js`), skip to "Verify".

## Precautions

Back up the data first: `sudo cp -a /opt/famtodo/data /opt/famtodo/data.bak-0009`
(skip if that folder already exists).

## Steps

1. Note the current commit (`sudo -u famtodo git -C /opt/famtodo rev-parse HEAD`), then
   `sudo -u famtodo git -C /opt/famtodo fetch origin` and fast-forward to master (`git pull --ff-only`).
   If there are local changes, stop and ask.
2. `cd /opt/famtodo && sudo -u famtodo npm ci --omit=dev`
3. `sudo systemctl restart famtodo`; `sudo journalctl -u famtodo -n 20 --no-pager` shows `Fam Todo on ...`
   and no errors.

## Verify

- `curl -s https://todo.olafurg.com/ | grep -c sortBtn` prints 1.
- If you have an API token (`$TOKEN`, ask the human for one; don't create one just for this):
  `curl -s -H "Authorization: Bearer $TOKEN" https://todo.olafurg.com/api/lists` shows a `"sort"` field on each list
  (`null` unless someone sorted it). Do not change any list's sort yourself.
- Tell the human: reload the app, tap ⇅, pick A–Ö, check the list sorts and "Afturkalla" puts it back.

Then append `0009-list-sorting.md` to `/opt/famtodo/data/updates-applied.txt`.

## Roll back

Check out the noted commit, `sudo -u famtodo npm ci --omit=dev`, `sudo systemctl restart famtodo`.
The new fields stay in `db.json` but the old version ignores them; lists show in their own order again.
Only restore `data.bak-0009` if the human asks, since it would drop changes made since the update.
