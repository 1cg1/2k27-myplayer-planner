# tools

Repository-level tooling.

## `package.mjs`

Builds the minimal static deploy folder from the browser runtime files only, preserving the
sibling package layout:

```bash
node tools/package.mjs
node tools/package.mjs --out /path/to/site
# or: npm run package
```

It writes `dist/` by default, including a root `index.html` redirect to
`./2k27-myplayer-planner-gui/` and a `.nojekyll` marker. Tests, tools, truth data, Node-only
entry points and documentation are not copied. The script refuses to write over the repository
root, `.git/` or any source package folder.

See the [root README](../README.md#deployment) for hosting and GitHub Pages instructions.
