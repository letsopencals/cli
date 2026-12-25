## Run it locally

1. Install the packages and start the app:

   ```bash
   npm install
   opencals app dev
   ```

   The dashboard frames your app from a public https address, and Opencals sends webhooks to it. `opencals app dev` opens a tunnel that gives you one, starts the dev server, and points the app at the tunnel while it runs.

2. Open the install link it prints, and install the app on your store.
3. Open the app from **Apps** in the dashboard sidebar.

Opened outside the dashboard, the app shows “Open this app from your Opencals dashboard.” That’s expected: only the dashboard sends a session token.

To receive webhooks locally, subscribe the app to `appointments/created` with the address `<APP_BASE_URL>/api/webhooks`.

### The app’s settings

`opencals.app.toml` is the app’s complete configuration in Opencals. A setting you remove from it is removed from the app with the next deploy. Paths in it start from `url`.

| Command                 | What it does                                                            |
| ----------------------- | ----------------------------------------------------------------------- |
| `opencals app validate` | Checks the file, without signing in                                     |
| `opencals app diff`     | Shows what a deploy would change                                        |
| `opencals app deploy`   | Shows the same, asks, and applies it                                    |
| `opencals app pull`     | Writes the live settings into the file, after a change in the dashboard |

The [CLI’s README](https://github.com/letsopencals/cli/tree/main/packages/cli#the-configuration-file) lists every key.

### The app’s public address

`APP_BASE_URL` is the address the app is reached at from outside. `opencals app dev` sets it to the tunnel’s address. In `next dev`, `withOpencals` in `next.config.ts` adds its host to Next’s `allowedDevOrigins`, so the dev server answers the script and hot-reload requests that come through the tunnel. When your code needs a full address of its own, such as an OAuth redirect URL, build it from `APP_BASE_URL` too, not from the request, which can carry the local address behind a tunnel.
