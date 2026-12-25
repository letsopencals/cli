# @opencals/create-app

Start an app for [Opencals](https://opencals.com) in one command.

```bash
npm install -g @opencals/cli
opencals login

npm create @opencals/app@latest my-app
```

It copies the app template into a new folder, creates the app in your organization, and writes its settings and secrets.
It is the same as `opencals app init my-app`, and takes the same arguments. npm needs `--` before options:

```bash
npm create @opencals/app@latest my-app -- --name "My App"
```

Needs Node 20 or later. The [CLI's README](https://github.com/letsopencals/cli/tree/main/packages/cli#readme) has the
rest.

## License

[MIT](LICENSE)
