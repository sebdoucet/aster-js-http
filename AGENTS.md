# `@aster-js/http` — AI Agent Reference

> Stand-alone, exhaustive technical reference for AI coding agents consuming, extending, or maintaining `@aster-js/http` (v1.0.2).

## 1. Overview & Export Surface

`@aster-js/http` is a Fetch-based HTTP client library for the Aster.js ecosystem built around an `IRequestHandler` middleware chain and `@aster-js/async`'s `AbortToken`. Runtime dependencies: `@aster-js/core`, `@aster-js/async`, and `tslib`.

The package defines a single entry point (`"."` in `package.json`), re-exporting all public modules from `src/index.ts`:

| Source Module | Exported Symbols |
| :--- | :--- |
| `src/http-client.ts` | `HttpClient`, `HttpClientOptions`, `HttpMethod` |
| `src/http-body.ts` | `HttpBody` |
| `src/url.ts` | `url`, `UrlTemplateValue` |
| `src/handlers/irequest-handler.ts` | `RequestOptions`, `IRequestHandler`, `RequestHandler` |
| `src/handlers/delegating-request-handler.ts` | `DelegatingHandlerConstructor`, `DelegatingRequestHandler` |
| `src/handlers/configure-request-handler.ts` | `ConfigureRequestHandler` |
| `src/handlers/timeout-request-handler.ts` | `TimeoutRequestHandler` |
| `src/handlers/cache-request-handler.ts` | `CacheRequestHandler` |

> **Important naming note**: There is **no** `.pipe()` method on `HttpClient` (use `.use()`), **no** `PATCH` or `HEAD` value in `HttpMethod`, and **no** subpath exports in `package.json` — import everything from `"@aster-js/http"`.

---

## 2. `HttpClient` (`src/http-client.ts`)

### 2.1 Exact Public API Signatures

```ts
export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

export type HttpClientOptions = {
    readonly baseAddress?: string;
    readonly defaultHeaders?: Record<string, string>;
};

export class HttpClient {
    constructor(options?: HttpClientOptions, requestHandler?: IRequestHandler);

    /** Wraps the current handler in `new ctor(currentHandler, ...args)` and returns `this`. */
    use<T extends DelegatingRequestHandler, TArgs extends any[]>(
        ctor: DelegatingHandlerConstructor<T, TArgs>,
        ...args: TArgs
    ): this;

    /** Shorthand for wrapping the current handler in a ConfigureRequestHandler; returns `this`. */
    configure(configureRequest: (options: RequestOptions) => Promise<void> | void): this;

    /** Replaces the active outermost handler and schedules handler.init(token) if present. */
    protected setRequestHandler(handler: IRequestHandler): void;

    get(url: string | URL, headers?: Record<string, string> | null, token?: AbortToken): Promise<Response>;
    post(url: string | URL, data: HttpBody, headers?: Record<string, string> | null, token?: AbortToken): Promise<Response>;
    put(url: string | URL, data: HttpBody, headers?: Record<string, string> | null, token?: AbortToken): Promise<Response>;
    delete(url: string | URL, data: HttpBody, headers?: Record<string, string> | null, token?: AbortToken): Promise<Response>;

    fetch(
        uri: string | URL,
        method: HttpMethod,
        body: HttpBody | null,
        headers: Record<string, string> | null,
        token?: AbortToken
    ): Promise<Response>;
}
```

### 2.2 Pipeline Wrapping Order (LIFO — Last Added Is Outermost)

Each call to `client.use(Ctor, ...args)` or `client.configure(fn)` constructs a new handler wrapping `this._requestHandler` and promotes it to the new outermost handler:

```text
new HttpClient()                 => [RequestHandler]
  .use(TimeoutRequestHandler, 5s)=> TimeoutRequestHandler -> RequestHandler
  .configure(addAuthHeader)      => ConfigureRequestHandler -> TimeoutRequestHandler -> RequestHandler
```

- **Request flow** runs **outermost → innermost** (reverse of `.use()`/`.configure()` registration order):
  1. `ConfigureRequestHandler.fetch()` runs first (adds `Authorization` header).
  2. `TimeoutRequestHandler.fetch()` runs second (starts the 5 s timer covering `RequestHandler` only).
  3. `RequestHandler.fetch()` runs last (calls global `fetch`).
- **Response flow** unwinds **innermost → outermost**.
- Register a handler **last** if it must execute first on outbound requests (for example, register `TimeoutRequestHandler` *after* `.configure()` if you want the timeout to include async token acquisition inside `configure()`).

### 2.3 Initialization (`init`) Semantics

- `HttpClient` owns an internal `TaskController` (`@aster-js/async`).
- In the constructor (for the root `requestHandler`) and in every `use()` / `configure()` call, `setRequestHandler(handler)` checks `if (handler.init)` and immediately kicks off `this._initializers.run(handler.init, handler)`.
- Every `fetch()` call begins with:
  ```ts
  if (this._initializers.remaing) await this._initializers.whenAll();
  ```
  guaranteeing all registered handlers finish initializing before any request runs.

### 2.4 URL Resolution, Headers, Body & Token Rules

- **URL resolution (`resolveUrl`)**:
  - `URL` instances are used as-is (`baseAddress` is ignored).
  - Strings with `options.baseAddress` use `new URL(uri, options.baseAddress)`.
  - Strings without `options.baseAddress` use `new URL(uri)` — **relative strings like `"/api/data"` throw `TypeError` (`Invalid URL`) when `baseAddress` is not set**.
  - Follows standard WHATWG `new URL(uri, base)` rules: a leading `/` in `uri` resolves from the origin root (discarding any path in `baseAddress`), and a `baseAddress` without a trailing `/` drops its final path segment when joined with a relative `uri`.
  - Passes `url.toString()` as `input` to `this._requestHandler.fetch(...)`.
- **Header merging**:
  - Builds a fresh plain object: `headers = { ...this._options.defaultHeaders, ...headers }`.
  - Per-request `headers` override `defaultHeaders` (case-sensitive key match).
  - When `body` is non-null, `headers["Content-Type"] = body.contentType` is applied **after** merging, overwriting any `"Content-Type"` set via `defaultHeaders` or per-request `headers`.
  - `ConfigureRequestHandler` executes afterward and sees the merged `options.headers` object.
- **Body handling**:
  - When `body` is non-null, `requestInit.body = body.content()` is evaluated lazily during `fetch()`.
  - `delete()` requires `data: HttpBody`. For a `DELETE` request with no body, call `client.fetch(uri, "DELETE", null, headers, token)`.
- **Token default**:
  - If `token` is omitted (`undefined`), `AbortToken.none` is passed to `_requestHandler.fetch(...)`.

---

## 3. `HttpBody` (`src/http-body.ts`)

```ts
export class HttpBody {
    constructor(
        readonly contentType: string,
        readonly content: () => BodyInit
    );

    /** Creates an HttpBody with contentType "application/json" and lazy () => JSON.stringify(data). */
    static json(data: any): HttpBody;
}
```

- `content` is a factory function returning any `BodyInit` (`string`, `Blob`, `ArrayBufferView`, `ArrayBuffer`, `FormData`, `URLSearchParams`, `ReadableStream<Uint8Array>`).
- `HttpBody.json(data)` defers `JSON.stringify(data)` until `content()` is called inside `HttpClient.fetch()`.
- For non-JSON payloads, construct `new HttpBody(contentType, () => payload)` directly (for example, `new HttpBody("text/plain; charset=utf-8", () => text)` or `new HttpBody("application/x-www-form-urlencoded", () => new URLSearchParams(...))`). Note that `HttpClient.fetch()` always sets `headers["Content-Type"] = body.contentType`, so avoid passing `FormData` with an arbitrary `contentType` unless you intend to supply the multipart boundary yourself.

---

## 4. `url` Tagged Template Literal (`src/url.ts`)

```ts
export type UrlTemplateValue = string | number | boolean | null | undefined | URLSearchParams;

export function url(strings: TemplateStringsArray, ...values: UrlTemplateValue[]): string;
```

Encoding rules for each interpolated expression:
- `value instanceof URLSearchParams`: appends `value.toString()` verbatim (does **not** double-encode `&` or `=`; uses standard `application/x-www-form-urlencoded` encoding where spaces become `+`).
- `value === null || value === undefined`: appends nothing (`""`).
- `string | number | boolean`: appends `encodeURIComponent(String(value))` (encodes `/`, `?`, `#`, `&`, `%`, spaces as `%20`, etc.).
- Literal template chunks (`strings`) are concatenated verbatim without encoding.
- Always returns a plain `string`. Does **not** prepend `?` before a `URLSearchParams` value — write `` url`/api/search?${params}` ``.

---

## 5. Request Handlers (`src/handlers/`)

### 5.1 Core Contracts & Default Terminal Handler (`src/handlers/irequest-handler.ts`)

```ts
export type RequestOptions = Omit<RequestInit, "signal">;

export interface IRequestHandler {
    init?(token: AbortToken): Promise<void>;
    fetch(input: RequestInfo, options: RequestOptions, token: AbortToken): Promise<Response>;
}

export class RequestHandler implements IRequestHandler {
    fetch(input: RequestInfo, options: RequestOptions, token: AbortToken): Promise<Response>;
}
```

`RequestHandler.fetch()` behavior:
1. Calls `token.throwIfAborted()` immediately before invoking global `fetch()`.
2. Creates `{ ...options, signal: token.signal }` and returns `await fetch(input, init)`.
3. Because `signal: token.signal` is spread **last**, any `signal` property smuggled onto `options` is overwritten by `token.signal`.

### 5.2 Base Delegating Handler (`src/handlers/delegating-request-handler.ts`)

```ts
export interface DelegatingHandlerConstructor<
    T extends DelegatingRequestHandler = DelegatingRequestHandler,
    TArgs extends any[] = any[]
> {
    new(innerHandler: IRequestHandler, ...args: TArgs): T;
}

export abstract class DelegatingRequestHandler implements IRequestHandler {
    readonly innerHandler: IRequestHandler;

    constructor(innerHandler: IRequestHandler);

    fetch(input: RequestInfo, options: RequestOptions, token: AbortToken): Promise<Response>;
}
```

- Default `fetch()` forwards directly to `this._innerHandler.fetch(input, options, token)`.
- Subclasses used with `client.use(MyHandler, ...args)` must accept `innerHandler: IRequestHandler` as their first constructor parameter followed by any custom `...args`.

### 5.3 `ConfigureRequestHandler` (`src/handlers/configure-request-handler.ts`)

```ts
export class ConfigureRequestHandler extends DelegatingRequestHandler {
    constructor(
        innerHandler: IRequestHandler,
        configureRequest: (init: RequestInit) => Promise<void> | void
    );

    fetch(input: RequestInfo, options: RequestOptions, token: AbortToken): Promise<Response>;
}
```

- Awaits `this._configureRequest(options)` on every request, then calls `super.fetch(input, options, token)`.
- `HttpClient.configure(fn)` is a convenience wrapper typing the parameter as `RequestOptions` instead of `RequestInit`.
- Mutate `options` in place (e.g., `options.headers = { ...options.headers, Authorization: ... }`, `options.credentials = "include"`). Replacing `options.headers` without spreading discards `defaultHeaders` and `Content-Type`.

### 5.4 `TimeoutRequestHandler` (`src/handlers/timeout-request-handler.ts`)

```ts
export class TimeoutRequestHandler extends DelegatingRequestHandler {
    readonly timeout: number;

    constructor(innerHandler: IRequestHandler, timeout: number);

    fetch(input: RequestInfo, options: RequestOptions, token: AbortToken): Promise<Response>;
}
```

- Creates a linked child token: `const timeoutToken = AbortToken.create(token);` (aborts if *either* the parent `token` aborts or the timeout fires).
- Schedules `setTimeout(() => timeoutToken.abort(\`Operation timeout after ${this._timeout}\`), this._timeout)` where `timeout` is in **milliseconds**.
- Calls `return super.fetch(input, options, timeoutToken)`.
- **Timer caveat**: The `setTimeout` handle is not cleared when `super.fetch()` settles before the deadline; the timer still fires after `timeout` ms and aborts the now-unused `timeoutToken`.

### 5.5 `CacheRequestHandler` (`src/handlers/cache-request-handler.ts`)

```ts
export class CacheRequestHandler extends DelegatingRequestHandler {
    constructor(
        innerHandler: IRequestHandler,
        cacheName: string,
        options?: CacheQueryOptions
    );

    init(_token: AbortToken): Promise<void>;
    fetch(input: RequestInfo, options: RequestOptions, token: AbortToken): Promise<Response>;
}
```

Behavior:
1. `init()` opens the browser Cache Storage bucket via `caches.open(this._cacheName)`.
2. `fetch()` asserts `this._cache` is initialized (`asserts.ensure(this._cache)` — throws `AssertionError` if `init()` was never run).
3. Constructs `const req = new Request(input, options)` and checks `await this._cache.match(req, this._options)`. On cache hit, returns the cached `Response` directly without calling `super.fetch`.
4. On cache miss, calls `res = await super.fetch(req, {}, token)`, stores it with `await this._cache.put(req, res)`, and returns `res`.

**Critical caveats for `CacheRequestHandler`**:
- **Browser Cache API only**: Relies on global `caches.open(...)`, which only exists in secure browser contexts (HTTPS / `localhost` / Service Workers) and does **not** exist in Node.js by default.
- **`GET` requests only**: Web `Cache.put()` rejects non-`GET` requests (`POST`, `PUT`, `DELETE`) and `206 Partial Content` / `Vary: *` responses with `TypeError`.
- **Uncloned response stream on cache miss**: `this._cache.put(req, res)` passes `res` directly without `res.clone()`. Depending on the browser's Cache API implementation, reading `res.json()` / `res.text()` after `put()` consumes the body stream may fail with a body-already-used `TypeError`. Keep this in mind or write a custom caching `DelegatingRequestHandler` that calls `res.clone()` and guards `options.method === "GET"` and `res.ok`.
- **Downstream `options` becomes `{}`**: On cache miss, `super.fetch(req, {}, token)` passes a `Request` object as `input` and an empty `{}` as `options`, so inner handlers inspecting `options.headers` or `options.method` will see `{}` unless they inspect `input instanceof Request`.

---

## 6. Common Pitfalls & Anti-Patterns

1. **Do NOT call `client.pipe(...)`**: That method does not exist (it appeared in an older README). Use `client.use(HandlerCtor, ...args)` or `client.configure(fn)`.
2. **Do NOT assume `.use()` / `.configure()` execute in registration order (FIFO)**: Handlers wrap **LIFO** — the last handler added executes **first** on outbound requests. Verify ordering whenever combining `TimeoutRequestHandler`, `ConfigureRequestHandler`, `CacheRequestHandler`, or retry handlers.
3. **Do NOT pass relative URLs without `baseAddress`**: `new HttpClient().get("/items")` throws `TypeError` from `new URL("/items")`. Either pass `{ baseAddress: "https://..." }` in `HttpClientOptions` or pass an absolute URL / `URL` instance.
4. **Do NOT forget the trailing slash on `baseAddress` with a path prefix**: `new URL("items", "https://api.example.com/v1")` resolves to `https://api.example.com/items` (dropping `/v1`). Use `baseAddress: "https://api.example.com/v1/"` and relative paths without a leading `/` (e.g. `url\`items/${id}\``).
5. **Do NOT overwrite `options.headers` in `configure()`**: Assigning `options.headers = { Authorization: ... }` wipes `defaultHeaders` and `Content-Type` set by `HttpBody`. Always spread existing headers: `options.headers = { ...options.headers, Authorization: ... }`.
6. **Do NOT pass `HttpBody` to `client.get()`**: `get(url, headers?, token?)` takes a headers record as its second argument, not an `HttpBody`.
7. **Do NOT call `client.delete(url)` with one argument**: `delete(url, data, headers?, token?)` requires a `data: HttpBody` second argument. For a bodyless `DELETE`, call `client.fetch(url, "DELETE", null, headers, token)`.
8. **Do NOT assume `headers["Content-Type"]` wins over `HttpBody.contentType`**: `HttpClient.fetch()` sets `headers["Content-Type"] = body.contentType` *after* merging `defaultHeaders` and per-request `headers`. Specify the desired content type in `new HttpBody(contentType, ...)` (or override it inside `configure()`).
9. **Do NOT manually instantiate `CacheRequestHandler` without calling `await handler.init(token)`**: Outside `HttpClient.use()`, nothing calls `init()`, and `fetch()` will throw `AssertionError` via `asserts.ensure(this._cache)`.
10. **Do NOT use `CacheRequestHandler` for `POST`/`PUT`/`DELETE` or Node.js environments**: `Cache.put()` requires the browser Cache Storage API, only supports `GET` requests, and passes `res` without `res.clone()`.
11. **Do NOT expect `url` to add `?` before `URLSearchParams`**: `` url`/api/search${params}` `` concatenates directly without `?`. Always write `` url`/api/search?${params}` ``.
12. **Do NOT expect `options.signal` set in `configure()` to take effect**: `RequestHandler.fetch()` always spreads `{ ...options, signal: token.signal }`. Pass an `@aster-js/async` `AbortToken` to `get`/`post`/`put`/`delete`/`fetch` instead.

---

## 7. Commands & Detailed Guides

```bash
npm run build   # Compile TypeScript -> lib/esm/ and lib/cjs/
npm test        # Compile tests, bundle via Rollup, run Karma/ChromeHeadless
npm run debug   # Run Karma in debug mode (karma.debug.js)
```

For deep-dive guides with full examples, see:
- [`doc/http-client-and-url.md`](./doc/http-client-and-url.md)
- [`doc/request-handlers.md`](./doc/request-handlers.md)
