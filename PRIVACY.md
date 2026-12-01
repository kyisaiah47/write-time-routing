# Privacy and data handling

This page applies to the write-time-routing package published by Isaiah Kim. Updated November 30, 2026.

## Package behavior

The hook reads the tool calls your coding agent sends and the files those calls write. When a write matches one of your routes, the hook sends the new prose strings in that write to the rewriter command you configured. That command may send the text to a model provider under that provider's terms. When no route matches, the hook sends nothing.

The package has no telemetry, account system, or network client of its own. The package keeps its state on your machine, in `~/.local/state/write-time-routing` or the folder in `WTR_STATE`. The run log holds counts, not text, unless you set `log_text`. The routed list holds SHA-256 hashes of returned strings, not the strings.

## Your control

You choose which files are routed and which command receives the text. Keep secrets and private material out of files that a route matches and out of public issue reports. Delete the state folder to remove the logs. The package does not delete records that a model provider keeps.

## Support and terms

Permission to install, use and privately adapt the package is governed by [LICENSE](LICENSE).
