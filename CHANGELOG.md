# Changelog

## Unreleased

- Improved Discord message chunking to better preserve code fences across split replies.
- Added global `unhandledRejection` and `uncaughtException` logging in runtime startup.
- Hardened GitHub API calls with timeout and retry handling for transient failures/rate limits.
- Added webhook host binding config (`GITHUB_WEBHOOK_HOST`) and listen-error logging.
- Restored cleaner PR/issue/commit announcement formatting with markdown hyperlinks and emoji bullets.
- Improved PR update image generation with scene variation and Byteron template compositing.
- Removed sensitive/default real values from `.env.example` and tightened defaults.
- Expanded docs (`README`, `CHEATSHEET`, `WEBHOOK_SETUP`) for cleaner deploy and operations flow.

## 1.0.0

- Initial standalone `discord.js` bot scaffold
- Added global slash command deployment support
- Added MySQL guild tracking
- Added AI thread sessions with memory
- Added screenshot and text attachment support
- Added file-based knowledge notes and thread logs
- Added Discord-safe long response handling
- Added file-first code response behavior
