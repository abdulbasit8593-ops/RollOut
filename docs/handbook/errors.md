---
name: bcv-handbook-errors
description: The B-Roll Canvas KernelError house style (code, short message, long detail that says what to do next), toKernelError duck-typing, and the canonical NOT_CONFIGURED story; use when raising or displaying an error.
---

# Errors

```ts
KernelError { code: "SCREAMING_CASE", message: "short, card-safe", detail?: "what to do next" }
```

- `code` is machine-readable (`NOT_CONFIGURED`, `BAD_PARAMS`, `BAD_TRANSITION`, `BAD_PAYLOAD`, `BAD_MANIFEST`, `NETWORK`, `INTERNAL` …). The bus adds `UNKNOWN_COMMAND`, `NOT_AVAILABLE`, `BAD_RESULT`, `COMMAND_EXISTS`; handlers use `NOT_FOUND`, `REJECTED`, `SINGLE_CANVAS`, `NOT_READY` and friends (list in [commands.md](commands.md)). The Terminal shows caller mistakes as `warn` and real failures as `error`.
- `message` is what a card or an agent shows — it **never** contains the code.
- `detail` is the long part: a stack, a response body, or a checklist that tells the user what to do next (the Google Flow provider's `NETWORK` checklist is the house style). The Terminal shows it under a toggle with a copy button.

`toKernelError(err)` normalizes anything: a `KernelError` passes through; any object with a string `code` and `message` is adopted by duck-typing (so transports keep their own error classes — the kernel never imports `FlowApiError`); a plain `Error` becomes `INTERNAL` with its stack as detail; anything else becomes a string message.

## The canonical story

A node needs an API key the user never set. The executor's config check throws:

```text
KernelError {
  code: "CONFIG_MISSING",
  message: 'WeatherGen needs "API key" to be set.',
  detail: "Set it in Settings → Plugins → WeatherGen → API key. The node cannot run without it. (setting: weather-gen.apiKey)"
}
```

The card shows the short message; the Terminal shows the full detail under the plugin's channel with a copy button; the Processes row shows the failed run; clicking the entry focuses the node. Build every error like this. Since Phase 7 `ctx.settings.require(key)` throws exactly it (`settings.md`). Two codes that look alike: **`CONFIG_MISSING`** = a declared setting is unset (the user can fix it in Settings); **`NOT_CONFIGURED`** = a transport has no base URL / endpoint (the FlowPilot client) — both are soft codes the Terminal shows as warnings.
