# Edge Runtime

`@nestor/edge-runtime` adapts AcidCat's `/mcp` and `/rpc` HTTP endpoints for the Cloudflare Worker runtime.

Every request receives a fresh AcidCat session bound to the request's `AcidCatServices` layer so isolate state is never leaked across callers.
