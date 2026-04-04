# Contributing

## Setup

1. Copy `.env.example` to `.env`
2. Fill in Discord, MySQL, and Pollinations credentials
3. Install dependencies:

```bash
npm install
```

4. Deploy commands:

```bash
npm run deploy
```

5. Start the bot:

```bash
npm start
```

## Development Rules

- Keep changes scoped and readable.
- Prefer small services over large monolithic files.
- Do not commit secrets or live tokens.
- Preserve Discord-safe output limits.
- Keep AI behavior changes documented in `README.md` and `CHANGELOG.md`.

## Pull Requests

- Explain the user-facing change clearly.
- Mention any new env vars, tables, or data files.
- Include testing notes.
