# Demonstration server and automatic deployment

A single EC2 instance (Amazon Linux 2023) for demonstrations. It is not a production setup: that is P0-10 and P9-01.

## On the server

- The repository is in `~/mst-venture`; settings are in its `.env` (never committed).
- The database is a MongoDB Atlas cluster (`MONGODB_URI`). Redis and file storage run in Docker.
- pm2 runs `api`, `worker`, `web`, `portal` and `driver`. `pm2 ls`, `pm2 logs`.

## Automatic deployment

After the *CI* workflow passes on a push to `main`, the *Deploy* workflow connects to the server and runs `infra/deploy.sh`: fetch, install, stop the apps, build, migrate, start, check health. Expect several minutes of downtime. It can also be started by hand in the *Actions* tab.

In the GitHub repository, under *Settings > Secrets and variables > Actions*:

| Kind | Name | Value |
|---|---|---|
| Variable | `EC2_HOST` | The server's public address. Without it the workflow does nothing |
| Variable | `EC2_KNOWN_HOSTS` | `<address> ssh-ed25519 <the server's host key>` |
| Secret | `EC2_SSH_KEY` | The private deploy key, whole file |

Use a key made for this purpose, never the instance's own key pair. On the server its line in `~/.ssh/authorized_keys` starts with `restrict,command="bash /home/ec2-user/mst-venture/infra/deploy.sh"`, so it can do nothing but deploy.

GitHub's runners have changing addresses, so the security group must allow port 22 from anywhere. Sign-in is by key only.

If the public address changes: update `EC2_HOST`, `EC2_KNOWN_HOSTS` and the addresses in the server's `.env`, then deploy again (the web apps have the API address built in). An Elastic IP avoids this.
