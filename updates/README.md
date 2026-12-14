# Update prompts

Each file here is a prompt for the local agent that runs the server. To update, give the agent:

> Update Fam Todo in /opt/famtodo to the latest `<branch or commit>`. Read `updates/README.md`,
> then follow every prompt in `updates/` whose number is higher than the last line of
> `/opt/famtodo/data/updates-applied.txt` (all of them if the file is missing), in order.

After each prompt is done, the agent appends its file name to `data/updates-applied.txt`.
