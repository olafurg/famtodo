# Update 0006: favicon, passkey name sync (app only)

You are updating the Fam Todo server on this Debian machine. Same install facts as in
`updates/0001-node26-passkeys.md`. Apply earlier updates first if needed.

## What changed (no data changes)

- On each app start, browsers that support it are told the user's current name for their saved
  passkey (WebAuthn `signalCurrentUserDetails`), so if a user's name is changed, the saved passkey
  follows in password managers that support it.
- `/favicon.ico` and `/apple-touch-icon.png` now exist, so password managers and browsers can find a logo.

**Already applied?** If `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/favicon.ico` prints 200, skip to "Verify".

## Steps

1. Note the current commit (`sudo -u famtodo git -C /opt/famtodo rev-parse HEAD`), then
   `sudo -u famtodo git -C /opt/famtodo fetch origin` and fast-forward to master (`git pull --ff-only`).
   If there are local changes, stop and ask.
2. `cd /opt/famtodo && sudo -u famtodo npm ci --omit=dev`
3. `sudo systemctl restart famtodo`; `sudo journalctl -u famtodo -n 20 --no-pager` shows `Fam Todo on ...`.

## Verify

- Through the tunnel, both print 200:
  `curl -s -o /dev/null -w '%{http_code}\n' https://todo.olafurg.com/favicon.ico` and
  `curl -s -o /dev/null -w '%{http_code}\n' https://todo.olafurg.com/apple-touch-icon.png`
- Tell the human: 1Password titles passkey items by domain and uses its own icon database, so the
  entry stays "olafurg.com" with a letter icon. They can rename it by hand (e.g. "Fam Todo").

Then append `0006-passkey-label-icons.md` to `/opt/famtodo/data/updates-applied.txt`.

## Roll back

Check out the noted commit and `sudo systemctl restart famtodo`. Nothing else to undo.
