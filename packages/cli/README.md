# @opencals/cli

Sign in to [Opencals](https://opencals.com) from the terminal.

```bash
npm install -g @opencals/cli
opencals login
```

Needs Node 20 or later. It has no dependencies, collects no usage data and never checks for updates on its own.

## Commands

| Command | What it does |
|---|---|
| `opencals login` | Signs in for one organization, by approving this computer in the browser |
| `opencals whoami` | Shows who is signed in, and for which organization |
| `opencals logout` | Ends the login on the server and deletes it here |

Every command takes these options:

| Option | What it does |
|---|---|
| `--json` | Prints the result, or the error, as one JSON document on stdout. Messages go to stderr |
| `--no-input` | Never asks anything or opens a browser; fails instead |
| `--server <address>` | Uses another Opencals server |
| `--help`, `-h` | Shows help |
| `--version`, `-v` | Shows the version |

| Exit code | Meaning |
|---|---|
| 0 | Done |
| 1 | Failed |
| 2 | Wrong usage |
| 3 | Changes need confirmation |

An error in JSON is `{ "error": { "code": "not_signed_in", "message": "…" } }`. Use the code in scripts; the message may
change.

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

## In CI

Create a deploy token on the app's page in the dashboard and set it as `OPENCALS_DEPLOY_TOKEN`, from your CI's secrets.
It is read from the environment only, and is used instead of a saved login when both are there. `opencals logout` never
ends it; remove it in the dashboard.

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
each. Signing in also needs that server's dashboard:

```bash
opencals login --server http://localhost:3000 --dashboard http://localhost:8010
```

`OPENCALS_DASHBOARD` goes with `OPENCALS_SERVER`. Addresses must use https, except on `localhost` and `127.0.0.1`. The
CLI never takes a server from a file in the current folder, so a project you downloaded can't send your login elsewhere.

## License

[MIT](LICENSE)
