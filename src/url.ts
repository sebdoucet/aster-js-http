export type UrlTemplateValue = string | number | boolean | null | undefined | URLSearchParams;

/**
 * Tagged template literal that safely encodes interpolated values with `encodeURIComponent`.
 *
 * - `string`, `number`, and `boolean` values are encoded via `encodeURIComponent(String(value))`.
 * - `URLSearchParams` values are serialized via `.toString()` without double-encoding `&` or `=`.
 * - `null` and `undefined` interpolate as an empty string `""`.
 *
 * @example
 * ```ts
 * const endpoint = url`/api/workflow/workspaces/${workspaceId}/reviews/${reviewId}`;
 * ```
 */
export function url(strings: TemplateStringsArray, ...values: UrlTemplateValue[]): string {
    let result = strings[0];
    for (let i = 0; i < values.length; i++) {
        const value = values[i];
        if (value instanceof URLSearchParams) {
            result += value.toString();
        }
        else if (value !== null && value !== undefined) {
            result += encodeURIComponent(String(value));
        }
        result += strings[i + 1];
    }
    return result;
}
