## Deploy

The app runs on any host that runs Next.js: Vercel, or any Node.js server with `npm run build` and `npm start`.

1. Set every variable from `.env.example` in the host’s settings, with the deployed address as `APP_BASE_URL`. `OPENCALS_DASHBOARD_URL` is required in every environment, and `OPENCALS_TOKEN_KEY` in production.
2. Pass your own `AppStorage` in `opencals.server.ts` (see [Storage in production](#storage-in-production)).
3. Set `url` in `opencals.app.toml` to the deployed address, and apply it:

   ```bash
   opencals app deploy
   ```

`opencals app dev` points the app at your computer. To go on working on it once others use it, create a second app for development and keep its settings in a file of their own, such as `opencals.app.local.toml`: `opencals app link --config local`.
