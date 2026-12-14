# Update 0005: swipe to delete, handle on the right (app only)

You are updating the Fam Todo server on this Debian machine. Same install facts as in
`updates/0001-node26-passkeys.md`. Apply earlier updates first if needed.

## What changed (only the web app; no data or API changes)

- Item rows: the check circle is on the left, the drag handle (⋮⋮) moved to the right.
  The same goes for rows in the ☰ lists drawer.
- Touch: swipe an item left to delete it. An "Afturkalla" (undo) bar shows for 5 seconds; the
  delete is sent to the server after that (or right away if the app is closed).
- Mouse: the × delete button shows when hovering a row.
- Swiping sideways to switch lists was removed (it clashed with swipe to delete); use ☰.
- Fixes taps being lost when an update from someone else arrived mid-tap.

**Already applied?** If `grep -c "Afturkalla" /opt/famtodo/public/index.html` prints 1, skip to "Verify".

## Steps

1. `sudo -u famtodo git -C /opt/famtodo fetch origin` and fast-forward to master (`git pull --ff-only`).
   Note the previous commit first (`git rev-parse HEAD`) for rollback. If there are local changes, stop and ask.
2. `cd /opt/famtodo && sudo -u famtodo npm ci --omit=dev`
3. `sudo systemctl restart famtodo`; `sudo journalctl -u famtodo -n 20 --no-pager` shows `Fam Todo on ...`.

## Verify

- `curl -s http://127.0.0.1:8080/ | grep -c Afturkalla` prints 1.
- Tell the human: fully close and reopen the Home Screen app, then try swiping an item left and tapping
  "Afturkalla".

Then append `0005-swipe-to-delete.md` to `/opt/famtodo/data/updates-applied.txt`.

## Roll back

Check out the noted commit and `sudo systemctl restart famtodo`. Nothing else to undo.
