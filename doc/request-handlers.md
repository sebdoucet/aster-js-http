# Request Handlers & Middleware Pipeline

`@aster-js/http` processes every request through a chain of `IRequestHandler` instances terminating at a root handler (by default `RequestHandler`, which invokes global `fetch()`).

## Core Contracts

```ts
import { AbortToken } from "@aster-js/async";

export type RequestOptions = Omit<RequestInit, "signal">;

export interface IRequestHandler {
    init?(token: AbortToken): Promise<void>;
    fetch(input: RequestInfo, options: RequestOptions, token: AbortToken): Promise<Response>;
}
```

- `RequestOptions` omits `signal` because cancellation is passed explicitly via `token: AbortToken`.
- `RequestHandler` (the default terminal handler) calls `token.throwIfAborted()` and executes `fetch(input, { ...options, signal: token.signal })`.
- `DelegatingRequestHandler` is an abstract base class holding `readonly innerHandler: IRequestHandler` whose default `fetch()` delegates straight to `this.innerHandler.fetch(input, options, token)`.

## Pipeline Execution Order (LIFO Wrapping)

`HttpClient.use()` and `HttpClient.configure()` **wrap** the previously active handler:

```ts
import {
    HttpClient,
    TimeoutRequestHandler
} from "@aster-js/http";

const client = new HttpClient({ baseAddress: "https://api.example.com/" })
    // 1. Wraps RequestHandler (runs SECOND on request)
    .use(TimeoutRequestHandler, 10_000)
    // 2. Wraps TimeoutRequestHandler (runs FIRST on request)
    .configure(async options => {
        options.headers = {
            ...options.headers,
            Authorization: `Bearer ${await fetchToken()}`
        };
    });
```

Request execution flows from the **last** registered handler inward to the root handler:

```text
client.get("/items")
  └─> ConfigureRequestHandler (registered 2nd — outermost)
        └─> TimeoutRequestHandler (registered 1st — inner)
              └─> RequestHandler (root — calls global fetch)
```

Keep this ordering in mind when combining handlers:
- Register `TimeoutRequestHandler` **before** `.configure()` when the timeout should cover only the network call.
- Register `TimeoutRequestHandler` **after** `.configure()` when the timeout should also cover async work inside `configure()` (such as token refresh).

## Async Handler Initialization (`init`)

Any handler implementing `init(token: AbortToken): Promise<void>` is initialized automatically when attached to `HttpClient` (either as the constructor's root handler or via `use()`):

1. `setRequestHandler(handler)` starts `handler.init(token)` immediately using `HttpClient`'s internal `@aster-js/async` `TaskController`.
2. Before dispatching any request, `HttpClient.fetch()` awaits `this._initializers.whenAll()` while any initializer task is still running.

If you instantiate a handler with `init()` manually outside `HttpClient`, you are responsible for calling `await handler.init(AbortToken.none)` before calling `fetch()`.

## Built-In Handlers

### `ConfigureRequestHandler`

Runs a synchronous or asynchronous callback before forwarding to `super.fetch()`:

```ts
import { HttpClient, ConfigureRequestHandler } from "@aster-js/http";

// Idiomatic shorthand via HttpClient.configure():
const client = new HttpClient({ baseAddress: "https://api.example.com/" })
    .configure(async options => {
        options.credentials = "include";
        options.headers = {
            ...options.headers,
            "X-Correlation-Id": crypto.randomUUID()
        };
    });

// Equivalent via client.use():
const client2 = new HttpClient({ baseAddress: "https://api.example.com/" })
    .use(ConfigureRequestHandler, options => {
        options.headers = { ...options.headers, "X-Mode": "strict" };
    });
```

Always spread `...options.headers` when adding headers so `defaultHeaders` and `HttpBody`'s `Content-Type` header are preserved.

### `TimeoutRequestHandler`

Creates a child `AbortToken` linked to the incoming `token` via `AbortToken.create(token)` and aborts it after `timeout` milliseconds with the reason `` `Operation timeout after ${timeout}` ``:

```ts
import { HttpClient, TimeoutRequestHandler } from "@aster-js/http";

const client = new HttpClient({ baseAddress: "https://api.example.com/" })
    .use(TimeoutRequestHandler, 5_000);
```

- If the caller's `token` aborts first, the child `timeoutToken` aborts immediately as well.
- Note that the internal `setTimeout` handle is not cleared when `super.fetch()` resolves early (it fires after `timeout` ms and aborts the already-finished child token).

### `CacheRequestHandler`

Caches responses using the browser **Cache Storage API** (`caches.open(cacheName)`):

```ts
import { HttpClient, CacheRequestHandler } from "@aster-js/http";

const client = new HttpClient({ baseAddress: "https://api.example.com/" })
    .use(CacheRequestHandler, "my-app-http-v1", { ignoreSearch: false });
```

How it works:
1. `init()` opens the named cache via `caches.open(cacheName)`.
2. `fetch()` builds `const req = new Request(input, options)` and checks `cache.match(req, queryOptions)`.
3. On cache hit, returns the cached `Response` without invoking `innerHandler`.
4. On cache miss, calls `super.fetch(req, {}, token)`, writes the response via `cache.put(req, res)`, and returns `res`.

#### Important `CacheRequestHandler` Caveats

- **Browser secure contexts only**: Depends on global `caches.open(...)` (HTTPS / `localhost` / Service Workers; unavailable in Node.js by default).
- **`GET` requests only**: Web `Cache.put()` throws `TypeError` for `POST`, `PUT`, `DELETE`, `206 Partial Content`, or `Vary: *` responses.
- **Uncloned `Response` on cache miss**: `cache.put(req, res)` is called without `res.clone()`, so consuming `res.json()` / `res.text()` on the first (miss) response may fail in browsers where `Cache.put()` consumes the stream.
- **Inner handler sees `options = {}`**: On cache miss, `super.fetch(req, {}, token)` passes a `Request` instance as `input` and `{}` as `options`.

For production caching across mixed methods or body reads on cache miss, prefer a custom `DelegatingRequestHandler` that checks `options.method === "GET"`, checks `res.ok`, and stores `res.clone()`.

## Writing a Custom `DelegatingRequestHandler`

Extend `DelegatingRequestHandler` and accept `innerHandler: IRequestHandler` as the first constructor parameter so it works directly with `client.use(...)`:

```ts
import { AbortToken } from "@aster-js/async";
import {
    DelegatingRequestHandler,
    HttpClient,
    IRequestHandler,
    RequestOptions
} from "@aster-js/http";

export class LoggingRequestHandler extends DelegatingRequestHandler {
    constructor(
        innerHandler: IRequestHandler,
        private readonly _prefix: string
    ) {
        super(innerHandler);
    }

    async fetch(input: RequestInfo, options: RequestOptions, token: AbortToken): Promise<Response> {
        const start = performance.now();
        const urlStr = typeof input === "string" ? input : input.url;

        try {
            const res = await super.fetch(input, options, token);
            const ms = Math.round(performance.now() - start);
            console.info(`[${this._prefix}] ${options.method ?? "GET"} ${urlStr} -> ${res.status} (${ms}ms)`);
            return res;
        } catch (err) {
            const ms = Math.round(performance.now() - start);
            console.error(`[${this._prefix}] ${options.method ?? "GET"} ${urlStr} FAILED (${ms}ms)`, err);
            throw err;
        }
    }
}

const client = new HttpClient({ baseAddress: "https://api.example.com/" })
    .use(LoggingRequestHandler, "API");
```

## Integrating with `@aster-js/resilient`

`@aster-js/resilient` builds on `DelegatingRequestHandler` to add retry and resiliency policies around `HttpClient`. Because wrapping is LIFO:
- Register `TimeoutRequestHandler` **before** a retry handler if the timeout should apply to **each individual attempt**.
- Register `TimeoutRequestHandler` **after** a retry handler if the timeout should cap the **total time across all retries**.
