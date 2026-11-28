# OpenProjectMap for VS Code

Your project map, its format problems and your next step, without leaving the editor. It reads the
`ROADMAP.md`, `DECISIONS.md` and `CHANGELOG.md` of any folder with an `opmap.config.json`.

- **Open Map:** the project map in a panel. It follows your edits and keeps the view you were on.
- **Commands:** Set Status, Add Deliverable, Add Status Line, Record Decision and Update Now Block.
  Each shows the change as a diff and writes only after you confirm.
- **Problems:** what `opmap check` finds, on the line it is about, with how to fix it.

The extension makes no network request and has no telemetry. In an untrusted workspace it does not
run git.

[Project page](https://github.com/OpenProjectmap/openprojectmap) · Licence: AGPL-3.0-only
