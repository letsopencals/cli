# Opencals CLI

The command line for developers who build on [Opencals](https://opencals.com).

| Package | What it is |
|---|---|
| [`@opencals/cli`](packages/cli/README.md) | The `opencals` command |

It is ESM only and runs on Node 20 or later. While its version is 0.x, a minor release may change how a command works
and a patch release may not.

## Working on it

Building needs Node 22.18 or later (the build tool's requirement, not the CLI's).

```bash
npm ci
npm run typecheck
npm test
node packages/cli/dist/opencals.js --help
```

`npm test` builds first. The end-to-end tests run the built command against a fake server, in a temporary home folder,
with a fake keychain and a fake browser. They fail if the CLI starts any other program, or prints a token, a sign-in
code or a verifier.

| Command | What it does |
|---|---|
| `npm run check:tarballs` | Packs a fresh clone, installs the tarball in an empty folder and runs the end-to-end tests against it, on this Node and on Node 20 |
| `npm run scan:release` | Looks for secrets and private references in the files, the history and the tarballs (needs `gitleaks`) |
| `npm run scan:before-release` | The same scan, but it fails without a list of extra terms (see Releasing) |

### Adding a command

Write a `Command` in `packages/cli/src/commands` and add it to the list in `commands/index.ts`. Its `words` are what the
person types, so `['app', 'deploy']` is `opencals app deploy`. The help, `--json`, `--no-input` and the exit codes come
with it. Print only through `output` and the returned result: they keep `--json` to one document, and take out secrets
and control characters.

The CLI has no runtime dependencies, because people run it with their credentials. Please keep it that way where you can.

## Releasing

1. Every change that users notice comes with a changeset: `npm run changeset`.
2. `npm run version-packages` turns the changesets into a new version and updates the changelog. Merge that as a pull
   request.
3. Run `npm run scan:before-release` by hand. `RELEASE_DENYLIST_FILE` names a file kept outside the repository with extra
   terms to refuse, one per line; the script fails when it isn't set or holds no terms. Keep those terms out of CI,
   where the log would show which lines match.
4. Run the **Release** workflow on `main`. It checks and packs the package, then stages it on npm.
5. A maintainer approves it on npm with two-factor authentication.

## License

[MIT](LICENSE)
