# `@aster-js/http`

Lightweight, composable TypeScript HTTP client built on the Fetch API, `IRequestHandler` delegating middleware pipelines, `@aster-js/async` `AbortToken` cancellation, and a safe `url` tagged template literal.

## Installation

```bash
npm install @aster-js/http
```

Peer/runtime dependencies installed automatically: `@aster-js/core`, `@aster-js/async`, and `tslib`.

## Key Features

- **Composable `IRequestHandler` Pipeline**: Chain delegating handlers around the root Fetch `RequestHandler` via `client.use(HandlerCtor, ...args)` and `client.configure(fn)` — or inject a custom/stub `IRequestHandler` for zero-network unit testing.
- **First-Class `AbortToken` Cancellation**: Every request flows through the pipeline with an `@aster-js/async` `AbortToken` (defaulting to `AbortToken.none`), mapped to `fetch(..., { signal: token.signal })` and checked before dispatch.
- **Built-In Delegating Handlers**: Includes `ConfigureRequestHandler` (sync or async per-request option/header mutation), `TimeoutRequestHandler` (linked child `AbortToken` deadline), and `CacheRequestHandler` (Web Cache Storage API wrapper with async `init`).
- **Async Handler Initialization**: Any handler implementing `init(token)` is automatically started via `@aster-js/async` `TaskController` and awaited before the first request executes.
- **Structured Bodies (`HttpBody`)**: Encapsulates `contentType` and a lazy `content: () => BodyInit` producer, with `HttpBody.json(data)` built in.
- **Safe URL Encoding (`url`)**: Tagged template literal that applies `encodeURIComponent` to `string`/`number`/`boolean` values, serializes `URLSearchParams` without double-encoding, and interpolates `null`/`undefined` as `""`.

## Quick Start

### Configured Client with Middleware Pipeline

```ts
import {
    HttpClient,
    HttpBody,
    TimeoutRequestHandler,
    url
} from "@aster-js/http";
import { AbortToken } from "@aster-js/async";

const client = new HttpClient({
    baseAddress: "https://api.example.com/v1/",
    defaultHeaders: { Accept: "application/json" }
})
    // Handlers wrap LIFO: configure runs before TimeoutRequestHandler
    .use(TimeoutRequestHandler, 15_000)
    .configure(async options => {
        const bearer = await getAccessToken();
        options.headers = {
            ...options.headers,
            Authorization: `Bearer ${bearer}`
        };
    });

// Safe path & query encoding
const params = new URLSearchParams({ include: "members", q: "core team" });
const endpoint = url`workspaces/${workspaceId}/items?${params}`;

// GET request with optional per-request headers and AbortToken
const token = AbortToken.create();
const response = await client.get(endpoint, { "X-Request-Id": "req-1" }, token);
const items = await response.json();

// POST JSON body (automatically sets Content-Type: application/json)
await client.post(
    url`workspaces/${workspaceId}/items`,
    HttpBody.json({ name: "Spec Review" })
);
```

### Unit Testing with a Custom Root `IRequestHandler`

Pass any object implementing `IRequestHandler` as the second constructor argument to stub HTTP calls without hitting the network:

```ts
import { HttpClient, IRequestHandler } from "@aster-js/http";

const mockHandler: IRequestHandler = {
    async fetch(input, options, token) {
        return new Response(JSON.stringify({ url: input, method: options.method }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
        });
    }
};

const client = new HttpClient({ baseAddress: "https://api.example.com/" }, mockHandler);
const res = await client.get("/health");
```

## API Overview

| Symbol | Kind | Summary |
| :--- | :--- | :--- |
| `HttpClient` | Class | Main HTTP client (`use`, `configure`, `get`, `post`, `put`, `delete`, `fetch`) |
| `HttpClientOptions` | Type | `{ readonly baseAddress?: string; readonly defaultHeaders?: Record<string, string> }` |
| `HttpMethod` | Type | `"GET" \| "POST" \| "PUT" \| "DELETE"` |
| `HttpBody` | Class | Request body wrapper (`contentType`, `content: () => BodyInit`, `HttpBody.json(data)`) |
| `url` | Function | Tagged template literal for safe URL & `URLSearchParams` encoding |
| `UrlTemplateValue` | Type | `string \| number \| boolean \| null \| undefined \| URLSearchParams` |
| `IRequestHandler` | Interface | Pipeline node contract (`init?(token)` and `fetch(input, options, token)`) |
| `RequestOptions` | Type | `Omit<RequestInit, "signal">` |
| `RequestHandler` | Class | Default terminal handler calling global `fetch()` with `token.signal` |
| `DelegatingRequestHandler` | Abstract Class | Base middleware class forwarding to `this.innerHandler` |
| `DelegatingHandlerConstructor` | Interface | Constructor signature accepted by `HttpClient.use()` |
| `ConfigureRequestHandler` | Class | Runs sync/async `(init: RequestInit) => Promise<void> \| void` before `super.fetch` |
| `TimeoutRequestHandler` | Class | Creates a linked child `AbortToken` aborted after `timeout` ms |
| `CacheRequestHandler` | Class | Caches responses via Web Cache Storage API (`caches.open(cacheName)`) |

## Resiliency Integration

[`@aster-js/resilient`](https://github.com/asterlibraryjs/aster-js-resilient#readme) integrates with `@aster-js/http`'s `DelegatingRequestHandler` pipeline to add retry policies, backoff, and circuit-breaker behavior on top of `HttpClient`.

## AI-Ready Documentation

- **[`llms.txt`](./llms.txt)** — Concise LLM index & quick-start entry point.
- **[`AGENTS.md`](./AGENTS.md)** — Complete, self-contained AI coding-agent technical reference (every exported symbol, exact TypeScript signatures, LIFO pipeline wrapping order, URL/header/body rules, cancellation, handler caveats, and common pitfalls).

## Documentation Guides

| Guide | Topics Covered |
| :--- | :--- |
| [`doc/http-client-and-url.md`](./doc/http-client-and-url.md) | `HttpClient`, `HttpClientOptions`, `baseAddress` resolution rules, header precedence, `HttpBody`, `delete()` vs `fetch()`, `AbortToken` cancellation, unit testing, and the `url` tagged template literal |
| [`doc/request-handlers.md`](./doc/request-handlers.md) | `IRequestHandler`, `DelegatingRequestHandler`, LIFO execution order, async `init()` via `TaskController`, `ConfigureRequestHandler`, `TimeoutRequestHandler`, `CacheRequestHandler` caveats, and authoring custom handlers |

## Commands

```bash
npm run build   # Compile TypeScript to ESM (lib/esm/) and CJS (lib/cjs/)
npm test        # Compile tests, bundle with Rollup, run Karma
npm run debug   # Run Karma in interactive debug mode
```
