# Update 0004: shorter update message (docs only)

Nothing changes on the server. `updates/README.md` now gives a shorter message for starting an update:

> Update Fam Todo to the latest master. Read updates/README.md, then follow every prompt in updates/ whose number is higher than the last line of /opt/famtodo/data/updates-applied.txt (all of them if the file is missing), in order.

**Already applied?** If `updates-applied.txt` lists `0004-update-message.md`, you are done.

## Steps

1. `sudo -u famtodo git -C /opt/famtodo fetch origin` and fast-forward to master (`git pull --ff-only`).
   If there are local changes, stop and ask.
2. No install or restart is needed.

## Verify

`sudo -u famtodo git -C /opt/famtodo log -1 --oneline` shows the new commit.

Then append `0004-update-message.md` to `/opt/famtodo/data/updates-applied.txt`.

## Roll back

Nothing to roll back.
