# Update 0007: list rows no longer jump on hover (app only)

You are updating the Fam Todo server on this Debian machine. Same install facts as in
`updates/0001-node26-passkeys.md`. Apply earlier updates first if needed.

## What changed (no data changes)

On a computer, hovering a list item showed the × (delete) button by adding it to the layout, which
narrowed the text and made the row jump. The button now always keeps its space on mouse devices and
only becomes visible on hover. CSS only; the versioned asset URL picks it up automatically.

**Already applied?** If `curl -s http://127.0.0.1:8080/style.css | grep -c 'visibility: hidden'`
prints 1 or more, skip to "Verify".

## Steps

1. Note the current commit (`sudo -u famtodo git -C /opt/famtodo rev-parse HEAD`), then
   `sudo -u famtodo git -C /opt/famtodo fetch origin` and fast-forward to master (`git pull --ff-only`).
   If there are local changes, stop and ask.
2. `cd /opt/famtodo && sudo -u famtodo npm ci --omit=dev`
3. `sudo systemctl restart famtodo`; `sudo journalctl -u famtodo -n 20 --no-pager` shows `Fam Todo on ...`.

## Verify

- `curl -s https://todo.olafurg.com/style.css | grep -c 'visibility: hidden'` prints 1 or more.
- Tell the human to reload the app on a computer and hover a few items: rows should stay still.

Then append `0007-steady-hover.md` to `/opt/famtodo/data/updates-applied.txt`.

## Roll back

Check out the noted commit and `sudo systemctl restart famtodo`. Nothing else to undo.
