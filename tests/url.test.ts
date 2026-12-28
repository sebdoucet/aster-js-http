import { assert } from "chai";
import { url } from "../src/url";

describe("url", () => {
    it("Should return literal string when no interpolations are provided", () => {
        assert.equal(url`/api/workspaces`, "/api/workspaces");
    });

    it("Should encode path parameters with encodeURIComponent", () => {
        const workspaceId = "my workspace/1";
        const reviewId = "rev#42?foo=bar";
        assert.equal(
            url`/api/workflow/workspaces/${workspaceId}/reviews/${reviewId}`,
            "/api/workflow/workspaces/my%20workspace%2F1/reviews/rev%2342%3Ffoo%3Dbar"
        );
    });

    it("Should encode numbers and booleans", () => {
        assert.equal(
            url`/api/workspace/tree?depth=${2}&hidden=${true}`,
            "/api/workspace/tree?depth=2&hidden=true"
        );
    });

    it("Should serialize URLSearchParams without double-encoding", () => {
        const params = new URLSearchParams({ workspace: "a/b", q: "hello world" });
        assert.equal(
            url`/api/workspace/search?${params}`,
            "/api/workspace/search?workspace=a%2Fb&q=hello+world"
        );
    });

    it("Should interpolate null and undefined as empty strings", () => {
        assert.equal(
            url`/api/items/${null}/sub/${undefined}`,
            "/api/items//sub/"
        );
    });
});
