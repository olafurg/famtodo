# Update 0006: nicer passkey entries in password managers (app only)

You are updating the Fam Todo server on this Debian machine. Same install facts as in
`updates/0001-node26-passkeys.md`. Apply earlier updates first if needed.

## What changed (no data changes)

- New passkeys are named "<name> · Fam Todo" (was just "<name>"), so they are recognisable in
  1Password, iCloud Keychain etc.
- On each app start, browsers that support it are asked to update the saved passkey's name
  (WebAuthn `signalCurrentUserDetails`). Where unsupported, existing entries keep their old name.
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
- Tell the human: password managers may keep the old name and a missing logo for passkeys saved
  earlier. They can rename the entry by hand (e.g. "Fam Todo") and set the website to
  https://todo.olafurg.com if needed. Passkeys made from now on get the new name.

Then append `0006-passkey-label-icons.md` to `/opt/famtodo/data/updates-applied.txt`.

## Roll back

Check out the noted commit and `sudo systemctl restart famtodo`. Nothing else to undo.
