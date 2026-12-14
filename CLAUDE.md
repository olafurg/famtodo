# Fam Todo: notes for coding agents

## Every change ships with an update prompt

The server is updated by the owner's local agent, which has shell access to the Debian box
(`/opt/famtodo`, systemd unit `famtodo`, data in `/opt/famtodo/data`, Cloudflare Tunnel in front).
It does not see this conversation, so every update/PR must include a prompt it can follow.

- Add `updates/NNNN-short-name.md` (next number, zero-padded) in the same commit or PR as the change.
- Follow the format of the existing files: what changed, precautions, exact steps, how to verify,
  how to roll back, and anything the agent must ask the human (never guess, e.g. who is admin).
- Steps must be safe to re-run, and must say how to tell whether this update is already applied.
- If the update needs nothing beyond pull + install + restart, still add a short file saying so.
- In the PR description, under a heading "Prompt for the local agent", put exactly this line
  (as a quote), followed by the full update file in a collapsible <details> block:
  `Update Fam Todo to the latest master. Read updates/README.md, then follow every prompt in updates/ whose number is higher than the last line of /opt/famtodo/data/updates-applied.txt (all of them if the file is missing), in order.`
- Users read the app in Icelandic; prompts and docs are in English.
