#### Add a dashboard extension

1. **Write the page** under `app/(extensions)/extensions/<name>/page.tsx`, starting with `opencals.authenticate.extension('<target>')`, and its actions with `opencals.action.extension('<target>', parse, fn)`. Use the target of the page the action belongs to: a block and an action are two targets, so each has its own server action.
2. **Give the app the record’s view key** in `permissions` in `opencals.app.toml`: `appointments.view`, `orders.view` or `customers.view`. Without it the dashboard doesn’t show the extension.
3. **Declare it** in `opencals.app.toml`: a handle (lower-case letters, digits and hyphens), the target, a title of up to 40 characters (the dashboard shows it with your logo) and the page’s path. The file has the template’s two. The app must be embedded.

   ```toml
   [[extensions]]
   handle = "appointment-note"
   target = "appointment.details.block"
   title = "Booking note"
   path = "/extensions/appointment-note"
   ```

4. **Open a record.** `opencals app dev` applies the file while it runs, and `opencals app deploy` applies it for good. An extension then shows in every store with the app installed, on the next page view, to members whose level opens the app. Open an appointment in the dashboard, and the block appears in its sidebar; the action is under **More actions**, then your app’s name. Edit the page and reload the dashboard page to see the change.

Targets: `appointment.details.block`, `order.details.block`, `customer.details.block`, and the same three pages with `.action`. A page can have one block and up to five actions from each app; an app can declare up to 20. A block is 48 to 300 px high (taller content gets “Show more”); a dialog is 560 px wide, or 720 px with `size = "large"`. An extension can send toasts (shown with your app’s name), open links in a new tab, and open your app’s full page with `useExtension()?.openApp('/path')`; the title bar, sidebar links, confirm dialogs and navigation are for full pages only. The [package docs](https://github.com/letsopencals/app-bridge/tree/main/packages/app-bridge-next#dashboard-extensions) have the details.
