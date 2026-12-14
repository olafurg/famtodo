# Update 0001: Node 26, web-push 4, passkey sign-in

You are updating the Fam Todo server on this Debian machine. Work carefully, explain what you do,
and stop and ask the human when this prompt says to ask, or when something looks different from
what is described here.

## What changed

1. **Node 26 is required** (current LTS). The app will not start on older Node, because
   `web-push` 4 is ESM-only and `package.json` declares `engines.node >= 26`.
2. **Sign-in is now passkeys.** Old per-device keys (`data/devices.json`, links with `?k=`) are gone.
   On first start the server converts `devices.json` automatically:
   - each name becomes a user, each old key becomes a one-time link valid 90 days,
   - push subscriptions move to the new users,
   - `devices.json` is renamed `devices.json.migrated`, and `data/auth.json` is created.
   After this, **nobody is admin**, and **old keys no longer work for the API** (agents need a token).
3. Adding an item whose text matches a done item now unchecks that item instead of duplicating it.

Facts about this install: code in `/opt/famtodo` (owned by user `famtodo`), systemd unit `famtodo`
(runs `/usr/bin/node server.js`), data in `/opt/famtodo/data`, public URL `https://todo.olafurg.com`
via Cloudflare Tunnel. Run git, npm and the app's CLI as `famtodo` (`sudo -u famtodo ...`)
so file ownership stays right.

**Already applied?** If `/opt/famtodo/data/auth.json` exists and `node -v` is v26 or newer,
skip to "Verify".

## Steps

1. **Back up data** (it holds the list, push keys and device keys):
   `sudo cp -a /opt/famtodo/data /opt/famtodo/data.bak-0001-$(date +%Y%m%d%H%M)`
   Note the current commit for rollback: `sudo -u famtodo git -C /opt/famtodo rev-parse HEAD`.

2. **Read the old device list** and show it to the human:
   `sudo cat /opt/famtodo/data/devices.json` (show only names, never the keys).
   **Ask the human:**
   - Which name is them (to become admin)?
   - Which names are agents or scripts rather than people (for example OpenClaw)?

3. **Node 26.** Check `/usr/bin/node -v`. If it is below v26, install Node 26 from NodeSource or
   nodejs.org so that `/usr/bin/node` is v26 (the systemd unit uses that path). Tell the human
   which method you are using before installing. Confirm with `/usr/bin/node -v`.

4. **Get the code:**
   `sudo -u famtodo git -C /opt/famtodo fetch origin`
   then check out the branch or commit the human named, for example
   `sudo -u famtodo git -C /opt/famtodo checkout <branch> && sudo -u famtodo git -C /opt/famtodo pull --ff-only`.
   If the working tree has local changes, stop and ask.

5. **Install dependencies:** `cd /opt/famtodo && sudo -u famtodo npm ci --omit=dev`

6. **Restart:** `sudo systemctl restart famtodo`, then
   `sudo journalctl -u famtodo -n 30 --no-pager`.
   Expect `Migrated N device key(s) to users` and `Fam Todo on http://127.0.0.1:8080`.
   If the service fails to start, go to "Roll back".

7. **Make the human admin** (name from step 2):
   `cd /opt/famtodo && sudo -u famtodo node server.js admin "<name>"`

8. **Agents.** For each agent name from step 2:
   - `sudo -u famtodo node server.js token "<name>"` (prints the token once),
   - `sudo -u famtodo node server.js remove "<name>"` (it was converted into a person user),
   - put the new token wherever that agent keeps its Fam Todo key; it is sent as
     `Authorization: Bearer <token>`. If **you** are that agent, update your own config.
     Never print the token in chat logs beyond what is needed to store it.

9. **Tell the human what happens next for people:** each person opens the app (or their old link,
   or the installed Home Screen app) and is asked to create a passkey once per device. Links expire
   after 90 days; after that an admin makes a new one in the app (👤 menu) or with
   `node server.js invite "<name>"`.

## Verify

- `sudo -u famtodo node server.js users` lists everyone; the human is `admin`.
- `curl -s https://todo.olafurg.com/api/items` returns `{"error":"Ekki innskráð(ur)"}` (401).
- With an agent token: `curl -s -H "Authorization: Bearer <token>" https://todo.olafurg.com/api/items?format=text`
  lists the items.
- `curl -s -o /dev/null -w '%{http_code}\n' https://todo.olafurg.com/vendor/webauthn.js` prints 200.
- Ask the human to open https://todo.olafurg.com on their phone and create a passkey, then
  check that the 👤 menu shows the admin panel.

Then append `0001-node26-passkeys.md` to `/opt/famtodo/data/updates-applied.txt`.

## Roll back

1. `sudo systemctl stop famtodo`
2. `sudo -u famtodo git -C /opt/famtodo checkout <commit noted in step 1>`
3. Restore data: move `/opt/famtodo/data` aside and copy the backup back to `/opt/famtodo/data`
   (this brings back `devices.json`; anything added to the list since the update is lost).
4. `cd /opt/famtodo && sudo -u famtodo npm ci --omit=dev && sudo systemctl start famtodo`
   (the old version runs on Node 26 too, so Node does not need downgrading).
5. Tell the human what failed, with the journal output.
