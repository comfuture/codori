# Next-prompt predictions

[Issue #174](https://github.com/comfuture/codori/issues/174) remains blocked. Codori hides the opt-in switch and sends no prediction requests on any production backend. There is no runtime override or automatic probe.

## Backend evidence

On 2026-12-14 the integration coordinator tested these app-server builds in temporary home directories. For each build they completed a disposable `thread/shellCommand` turn and immediately called `thread/prediction/request` with its `threadId` and `sourceTurnId`.

| Runtime | JSON-RPC result |
| --- | --- |
| npm bundle 0.177.4 | `-32601` |
| ChatGPT desktop bundled 0.177.4 | `-32601` |
| npm 0.178.0-alpha.5 | `-32601` |

All three returned `thread/prediction/request is not implemented yet`. The [0.177.4 dispatch](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/app-server/src/message_processor.rs#L1651-L1653) explicitly returns method-not-found despite the [experimental declaration](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/app-server-protocol/src/protocol/common.rs#L654-L660).

## Before enabling a backend

1. Use a disposable thread on the implementing runtime. Record the runtime identity, completed turn, request with both IDs, successful acknowledgement and matching `thread/prediction/updated` event with a nonblank completed result. Redact private data. An empty acknowledgement alone is insufficient.
2. Document the proven capability signal and restrict `supportsPromptPrediction` in `packages/client/app/composables/usePromptPrediction.ts` to that signal. Keep unknown backends disabled. Do not infer support from generated types or a guessed version cutoff. Never substitute `thread/sample`.
3. Run the client tests and verify the flow below on that backend, including reconnect and mobile input. Keep the setting off by default.

## Opt-in and validation

On a supported connection, open **Model settings** and enable **Suggest next prompts**. This choice lasts for the current mounted workspace connection. Reconnecting resets it and checks backend support again. A method-not-found response disables further attempts on the same handshake.

After a successful turn, an eligible empty composer requests one prediction. The suggestion stays outside the textarea. Tab or **Use suggestion** copies it into the editable draft. Only a separate submit sends it. Escape or **Dismiss** discards it. Check that typing, Korean IME composition, attachments, menus, queued prompts, pending questions, navigation and newer turns take precedence.

Run `pnpm --filter @codori/client exec vitest run test/prompt-prediction.test.ts test/prompt-keydown.test.ts test/composer-highlights.test.ts test/codex-rpc.test.ts`. The tests inject a simulated capability and fake RPC responses. Their success does not establish backend support.
