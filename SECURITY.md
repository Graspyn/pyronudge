# Security

PyroNudge runs on your own machine. Its API listens on 127.0.0.1 by default and keeps your keys in `.env`, which is
never committed and never printed.

## Report a problem

Please do not open a public issue for a security problem. Use **Security → Report a vulnerability** on this
repository (a private advisory only the maintainers see), or write to info@graspyn.de. Say what is affected, how to
reproduce it and what an attacker could do. You will get an answer within a week.

## Scope

- The app (`app/`), the MCP server, the setup scripts and the optional upload service in `infra/collect/`.
- Not in scope: problems that need someone who can already run commands on your machine or edit your `.env`.

## Your keys

- `ANTHROPIC_API_KEY`, `FAL_KEY` and `ELEVENLABS_API_KEY` are your own. The studio sends them only to their provider.
- Spending limits: `AGENT_LIMIT_USD_PER_RUN` (default 1.50 USD per agent run) and `GENERATION_LIMIT_USD_PER_DAY`
  (default 5 USD per day) in `.env`.
- If a key leaks, revoke it at the provider first.
