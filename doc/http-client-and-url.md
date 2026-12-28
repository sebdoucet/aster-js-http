# `HttpClient`, `HttpBody`, and the `url` Tagged Template

This guide covers configuring and calling `HttpClient`, sending payloads with `HttpBody`, cancelling requests with `AbortToken`, stubbing HTTP calls in unit tests, and safely building URLs with the `url` template tag.

## Creating an `HttpClient`

```ts
import { HttpClient } from "@aster-js/http";

const client = new HttpClient({
    baseAddress: "https://api.example.com/v1/",
    defaultHeaders: {
        Accept: "application/json",
        "X-Client": "my-app"
    }
});
```

Both constructor arguments are optional:
- `options?: HttpClientOptions` — `{ baseAddress?: string; defaultHeaders?: Record<string, string> }` (defaults to `{}`).
- `requestHandler?: IRequestHandler` — Root terminal handler (defaults to `new RequestHandler()`).

## URL Resolution Rules

Every `HttpClient` method accepts `string | URL`:

- If you pass a `URL` instance, it is used directly (`baseAddress` is ignored).
- If you pass a `string` and `baseAddress` is configured, `HttpClient` resolves it via `new URL(uri, baseAddress)`.
- If you pass a `string` and `baseAddress` is **not** configured, `HttpClient` calls `new URL(uri)`, which requires an absolute URL (passing `"/items"` throws `TypeError`).

### Preserving a Base Path Prefix

Because `HttpClient` uses the standard `URL` constructor, trailing and leading slashes matter:

```ts
const api = new HttpClient({ baseAddress: "https://api.example.com/v1/" });

await api.get("users/42");   // -> https://api.example.com/v1/users/42
await api.get("/users/42");  // -> https://api.example.com/users/42  (leading "/" resets to origin!)
```

Without a trailing slash on `baseAddress`:

```ts
const apiNoSlash = new HttpClient({ baseAddress: "https://api.example.com/v1" });

await apiNoSlash.get("users/42"); // -> https://api.example.com/users/42 ("v1" is dropped!)
```

Always include a trailing `/` on `baseAddress` and omit the leading `/` on relative paths when preserving a version or sub-path prefix.

## HTTP Methods & Header Precedence

`HttpClient` exposes convenience methods for `"GET" | "POST" | "PUT" | "DELETE"` plus the underlying `fetch()` method:

```ts
import { HttpClient, HttpBody } from "@aster-js/http";
import { AbortToken } from "@aster-js/async";

const client = new HttpClient({ baseAddress: "https://api.example.com/v1/" });

// GET (no body)
const listRes = await client.get("items", { "X-Trace-Id": "123" });

// POST with JSON body
const createdRes = await client.post("items", HttpBody.json({ name: "Alpha" }));

// PUT with JSON body
const updatedRes = await client.put("items/1", HttpBody.json({ name: "Beta" }));

// DELETE with JSON body (delete() requires an HttpBody argument)
await client.delete("items/1", HttpBody.json({ reason: "duplicate" }));

// Bodyless DELETE using client.fetch() directly
await client.fetch("items/1", "DELETE", null, null, AbortToken.none);
```

### How Headers Are Merged

Inside `HttpClient.fetch()`:

1. `defaultHeaders` and per-request `headers` are merged into a new object: `{ ...defaultHeaders, ...headers }` (per-request headers override `defaultHeaders`).
2. If `body` is non-null, `headers["Content-Type"] = body.contentType` is written onto that object (overriding any `"Content-Type"` from `defaultHeaders` or per-request `headers`).
3. Any `ConfigureRequestHandler` registered via `client.configure(...)` runs afterward and can inspect or modify `options.headers`.

## Working with `HttpBody`

`HttpBody` stores a `contentType` string and a lazy `content: () => BodyInit` factory invoked inside `HttpClient.fetch()`:

```ts
import { HttpBody } from "@aster-js/http";

// Built-in JSON helper (contentType = "application/json", lazy JSON.stringify)
const jsonBody = HttpBody.json({ id: 1, active: true });

// Plain text body
const textBody = new HttpBody("text/plain; charset=utf-8", () => "hello world");

// Form URL-encoded body
const formBody = new HttpBody(
    "application/x-www-form-urlencoded",
    () => new URLSearchParams({ grant_type: "client_credentials" })
);
```

Because `HttpClient.fetch()` always sets `headers["Content-Type"] = body.contentType`, avoid wrapping `FormData` in `HttpBody` unless you explicitly manage the multipart boundary in `contentType`.

## Request Cancellation with `AbortToken`

Every method accepts an optional trailing `token?: AbortToken` from `@aster-js/async` (defaulting to `AbortToken.none`). `RequestHandler` checks `token.throwIfAborted()` before calling `fetch()` and forwards `token.signal` as `RequestInit.signal`:

```ts
import { HttpClient } from "@aster-js/http";
import { AbortToken } from "@aster-js/async";

const client = new HttpClient({ baseAddress: "https://api.example.com/" });
const token = AbortToken.create();

const pending = client.get("reports/large", null, token);

// Cancel in-flight request
token.abort("User navigated away");

try {
    await pending;
} catch (err) {
    console.warn("Request cancelled:", err);
}
```

## Safe URL Construction with `url`

The `url` tagged template literal safely encodes interpolated values while leaving literal template text untouched:

```ts
import { url } from "@aster-js/http";

const workspaceId = "my workspace/1";
const reviewId = "rev#42?foo=bar";

url`/api/workspaces/${workspaceId}/reviews/${reviewId}`;
// => "/api/workspaces/my%20workspace%2F1/reviews/rev%2342%3Ffoo%3Dbar"
```

### Interpolation Behavior by Type

| Value Type | Result |
| :--- | :--- |
| `string`, `number`, `boolean` | `encodeURIComponent(String(value))` |
| `URLSearchParams` | `value.toString()` (no double-encoding of `&` or `=`) |
| `null`, `undefined` | `""` (empty string) |

```ts
import { url } from "@aster-js/http";

// Numbers & booleans
url`/api/tree?depth=${2}&hidden=${true}`;
// => "/api/tree?depth=2&hidden=true"

// URLSearchParams (include "?" in the template literal)
const params = new URLSearchParams({ workspace: "a/b", q: "hello world" });
url`/api/search?${params}`;
// => "/api/search?workspace=a%2Fb&q=hello+world"

// Null & undefined become empty strings
url`/api/items/${null}/sub/${undefined}`;
// => "/api/items//sub/"
```

## Unit Testing with a Stub `IRequestHandler`

Pass a stub `IRequestHandler` to `new HttpClient(options, stubHandler)` to test URL resolution, headers, request configuration, and handler pipelines without making network requests:

```ts
import { HttpClient, IRequestHandler, RequestOptions } from "@aster-js/http";
import { AbortToken } from "@aster-js/async";

const calls: Array<{ input: RequestInfo; options: RequestOptions; token: AbortToken }> = [];

const stubHandler: IRequestHandler = {
    async fetch(input, options, token) {
        calls.push({ input, options, token });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
};

const client = new HttpClient(
    { baseAddress: "https://aster.js/", defaultHeaders: { "X-App": "test" } },
    stubHandler
).configure(opts => {
    opts.headers = { ...opts.headers, "X-Dynamic": "1" };
});

const res = await client.get("/hello");
// calls[0].input === "https://aster.js/hello"
// calls[0].options.headers === { "X-App": "test", "X-Dynamic": "1" }
```
