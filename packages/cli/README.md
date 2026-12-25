# @opencals/cli

Create [Opencals](https://opencals.com) apps and work on them from the terminal.

```bash
npm install -g @opencals/cli
opencals login
opencals app init my-app
```

Needs Node 20 or later. It has one dependency, which reads TOML and has none itself. It collects no usage data and never checks for updates on its own.

## Commands

| Command | What it does |
|---|---|
| `opencals login` | Signs in for one organization, by approving this computer in the browser |
| `opencals whoami` | Shows who is signed in, and for which organization |
| `opencals logout` | Ends the login on the server and deletes it here |
| `opencals app init [dir]` | Starts a new app: copies the template and creates the app in your organization |
| `opencals app link` | Links this folder to an app you have, and writes its settings into the configuration file |
| `opencals app pull` | Writes the app's live settings into the configuration file |
| `opencals app validate` | Checks the configuration file, without signing in |
| `opencals app dev` | Runs the app on this computer, behind a tunnel, and points the app in Opencals at it |
| `opencals app diff` | Shows what a deploy would change |
| `opencals app deploy` | Shows the changes, asks, and applies the configuration file to the app |
| `opencals app versions` | Lists the versions of the app's configuration |
| `opencals app rollback <number>` | Goes back to an earlier version, by making a new one like it |

Every command takes these options:

| Option | What it does |
|---|---|
| `--json` | Prints the result, or the error, as one JSON document on stdout. Messages go to stderr |
| `--no-input` | Never asks anything or opens a browser; fails instead. `app dev` runs its command without asking |
| `--server <address>` | Uses another Opencals server |
| `--help`, `-h` | Shows help |
| `--version`, `-v` | Shows the version |

| Exit code | Meaning |
|---|---|
| 0 | Done |
| 1 | Failed |
| 2 | Wrong usage, or an invalid configuration file |
| 3 | Changes need confirmation |

An error in JSON is `{ "error": { "code": "not_signed_in", "message": "…" } }`. Use the code in scripts; the message may
change.

Loaders, boxes and lists to choose from appear only in a terminal. In a pipe, in CI, with `--json` or with `TERM=dumb`
the output is plain text. `NO_COLOR=1` turns the colors off, and `FORCE_COLOR=1` turns them on for plain text.

## Signing in

`opencals login` prints a short code and opens the dashboard. Check that the page shows the same code, choose the
organization and approve. The browser then hands the approval to the CLI on your own computer.

Never send the address from your terminal or your browser's address bar to anyone, and don't approve a sign-in you
didn't start yourself.

A login ends after 30 days without use, and after 90 days at the latest. You see and remove your logins under **CLI
access** in the organization's settings.

**Over SSH:** choose a port, forward it, and open the printed address in the browser on your own computer.

```bash
ssh -L 8976:127.0.0.1:8976 you@example.com
opencals login --port 8976
```

## Your app

`opencals app init` asks for a name, copies the template into a new folder and creates the app. `--name`, `--handle` and
the folder answer in advance; the handle can't be changed later. It writes two files:

- `opencals.app.toml`: the app's settings. Commit it.
- `.env.local`: the client id, the client secret, the webhook secret and a new key for stored tokens. Only you can read
  it, and git ignores it. Opencals shows the secrets only this once.

It never runs npm or git for you. `npm create @opencals/app@latest` does the same as `opencals app init`.

For an app you have already, run `opencals app link` in its folder and choose it, or name it with `--client-id`.

After a change in the dashboard, `opencals app pull` brings the file up to date. The file then holds exactly the live
settings: comments and everything else in it are lost, except `[dev]`. A `[dev]` that can't be read is lost too, and you
are told so first. When only the version is new, the rest of the file stays as it is. `link` and `pull` show the difference and ask before they replace a file, so a change needs a terminal.
Without one they exit with 3.

`--config <name>` works with `opencals.app.<name>.toml` instead, for example for a second app that you develop on.

### Working on it

```bash
opencals app dev
```

This opens a tunnel to your computer, starts the `command` under `[dev]` and points the app in Opencals at the tunnel,
with the path of your `url`. It then prints the app's address and a link to install the app on a store. Each time you save the configuration file, it
is applied. A file with a mistake is reported and changes nothing. Changes under `[dev]` count from the next start.

- **Which app:** use one that only your organization's own stores have. Opencals refuses an app that is listed, or that a
  store outside your organization has. `app dev` changes the app's live settings without asking, but makes no version.
- **The command** comes from the project, so the CLI shows it and asks before it runs in a folder for the first time, and
  again when it changed. `--no-input` runs it without asking.
- **What it gets:** `APP_BASE_URL` (the tunnel), `OPENCALS_CLIENT_ID`, `OPENCALS_API_URL`, `OPENCALS_DASHBOARD_URL` and
  `PORT`, next to your own environment. The client secret stays in your `.env.local`. The command must listen on the
  port in `PORT`.
- **The port:** a free one, picked anew each time from 10000 to 32767. `next dev` and many others follow `PORT` by
  themselves. For a tool that takes an option, put it in the command: `vite --port $PORT` (`%PORT%` on Windows). For a dev
  server that can only use one port, set `port` under `[dev]`.
- **Stopping:** Ctrl+C ends everything it started. The app still points at the closed tunnel until the next
  `opencals app dev` or `opencals app deploy`.

The tunnel is a Cloudflare quick tunnel, which needs no account. Anyone with its address can reach your dev server while
it runs. The first run downloads `cloudflared` from its GitHub release into `~/.cache/opencals-cli` (on Windows
`%LOCALAPPDATA%\opencals-cli\cache`). The CLI knows the hash of that one version and checks it before every run. It
doesn't use a `cloudflared` or a cloudflared configuration you have already. Quick tunnels have no guaranteed uptime and
don't carry server-sent events.

To use another tunnel, set `port` under `[dev]`, run the tunnel to that port and give its address. Nothing is downloaded then:

```bash
opencals app dev --tunnel-url https://my-tunnel.example.com
```

### The configuration file

`opencals.app.toml` is the app's complete configuration. A setting that isn't in the file is one the app doesn't have.
It never holds a secret: a command stops when it finds one.

```toml
schema = 1
client_id = "oc_client_…"
pulled_version = 12
name = "Meeting Notes"
description = "Notes on every booking"
url = "https://meeting-notes.example.com"
embedded = true
redirect_urls = ["/auth/callback"]
compliance_url = "/api/compliance"

[access]
modes = ["personal"]
permissions = ["appointments.view"]

[[extensions]]
handle = "add-note"
target = "appointment.details.action"
title = "Add note"
path = "/extensions/add-note"
size = "large"

[dev]
command = "npm run dev"
```

| Key | Needed | What it is |
|---|---|---|
| `schema` | Yes | The version of the file's format: `1` |
| `client_id` | Yes | The app the file belongs to |
| `pulled_version` | | The app's version at the last `link` or `pull`. Written by the CLI |
| `name` | Yes | Up to 100 characters |
| `description` | | Up to 500 characters |
| `url` | When embedded | The app's address, which the dashboard opens |
| `embedded` | Yes | Whether the app opens inside the dashboard |
| `redirect_urls` | Yes | Where a sign-in may return to: up to 5, or `[]` |
| `compliance_url` | | Where Opencals sends requests to erase data |
| `access.modes` | Yes | `"store"` for the store's own access, `"personal"` for each member's, or both |
| `access.permissions` | Yes | The permissions the app asks for: up to 100, or `[]`. Opencals adds the ones they need |
| `extensions` | | What the app shows on the dashboard's own pages: up to 20 |
| `extensions.handle` | Yes | Its own name in the file: `a-z`, `0-9` and hyphens |
| `extensions.target` | Yes | `appointment`, `order` or `customer`, then `.details.block` or `.details.action`. Each page takes one block and up to 5 actions |
| `extensions.title` | Yes | Up to 40 characters |
| `extensions.path` | Yes | Its page in the app |
| `extensions.size` | | For an action: `"default"` or `"large"` |
| `dev.command` | With `[dev]` | How to start the dev server. Opencals never gets it |
| `dev.port` | | The one port the dev server can use. Without it, `app dev` picks a free one |

`redirect_urls` and `compliance_url` take full addresses, or paths, which start from the origin of `url`. Addresses must use
https, except on `localhost` and `127.0.0.1`. `compliance_url` always needs https, so a path there waits until `url` is
your app's public address: `validate` tells you, and nothing can be deployed before.

`[webhooks]` can't be declared in the file yet.

Your editor can check the file as you type, with the schema in this package. For editors that use Taplo, such as VS Code
with Even Better TOML, put this on the first line:

```toml
#:schema https://unpkg.com/@opencals/cli/schema/opencals.app.schema.json
```

### Deploying

`opencals app deploy` compares the file with the live app, shows what would change and what it means for the stores that
have the app, and asks. A removal has to be confirmed by typing the app's handle. Every deploy makes a new version;
`--message` says why.

```
Meeting Notes (14 stores): changes to version 12

  ~ url         https://old.example.com → https://app.example.com
  + permission  orders.view     14 stores must approve it before the app gets it
  - permission  customers.view  removed from 14 stores now

This removes 1 thing. Type the app's handle, meeting-notes, to continue:
```

These options answer in advance. Without a terminal, `deploy` exits with 3 and names the ones it misses:

| Option | What it allows |
|---|---|
| `--allow-updates` | Settings that are added or changed |
| `--allow-deletes` | The same, and settings that are removed |
| `--overwrite-dashboard-edits` | Undoing what was changed in the dashboard, or by a rollback, since the last deploy or pull |

Exactly what was shown is applied. When the app changes in between, `deploy` shows the new changes and asks again, or
stops without a terminal. When a change isn't confirmed, or a rule of Opencals blocks it, it exits with 1. If the
connection is lost, run it again: it only applies what is still missing.

`opencals app diff` only shows the changes, and exits with 0 also when there are some. With `--json`, `status` is
`changes` or `no_changes`.

### Going back

`opencals app versions` lists the last 20 versions, or as many as `--limit` says. "found live" marks settings that no
version had, such as the ones `opencals app dev` leaves. `opencals app rollback 12` shows what going back changes, asks
like `deploy`, and makes a new version like version 12. Permissions that come back wait for each store's approval again;
`--keep-permissions` leaves them as they are now.

The file still has the newer settings after a rollback, so run `opencals app pull`. Until then the next deploy stops
rather than bring them back. A rollback changes the app's settings, not your code.

## In CI

Create a deploy token on the app's page in the dashboard and set it as `OPENCALS_DEPLOY_TOKEN`, from your CI's secrets.
It works for its one app: `diff`, `deploy`, `versions` and `pull`. `init`, `link` and `rollback` need a login.
It is read from the environment only, and is used instead of a saved login when both are there. `opencals logout` never
ends it; remove it in the dashboard.

For GitHub Actions, with the token as a secret of an environment that only the main branch may use:

```yaml
name: Deploy the app's settings

on:
  push:
    branches: [main]
    paths: [opencals.app.toml]

permissions:
  contents: read

concurrency: opencals-app

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: production
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npx --yes @opencals/cli@0.1.0 app deploy --allow-updates
        env:
          OPENCALS_DEPLOY_TOKEN: ${{ secrets.OPENCALS_DEPLOY_TOKEN }}
```

Deploy from the main branch only. Never run a deploy on pull requests from forks, and never give them the token: whoever
opens one decides what runs. `opencals app validate` needs no token, so it is safe to run there.

With only `--allow-updates`, a removal or a change made in the dashboard stops the job with exit code 3. Look at it, and
deploy it from your own terminal. The version records the commit that GitHub, GitLab, Bitbucket, CircleCI or Vercel says it
runs for.

## Where logins are kept

| System | Place |
|---|---|
| macOS | The login keychain |
| Linux | The desktop's keyring, when `secret-tool` (libsecret) is installed and works |
| Windows, or when there is no working keychain | A file: `~/.config/opencals-cli` (or `$XDG_CONFIG_HOME/opencals-cli`), on Windows `%LOCALAPPDATA%\opencals-cli` |

On macOS and Linux only you can read the file, and on Windows your user profile protects it. The CLI refuses a folder
that other people can write to, and doesn't change its permissions for you. It says which place it used.

A keychain protects a login on a lost disk or in a backup. It doesn't protect it from other programs you run yourself.

## Another server

`--server`, or `OPENCALS_SERVER` in your environment, chooses another Opencals server. Logins are kept separately for
each. `login`, `app init` and `app dev` also need that server's dashboard:

```bash
opencals login --server http://localhost:3000 --dashboard http://localhost:8010
```

`OPENCALS_DASHBOARD` goes with `OPENCALS_SERVER`. Addresses must use https, except on `localhost` and `127.0.0.1`. The
CLI never takes a server from a file in the current folder, so a project you downloaded can't send your login elsewhere.

## License

[MIT](LICENSE)
