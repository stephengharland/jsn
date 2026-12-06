---
name: servicenow
description: Use the jsn CLI for ServiceNow development, administration, and data exploration.
license: MIT
metadata:
  author: jacebenson
  version: "4.3.15"
  repository: https://github.com/jacebenson/jsn
---

# ServiceNow with JSN

Find commands with `jsn --help`, `jsn find "search words"`, and `jsn <command> --help`.
Always check `jsn find` before reaching for `eval` or `rest`.

## Safety

- Verify the target instance and pass `--profile <name>` explicitly.
- Treat `eval` and `fixscripts run` as last resort: explain why, get approval, and never bypass ServiceNow protections.
- Honor delete confirmations and previews; get approval before destructive, impersonated, or Global + Default mutations. `--force` applies only to the approved operation.
- Check effective rules with `jsn preferences show --profile <p> --json` (denials cannot be forced past; never auto-create or auto-run tests).
- Confirmation differs by command (`--yes`, `--force`, `--execute`, `--confirm <token>`); read that command's `--help`.
- Change many records with `jsn records bulk` (a dry run until `--execute`) or `records delete-many`, not a loop of single writes.

## Lists

- Name the fields with `--columns` and size the list with `--limit`; `--csv` is the smallest output.
- A list cut by `--limit` says so: `pagination.hasMore` in JSON, a stderr line with `--csv`. Raise `--limit`, or page `records list` with `--offset`.
- Listed date-times are display values in the user's time zone (a warning names the offset); `--display-values raw` gives UTC.

## Development

1. Choose or create the application scope and update set.
2. Pass `--expect-scope <scope>` and `--expect-update-set <set>` on customization writes and `eval` (or set `write_context` in `.servicenow/config.json`); without a terminal, a write missing them is refused. Never derive intended values from current preferences; inspect context with `jsn auth status --context`.
3. Verify changes on the instance, report where they were captured, and complete the update set with notes when finished.
4. For incoming update sets: import XML, preview, resolve preview errors with the human, then commit and verify.
