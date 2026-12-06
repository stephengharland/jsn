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
- Honor confirmations and previews; the flag differs by command (`--yes`, `--force`, `--execute`, `--confirm <token>`), so read its `--help`. Get approval before destructive, impersonated, or Global + Default mutations; `--force` applies only to the approved operation.
- Check effective rules with `jsn preferences show --profile <p> --json` (denials cannot be forced past; never auto-create or auto-run tests).
- Change many records with `jsn records bulk` (a dry run until `--execute`) or `records delete-many`, not a loop of single writes.

## Lists

- Name the fields with `--columns` where the list takes it, and size it with `--limit`; `--csv` is the smallest output.
- A list stops at `--limit`, so as many rows as the limit means more may exist: raise `--limit`, or page `records list` with `--offset`.
- Listed date-times are display values in the user's time zone (a warning names the offset); `--display-values raw` gives UTC.

## Development

1. Choose or create the application scope and update set.
2. Pass `--expect-scope <scope>` and `--expect-update-set <set>` on customization writes and `eval` (or set `write_context` in `.servicenow/config.json`); without a terminal those are refused without both, while ticket and data edits need neither. Never derive intended values from current preferences; inspect context with `jsn auth status --context`.
3. Verify changes on the instance, report where they were captured, and complete the update set with notes when finished.
4. For incoming update sets: import XML, preview, resolve preview errors with the human, then commit and verify.
