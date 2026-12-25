## Before you start

You need:

- **Node.js 22.12 or a later 22, 24, or 26 and later**: the versions Vitest supports
- **An Opencals organization with a store** to install the app on
- **The Opencals CLI**, signed in to your organization:

  ```bash
  npm install -g @opencals/cli
  opencals login
  ```

`opencals app init` made this project and created its app in your organization. It wrote two files:

| File                | What it holds                                                                                     | Commit it? |
| ------------------- | ------------------------------------------------------------------------------------------------- | ---------- |
| `opencals.app.toml` | The app’s settings in Opencals: its name, addresses, permissions and extensions                   | Yes        |
| `.env.local`        | The app’s client id and its secrets, for your computer only. Opencals shows each secret only once | Never      |

Someone who clones the project copies `.env.example` to `.env.local` and fills it in. The app’s page in your organization shows the client id and makes new secrets.
