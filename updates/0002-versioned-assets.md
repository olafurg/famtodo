# Update 0002: versioned asset URLs (fixes blank "Ótengt" screen)

You are updating the Fam Todo server on this Debian machine. Same install facts as in
`updates/0001-node26-passkeys.md` (code in `/opt/famtodo` owned by `famtodo`, systemd unit `famtodo`,
public URL `https://todo.olafurg.com` via Cloudflare Tunnel). Apply 0001 first if it is not applied.

## What changed

After 0001, a phone could get the new `index.html` together with a cached old `app.js`.
The old script crashed and the app showed only "Fam Todo" and "Ótengt".
Now the server links assets as `/app.js?v=<hash>` (also `style.css`, `vendor/webauthn.js`), so a
stale copy is never used. The service worker was bumped to `famtodo-v3`. No data changes, no new
dependencies.

**Already applied?** If `curl -s http://127.0.0.1:8080/ | grep -c 'app.js?v='` prints 1, skip to "Verify".

## Steps

1. `sudo -u famtodo git -C /opt/famtodo fetch origin`, then check out / fast-forward to the branch or
   commit the human named (`git pull --ff-only`). If there are local changes, stop and ask.
2. `cd /opt/famtodo && sudo -u famtodo npm ci --omit=dev`
3. `sudo systemctl restart famtodo` and check `sudo journalctl -u famtodo -n 20 --no-pager`.

## Verify

- `curl -s https://todo.olafurg.com/ | grep -o '/app.js?v=[0-9a-f]*'` prints a versioned URL.
- Check whether Cloudflare caches scripts:
  `curl -sI https://todo.olafurg.com/sw.js | grep -i cf-cache-status`.
  If it says `HIT`, tell the human: Cloudflare is caching `sw.js`, which can delay app updates.
  Suggest a Cloudflare Cache Rule "bypass cache" for `todo.olafurg.com`. Don't change Cloudflare yourself.
- Ask the human to fully close the Home Screen app (swipe it away) and open it again. It should show
  "create a passkey" (first time) or the sign-in screen. If it is still blank: delete the Home Screen
  app, open https://todo.olafurg.com in Safari, sign in, and add it to the Home Screen again.

Then append `0002-versioned-assets.md` to `/opt/famtodo/data/updates-applied.txt`.

## Roll back

Check out the previous commit, `sudo systemctl restart famtodo`. Nothing else to undo.
