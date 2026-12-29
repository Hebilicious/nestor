import assert from "node:assert/strict";
import {
  createPrivateKey,
  createVerify,
  generateKeyPairSync,
  sign,
} from "node:crypto";

import { Effect, Layer, Predicate, Result, Schema } from "effect";
import { Base64Url } from "effect/encoding";
import { HttpClient, HttpClientResponse } from "effect/http";
import type { HttpClientRequest } from "effect/http";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import {
  NestorUpstreamErrorSchema,
  NestorValidationErrorSchema,
} from "./contracts.ts";
import { mintGitHubAppJwt } from "./github-auth.ts";
import {
  GitHubAppJwtSigner,
  GitHubClient,
  githubClientLayer,
  githubWorkspaceFileFetcherLayer,
} from "./github.ts";
import { WorkspaceFileFetcher } from "./workspace-discovery.ts";

const nodeJwtSignerLayer = Layer.succeed(
  GitHubAppJwtSigner,
  GitHubAppJwtSigner.of({
    signRs256: (pkcs8Der, signingInput) =>
      Effect.try({
        catch: (cause) =>
          NestorUpstreamErrorSchema.make({
            message: cause instanceof Error ? cause.message : String(cause),
            service: "github",
            status: 500,
          }),
        try: () => {
          const privateKey = createPrivateKey({
            format: "der",
            key: Buffer.from(pkcs8Der),
            type: "pkcs8",
          });
          return new Uint8Array(
            sign("RSA-SHA256", Buffer.from(signingInput), privateKey)
          );
        },
      }),
  })
);

const CapturedGraphQlSchema = Schema.Struct({
  query: Schema.String,
  variables: Schema.Record(Schema.String, Schema.Json),
});

// BOUNDARY: Decode outgoing mock GraphQL request bodies for assertions.
const decodeCapturedGraphQl = Schema.decodeUnknownSync(CapturedGraphQlSchema);

const textDecoder = new TextDecoder();

function decodeBase64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replaceAll("-", "+").replaceAll("_", "/");
  const paddingLength = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(`${normalized}${"=".repeat(paddingLength)}`, "base64");
}

function requestBodyText(request: HttpClientRequest.HttpClientRequest): string {
  if (Predicate.isTagged(request.body, "Uint8Array")) {
    return textDecoder.decode(request.body.body);
  }
  return "";
}

testEffect(
  "mints verifiable RS256 GitHub App JWTs for both PKCS#8 and PKCS#1 PEMs",
  () =>
    Effect.gen(function* () {
      const pkcs8Pair = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { format: "pem", type: "pkcs8" },
        publicKeyEncoding: { format: "pem", type: "spki" },
      });
      const pkcs1Pair = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { format: "pem", type: "pkcs1" },
        publicKeyEncoding: { format: "pem", type: "spki" },
      });

      const jwtPkcs8 = yield* mintGitHubAppJwt({
        appId: "12345",
        nowMillis: 1_700_000_000_000,
        privateKeyPem: pkcs8Pair.privateKey,
      }).pipe(Effect.provide(nodeJwtSignerLayer));
      const jwtPkcs1 = yield* mintGitHubAppJwt({
        appId: "67890",
        nowMillis: 1_700_000_000_000,
        privateKeyPem: pkcs1Pair.privateKey,
      }).pipe(Effect.provide(nodeJwtSignerLayer));

      const jwtMinTtl = yield* mintGitHubAppJwt({
        appId: "67890",
        nowMillis: 1_700_000_000_000,
        privateKeyPem: pkcs1Pair.privateKey,
        ttlSeconds: 60,
      }).pipe(Effect.provide(nodeJwtSignerLayer));

      const claimsSchema = Schema.fromJsonString(
        Schema.Struct({
          exp: Schema.Int,
          iat: Schema.Int,
          iss: Schema.String,
        })
      );
      const minTtlPayloadPart = jwtMinTtl.split(".")[1] ?? "";
      const minTtlJsonResult = Base64Url.decodeString(minTtlPayloadPart);
      assert.equal(Result.isSuccess(minTtlJsonResult), true);
      if (Result.isSuccess(minTtlJsonResult)) {
        const claims = yield* Schema.decodeUnknownEffect(claimsSchema)(
          minTtlJsonResult.success
        );
        assert.equal(claims.iat, 1_699_999_940);
        assert.equal(claims.exp, 1_700_000_060);
        assert.equal(claims.exp - claims.iat, 120);
      }

      for (const entry of [
        { jwt: jwtPkcs8, publicKey: pkcs8Pair.publicKey },
        { jwt: jwtPkcs1, publicKey: pkcs1Pair.publicKey },
        { jwt: jwtMinTtl, publicKey: pkcs1Pair.publicKey },
      ]) {
        const parts = entry.jwt.split(".");
        assert.equal(parts.length, 3);
        const [h, p, s] = parts;
        assert.ok(h !== undefined && p !== undefined && s !== undefined);
        const verifier = createVerify("RSA-SHA256");
        verifier.update(`${h}.${p}`);
        verifier.end();
        assert.equal(
          verifier.verify(entry.publicKey, decodeBase64UrlToBuffer(s)),
          true
        );
      }
    })
);

testEffect(
  "caches installation tokens, decodes batched GraphQL snapshots, and binds SQUASH expectedHeadOid on auto-merge",
  () =>
    Effect.gen(function* () {
      const keyPair = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { format: "pem", type: "pkcs1" },
        publicKeyEncoding: { format: "pem", type: "spki" },
      });

      let tokenRequests = 0;
      const recordedCalls: {
        readonly body: string;
        readonly url: string;
      }[] = [];

      const mockHttpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            const body = requestBodyText(request);
            recordedCalls.push({ body, url: request.url });

            if (request.url.endsWith("/app/installations/99/access_tokens")) {
              tokenRequests += 1;
              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    expires_at: "2099-01-01T00:00:00Z",
                    token: "ghs_test_install_token",
                  },
                  { status: 201 }
                )
              );
            }

            if (request.url.endsWith("/compare/base123...deadbeef1234")) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  files: [
                    {
                      filename: ".github/workflows/ci.yml",
                      status: "modified",
                      additions: 4,
                      deletions: 4,
                      patch:
                        "-      - uses: actions/setup-node@v4\n+      - uses: actions/setup-node@v5\n".repeat(
                          4
                        ),
                    },
                  ],
                })
              );
            }
            if (request.url.endsWith("/graphql")) {
              const payload = decodeCapturedGraphQl(JSON.parse(body));
              if (payload.query.includes("enablePullRequestAutoMerge")) {
                return HttpClientResponse.fromWeb(
                  request,
                  Response.json(
                    {
                      data: {
                        enablePullRequestAutoMerge: {
                          pullRequest: {
                            autoMergeRequest: {
                              enabledAt: "2026-12-08T00:00:00Z",
                              mergeMethod: "SQUASH",
                            },
                            id: "PR_node_1",
                            number: 42,
                          },
                        },
                      },
                    },
                    { status: 200 }
                  )
                );
              }

              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    data: {
                      r0: {
                        agentsMd: { text: "# AGENTS" },
                        cargoToml: null,
                        defaultBranchRef: { name: "main" },
                        isArchived: false,
                        issues: {
                          nodes: [
                            {
                              author: {
                                __typename: "User",
                                login: "Hebilicious",
                              },
                              authorAssociation: "OWNER",
                              body: "Fix edge crash",
                              createdAt: "2026-12-01T00:00:00Z",
                              labels: { nodes: [{ name: "bug" }] },
                              number: 5,
                              title: "Crash on empty input",
                              updatedAt: "2026-12-02T00:00:00Z",
                            },
                            {
                              author: {
                                __typename: "Bot",
                                login: "legacy-release",
                              },
                              authorAssociation: "NONE",
                              body: "Release check failed",
                              createdAt: "2026-12-02T00:00:00Z",
                              labels: { nodes: [] },
                              number: 6,
                              title: "Release warning",
                              updatedAt: "2026-12-02T01:00:00Z",
                            },
                          ],
                          totalCount: 2,
                        },
                        jsrJson: null,
                        kazixAppConfigJson: { text: "   " },
                        kazixJson: {
                          text: '{"release":{"mode":"deterministic"}}',
                        },
                        kazixPkl: null,
                        latestRelease: { tagName: "v0.1.0" },
                        moonYml: { text: "projects: ['*']" },
                        nameWithOwner: "Hebilicious/gommage",
                        packageJson: { text: '{"name":"@gommage/cli"}' },
                        pnpmWorkspace: null,
                        pullRequests: {
                          nodes: [
                            {
                              additions: 4,
                              author: { login: "renovate", __typename: "Bot" },
                              authorAssociation: "NONE",
                              autoMergeRequest: null,
                              baseRefName: "main",
                              baseRefOid: "base123",
                              body: "Update vitest",
                              changedFiles: 1,
                              commits: {
                                nodes: [
                                  {
                                    commit: {
                                      statusCheckRollup: {
                                        contexts: {
                                          nodes: [
                                            {
                                              __typename: "CheckRun",
                                              conclusion: "SUCCESS",
                                              name: "vaporpress-docs-build",
                                              status: "COMPLETED",
                                            },
                                          ],
                                        },
                                        state: "SUCCESS",
                                      },
                                    },
                                  },
                                ],
                              },
                              createdAt: "2026-12-03T00:00:00Z",
                              deletions: 4,
                              files: {
                                nodes: [{ path: ".github/workflows/ci.yml" }],
                              },
                              headRefName: "renovate/vitest-5.x",
                              headRefOid: "deadbeef1234",
                              id: "PR_node_1",
                              isCrossRepository: false,
                              isDraft: false,
                              labels: { nodes: [{ name: "dependencies" }] },
                              mergeStateStatus: "CLEAN",
                              mergeable: "MERGEABLE",
                              number: 42,
                              reviewThreads: {
                                nodes: [{ isResolved: true }],
                                pageInfo: { hasNextPage: false },
                              },
                              title: "chore(deps): update vitest",
                              updatedAt: "2026-12-03T01:00:00Z",
                            },
                          ],
                          totalCount: 1,
                        },
                        mergedPullRequests: {
                          nodes: [
                            {
                              body: "Adds API field",
                              files: { nodes: [{ path: "src/index.ts" }] },
                              mergeCommit: { oid: "mergedsha99" },
                              mergedAt: "2026-12-03T02:00:00Z",
                              number: 41,
                              title: "feat: add field",
                            },
                          ],
                        },
                        pyprojectToml: null,
                        readmeMd: { text: "# gommage" },
                        releaseYaml: null,
                        releaseYml: {
                          text: "uses: actions/create-github-app-token",
                        },
                        oxfmtConfig: { text: "export default {};" },
                        oxlintConfig: { text: "export default {};" },
                        renovateHiddenJson: null,
                        renovateJson: { text: '{"extends":[]}' },
                        nestorSkill: { text: "project instructions" },
                        skillsDir: { entries: [{ name: "release" }] },
                        stargazerCount: 19,
                      },
                      r1: {
                        agentsMd: null,
                        cargoToml: null,
                        defaultBranchRef: { name: "master" },
                        isArchived: true,
                        issues: { nodes: [], totalCount: 0 },
                        jsrJson: null,
                        latestRelease: null,
                        moonYml: null,
                        nameWithOwner: "Hebilicious/archived-old",
                        oxfmtrcJson: { text: "{}" },
                        oxlintrcJson: { text: "{}" },
                        packageJson: null,
                        pnpmWorkspace: null,
                        pullRequests: { nodes: [], totalCount: 0 },
                        pyprojectToml: null,
                        readmeMd: { text: "# old" },
                        releasePleaseYml: {
                          text: "uses: actions/create-github-app-token",
                        },
                        releaseYaml: null,
                        releaseYml: null,
                        renovateHiddenJson: {
                          text: '{"extends":["github>Hebilicious/renovate-config"]}',
                        },
                        renovateJson: { text: '{"extends":[]}' },
                        nestorSkill: null,
                        skillsDir: null,
                        stargazerCount: 105,
                      },
                    },
                  },
                  { status: 200 }
                )
              );
            }

            if (request.url.endsWith("/comments")) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    html_url:
                      "https://github.com/Hebilicious/gommage/issues/5#issuecomment-1",
                    id: 777,
                  },
                  { status: 201 }
                )
              );
            }

            return HttpClientResponse.fromWeb(
              request,
              Response.json([{ name: "nestor-triaged" }], { status: 200 })
            );
          })
        )
      );

      const clientLayer = githubClientLayer({
        appId: "42000",
        installationId: "99",
        privateKeyPem: keyPair.privateKey,
      }).pipe(Layer.provide(mockHttpLayer), Layer.provide(nodeJwtSignerLayer));

      yield* Effect.gen(function* () {
        const github = yield* GitHubClient;
        const [firstBatch, secondBatch] = yield* Effect.all(
          [
            github.fetchRepoSnapshots(
              ["Hebilicious/gommage", "Hebilicious/archived-old"],
              { includeDiffs: true }
            ),
            github.fetchRepoSnapshots([
              "Hebilicious/gommage",
              "Hebilicious/archived-old",
            ]),
          ],
          { concurrency: "unbounded" }
        );
        assert.equal(firstBatch.length, 2);
        assert.equal(secondBatch.length, 2);
        const [activeRepo, archivedRepo] = firstBatch;
        if (activeRepo === undefined || archivedRepo === undefined) {
          assert.fail("Expected active and archived snapshots");
        }
        assert.equal(activeRepo.isArchived, false);
        assert.equal(activeRepo.issues[0]?.authorAssociation, "OWNER");
        assert.equal(activeRepo.issues[0]?.authorIsBot, false);
        assert.equal(activeRepo.issues[1]?.authorLogin, "legacy-release");
        assert.equal(activeRepo.issues[1]?.authorIsBot, true);
        assert.equal(activeRepo.latestRelease, "v0.1.0");
        assert.equal(activeRepo.pullRequests[0]?.authorIsBot, true);
        assert.equal(activeRepo.pullRequests[0]?.headRefOid, "deadbeef1234");
        assert.equal(activeRepo.pullRequests[0]?.diff?.head, "deadbeef1234");
        assert.ok(
          activeRepo.pullRequests[0]?.diff?.patch.includes(
            "+      - uses: actions/setup-node@v5"
          )
        );
        assert.equal(secondBatch[0]?.pullRequests[0]?.diff, undefined);
        assert.equal(activeRepo.pullRequests[0]?.checksState, "SUCCESS");
        assert.equal(
          activeRepo.pullRequests[0]?.hasUnresolvedReviewThreads,
          false
        );
        assert.equal(activeRepo.files.hasSkillsDir, true);
        assert.equal(activeRepo.files.nestorSkillText, "project instructions");
        assert.deepEqual(activeRepo.files.skillNames, ["release"]);
        assert.deepEqual(activeRepo.pullRequests[0]?.checkContexts, [
          {
            conclusion: "SUCCESS",
            name: "vaporpress-docs-build",
            state: "COMPLETED",
          },
        ]);
        assert.deepEqual(activeRepo.mergedPullRequests, [
          {
            body: "Adds API field",
            files: ["src/index.ts"],
            mergeCommitOid: "mergedsha99",
            mergedAt: "2026-12-03T02:00:00Z",
            number: 41,
            title: "feat: add field",
          },
        ]);
        assert.equal(
          activeRepo.files.kazixConfigText,
          '{"release":{"mode":"deterministic"}}'
        );
        assert.equal(activeRepo.files.kazixPklText, null);
        assert.equal(activeRepo.files.oxlintConfigText, "export default {};");
        assert.equal(activeRepo.files.oxfmtConfigText, "export default {};");
        assert.equal(archivedRepo.isArchived, true);
        assert.equal(archivedRepo.stars, 105);
        assert.equal(archivedRepo.files.oxlintConfigText, "{}");
        assert.equal(archivedRepo.files.oxfmtConfigText, "{}");
        assert.equal(
          archivedRepo.files.releaseWorkflowText,
          "uses: actions/create-github-app-token"
        );
        assert.equal(
          archivedRepo.files.renovateConfigText,
          '{"extends":["github>Hebilicious/renovate-config"]}'
        );

        const autoMerge = yield* github.enablePullRequestAutoMerge({
          expectedHeadOid: "deadbeef1234",
          pullRequestId: "PR_node_1",
        });
        assert.equal(autoMerge.mergeMethod, "SQUASH");
        assert.equal(autoMerge.number, 42);

        const comment = yield* github.addIssueComment({
          body: "Queued for triage.",
          issueNumber: 5,
          repo: "Hebilicious/gommage",
        });
        assert.equal(comment.id, 777);

        const labels = yield* github.addLabels({
          issueNumber: 5,
          labels: ["nestor-triaged"],
          repo: "Hebilicious/gommage",
        });
        assert.deepEqual(labels, ["nestor-triaged"]);

        assert.equal(tokenRequests, 1);
        const autoMergeCall = recordedCalls.find((call) =>
          call.body.includes("NestorEnableAutoMerge")
        );
        assert.ok(autoMergeCall !== undefined);
        const parsedVars = decodeCapturedGraphQl(
          JSON.parse(autoMergeCall.body)
        ).variables;
        assert.deepEqual(parsedVars, {
          expectedHeadOid: "deadbeef1234",
          mergeMethod: "SQUASH",
          pullRequestId: "PR_node_1",
        });
      }).pipe(Effect.provide(clientLayer));
    })
);

testEffect(
  "maps HTTP failures, GraphQL errors, and malformed repo slugs to typed errors",
  () =>
    Effect.gen(function* () {
      const keyPair = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { format: "pem", type: "pkcs8" },
        publicKeyEncoding: { format: "pem", type: "spki" },
      });

      const errorHttpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            if (request.url.endsWith("/access_tokens")) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    expires_at: "2099-01-01T00:00:00Z",
                    token: "ghs_err",
                  },
                  { status: 201 }
                )
              );
            }
            if (request.url.endsWith("/comments")) {
              return HttpClientResponse.fromWeb(
                request,
                new Response("API rate limit exceeded", { status: 403 })
              );
            }
            const body = requestBodyText(request);
            if (body.includes("NestorRepoBatch")) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({ data: { r0: null } }, { status: 200 })
              );
            }
            return HttpClientResponse.fromWeb(
              request,
              Response.json(
                {
                  errors: [{ message: "Head branch was modified" }],
                },
                { status: 200 }
              )
            );
          })
        )
      );

      const clientLayer = githubClientLayer({
        appId: "42000",
        installationId: "99",
        privateKeyPem: keyPair.privateKey,
      }).pipe(Layer.provide(errorHttpLayer), Layer.provide(nodeJwtSignerLayer));

      yield* Effect.gen(function* () {
        const github = yield* GitHubClient;
        for (const badRepo of [
          "invalid-slug",
          "Hebilicious/..",
          "Hebilicious/repo?x=1",
        ]) {
          const validationError = yield* Effect.flip(
            github.fetchRepoSnapshots([badRepo])
          );
          assert.equal(
            Schema.is(NestorValidationErrorSchema)(validationError),
            true
          );
        }

        const httpError = yield* Effect.flip(
          github.addIssueComment({
            body: "Test",
            issueNumber: 1,
            repo: "Hebilicious/gommage",
          })
        );
        assert.equal(Schema.is(NestorUpstreamErrorSchema)(httpError), true);
        if (Schema.is(NestorUpstreamErrorSchema)(httpError)) {
          assert.equal(httpError.status, 403);
          assert.equal(httpError.service, "github");
        }

        const missingRepoError = yield* Effect.flip(
          github.fetchRepoSnapshots(["Hebilicious/missing-repo"])
        );
        assert.equal(
          Schema.is(NestorUpstreamErrorSchema)(missingRepoError),
          true
        );
        if (Schema.is(NestorUpstreamErrorSchema)(missingRepoError)) {
          assert.equal(missingRepoError.status, 404);
        }

        const graphQlError = yield* Effect.flip(
          github.enablePullRequestAutoMerge({
            expectedHeadOid: "old-sha",
            pullRequestId: "PR_1",
          })
        );
        assert.equal(Schema.is(NestorUpstreamErrorSchema)(graphQlError), true);
        if (Schema.is(NestorUpstreamErrorSchema)(graphQlError)) {
          assert.equal(graphQlError.status, 422);
        }
      }).pipe(Effect.provide(clientLayer));

      const cleanFallbackHttpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            if (
              request.method === "POST" &&
              request.url.endsWith("/app/installations/99/access_tokens")
            ) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    expires_at: "2099-01-01T00:00:00Z",
                    token: "ghs_clean_merge_token",
                  },
                  { status: 201 }
                )
              );
            }
            const body = requestBodyText(request);
            if (body.includes("NestorEnableAutoMerge")) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    errors: [{ message: "Pull request is in clean status" }],
                  },
                  { status: 200 }
                )
              );
            }
            return HttpClientResponse.fromWeb(
              request,
              Response.json(
                {
                  data: {
                    mergePullRequest: {
                      pullRequest: {
                        id: "PR_CLEAN",
                        mergedAt: "2026-12-08T12:00:00Z",
                        number: 12,
                      },
                    },
                  },
                },
                { status: 200 }
              )
            );
          })
        )
      );
      const cleanClientLayer = githubClientLayer({
        appId: "42000",
        installationId: "99",
        privateKeyPem: keyPair.privateKey,
      }).pipe(
        Layer.provide(cleanFallbackHttpLayer),
        Layer.provide(nodeJwtSignerLayer)
      );
      const cleanMerged = yield* GitHubClient.use((github) =>
        github.enablePullRequestAutoMerge({
          expectedHeadOid: "clean-head-sha",
          pullRequestId: "PR_CLEAN",
        })
      ).pipe(Effect.provide(cleanClientLayer));
      assert.equal(cleanMerged.number, 12);
      assert.equal(cleanMerged.enabledAt, "2026-12-08T12:00:00Z");
    })
);

testEffect(
  "githubWorkspaceFileFetcherLayer discovers filtered workspace manifests via git trees + GraphQL and handles empty repos",
  () =>
    Effect.gen(function* () {
      const pair = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { format: "pem", type: "pkcs8" },
        publicKeyEncoding: { format: "pem", type: "spki" },
      });

      const capturedRequests: string[] = [];
      const mockHttpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          capturedRequests.push(`${request.method} ${request.url}`);

          if (
            request.method === "POST" &&
            request.url.endsWith("/app/installations/77/access_tokens")
          ) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    expires_at: new Date(
                      Date.now() + 60 * 60 * 1000
                    ).toISOString(),
                    token: "ghs_tree_token",
                  },
                  { status: 201 }
                )
              )
            );
          }

          if (
            request.method === "GET" &&
            request.url.includes(
              "/repos/Hebilicious/gommage/git/trees/main?recursive=1"
            )
          ) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    tree: [
                      { path: "packages/core", type: "tree" },
                      { path: ".moon/workspace.yml", type: "blob" },
                      { path: "packages/core/package.json", type: "blob" },
                      { path: "apps/cli/package.json", type: "blob" },
                      { path: "node_modules/pkg/package.json", type: "blob" },
                      { path: "fixtures/demo/package.json", type: "blob" },
                      { path: "README.md", type: "blob" },
                    ],
                  },
                  { status: 200 }
                )
              )
            );
          }

          if (
            request.method === "GET" &&
            request.url.includes("/repos/Hebilicious/empty-repo/git/trees/")
          ) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response("Git Repository is empty.", { status: 409 })
              )
            );
          }

          if (request.method === "POST" && request.url.endsWith("/graphql")) {
            const payload = decodeCapturedGraphQl(
              JSON.parse(requestBodyText(request))
            );
            assert.equal(payload.variables.owner, "Hebilicious");
            assert.equal(payload.variables.name, "gommage");
            assert.equal(payload.variables.e0, "main:.moon/workspace.yml");
            assert.equal(payload.variables.e1, "main:apps/cli/package.json");
            assert.equal(
              payload.variables.e2,
              "main:packages/core/package.json"
            );
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    data: {
                      repository: {
                        f0: {
                          text: "projects:\n  - 'packages/*'\n  - 'apps/*'\n",
                        },
                        f1: {
                          text: '{"name":"@gommage/cli","version":"0.1.0"}',
                        },
                        f2: {
                          text: '{"name":"@gommage/core","version":"0.1.0"}',
                        },
                      },
                    },
                  },
                  { status: 200 }
                )
              )
            );
          }

          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response("Not found", { status: 404 })
            )
          );
        })
      );

      const fetcherLayer = githubWorkspaceFileFetcherLayer({
        apiBaseUrl: "https://api.github.test",
        appId: "42",
        installationId: "77",
        privateKeyPem: pair.privateKey,
      }).pipe(Layer.provide(Layer.mergeAll(mockHttpLayer, nodeJwtSignerLayer)));

      yield* Effect.gen(function* () {
        const fetcher = yield* WorkspaceFileFetcher;
        const manifests = yield* fetcher.listPackageManifests(
          "Hebilicious/gommage",
          "main"
        );
        assert.deepEqual(
          manifests.map((entry) => entry.path),
          [
            ".moon/workspace.yml",
            "apps/cli/package.json",
            "packages/core/package.json",
          ]
        );
        assert.equal(manifests[1]?.content.includes("@gommage/cli"), true);
        assert.equal(
          capturedRequests.some((line) => line.includes("empty-repo")),
          false
        );

        const emptyRepo = yield* fetcher.listPackageManifests(
          "Hebilicious/empty-repo",
          "main"
        );
        assert.deepEqual(emptyRepo, []);
      }).pipe(Effect.provide(fetcherLayer));
    })
);

testEffect(
  "githubClientLayer fetches and decodes GitHub Releases asset downloads and 14-day traffic views/clones",
  () =>
    Effect.gen(function* () {
      const pair = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { format: "pem", type: "pkcs8" },
        publicKeyEncoding: { format: "pem", type: "spki" },
      });

      let clonesShouldFail = false;
      const mockHttpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          if (request.url.endsWith("/access_tokens")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  { expires_at: "2099-01-01T00:00:00Z", token: "ghs_metrics" },
                  { status: 201 }
                )
              )
            );
          }
          if (request.url.includes("/releases?per_page=100")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  [
                    { assets: [{ download_count: 15 }, { download_count: 5 }] },
                    { assets: [{ download_count: 30 }] },
                  ],
                  { status: 200 }
                )
              )
            );
          }
          if (request.url.endsWith("/traffic/views")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    views: [
                      {
                        count: 22,
                        timestamp: "2026-12-08T00:00:00Z",
                        uniques: 11,
                      },
                      {
                        count: 10,
                        timestamp: "2026-12-07T00:00:00Z",
                        uniques: 7,
                      },
                    ],
                  },
                  { status: 200 }
                )
              )
            );
          }
          if (request.url.endsWith("/traffic/clones")) {
            if (clonesShouldFail) {
              return Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  new Response("forbidden", { status: 403 })
                )
              );
            }
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  {
                    clones: [
                      {
                        count: 5,
                        timestamp: "2026-12-08T00:00:00Z",
                        uniques: 4,
                      },
                    ],
                  },
                  { status: 200 }
                )
              )
            );
          }
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response("Not found", { status: 404 })
            )
          );
        })
      );

      const clientLayer = githubClientLayer({
        apiBaseUrl: "https://api.github.test",
        appId: "42",
        installationId: "77",
        privateKeyPem: pair.privateKey,
      }).pipe(Layer.provide(Layer.mergeAll(mockHttpLayer, nodeJwtSignerLayer)));

      yield* Effect.gen(function* () {
        const client = yield* GitHubClient;
        const releases = yield* client.fetchRepoReleases("Hebilicious/acidcat");
        assert.deepEqual(releases, {
          releaseCount: 2,
          totalAssetDownloads: 50,
        });

        const traffic = yield* client.fetchRepoTraffic("Hebilicious/acidcat");
        assert.deepEqual(traffic, {
          clones: [{ count: 5, date: "2026-12-08", uniques: 4 }],
          views: [
            { count: 10, date: "2026-12-07", uniques: 7 },
            { count: 22, date: "2026-12-08", uniques: 11 },
          ],
        });

        clonesShouldFail = true;
        const partialTraffic = yield* client.fetchRepoTraffic(
          "Hebilicious/acidcat"
        );
        assert.equal(partialTraffic.views.length, 2);
        assert.equal(partialTraffic.clones.length, 0);
        assert.equal(partialTraffic.partialErrors?.[0]?.endpoint, "clones");
      }).pipe(Effect.provide(clientLayer));
    })
);

function makeMinimalRawRepo(nameWithOwner: string) {
  return {
    agentsMd: null,
    cargoToml: null,
    ciYaml: null,
    ciYml: null,
    defaultBranchRef: { name: "main" },
    isArchived: false,
    issues: { nodes: [], totalCount: 0 },
    jsrJson: null,
    kazixAppConfigJson: null,
    kazixJson: null,
    kazixPkl: null,
    latestRelease: null,
    mergedPullRequests: { nodes: [] },
    moonYml: null,
    nameWithOwner,
    nestorSkill: null,
    oxfmtConfig: null,
    oxfmtrcJson: null,
    oxlintConfig: null,
    oxlintrcJson: null,
    packageJson: null,
    pnpmWorkspace: null,
    pullRequests: { nodes: [], totalCount: 0 },
    pyprojectToml: null,
    readmeMd: null,
    releasePleaseYml: null,
    releaseYaml: null,
    releaseYml: null,
    renovateHiddenJson: null,
    renovateJson: null,
    renovateJson5: null,
    renovatercJson: null,
    skillsDir: null,
    stargazerCount: 5,
  };
}

testEffect(
  "fetchRepoSnapshots isolates per-repo GraphQL errors in multi-repo batches while failing loudly on single-repo, unattributed, or total failures",
  () =>
    Effect.gen(function* () {
      const pair = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { format: "pem", type: "pkcs8" },
        publicKeyEncoding: { format: "pem", type: "spki" },
      });

      let mode:
        | "partial_forbidden"
        | "partial_null"
        | "single_forbidden"
        | "unattributed_error"
        | "all_failed" = "partial_forbidden";

      const mockHttpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          if (request.url.endsWith("/access_tokens")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  { expires_at: "2099-01-01T00:00:00Z", token: "ghs_batch" },
                  { status: 201 }
                )
              )
            );
          }
          if (request.method === "POST" && request.url.endsWith("/graphql")) {
            if (mode === "partial_forbidden") {
              return Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  Response.json({
                    data: {
                      r0: makeMinimalRawRepo("Hebilicious/gommage"),
                      r1: {
                        ...makeMinimalRawRepo("Hebilicious/shelfkit"),
                        pullRequests: { nodes: [null], totalCount: 1 },
                      },
                    },
                    errors: [
                      {
                        message: "Resource not accessible by integration",
                        path: [
                          "r1",
                          "pullRequests",
                          "nodes",
                          0,
                          "commits",
                          "nodes",
                          0,
                          "commit",
                          "statusCheckRollup",
                        ],
                        type: "FORBIDDEN",
                      },
                    ],
                  })
                )
              );
            }
            if (mode === "partial_null") {
              return Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  Response.json({
                    data: {
                      r0: makeMinimalRawRepo("Hebilicious/gommage"),
                      r1: null,
                    },
                  })
                )
              );
            }
            if (mode === "single_forbidden") {
              return Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  Response.json({
                    data: {
                      r0: makeMinimalRawRepo("Hebilicious/shelfkit"),
                    },
                    errors: [
                      {
                        message: "Resource not accessible by integration",
                        path: ["r0", "pullRequests"],
                        type: "FORBIDDEN",
                      },
                    ],
                  })
                )
              );
            }
            if (mode === "unattributed_error") {
              return Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  Response.json({
                    data: {
                      r0: makeMinimalRawRepo("Hebilicious/gommage"),
                      r1: makeMinimalRawRepo("Hebilicious/cssforge"),
                    },
                    errors: [{ message: "API rate limit exceeded" }],
                  })
                )
              );
            }
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({
                  data: { r0: null, r1: null },
                  errors: [
                    {
                      message: "Could not resolve r0",
                      path: ["r0"],
                    },
                    {
                      message: "Could not resolve r1",
                      path: ["r1"],
                    },
                  ],
                })
              )
            );
          }
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response("Not found", { status: 404 })
            )
          );
        })
      );

      const clientLayer = githubClientLayer({
        apiBaseUrl: "https://api.github.test",
        appId: "42",
        installationId: "77",
        privateKeyPem: pair.privateKey,
      }).pipe(Layer.provide(Layer.mergeAll(mockHttpLayer, nodeJwtSignerLayer)));

      yield* Effect.gen(function* () {
        const client = yield* GitHubClient;

        mode = "partial_forbidden";
        const isolatedForbidden = yield* client.fetchRepoSnapshots([
          "Hebilicious/gommage",
          "Hebilicious/shelfkit",
        ]);
        assert.deepEqual(
          isolatedForbidden.map((entry) => entry.repo),
          ["Hebilicious/gommage"]
        );

        mode = "partial_null";
        const isolatedNull = yield* client.fetchRepoSnapshots([
          "Hebilicious/gommage",
          "Hebilicious/deleted-repo",
        ]);
        assert.deepEqual(
          isolatedNull.map((entry) => entry.repo),
          ["Hebilicious/gommage"]
        );

        mode = "single_forbidden";
        const singleFailure = yield* client
          .fetchRepoSnapshots(["Hebilicious/shelfkit"])
          .pipe(Effect.result);
        assert.equal(Result.isFailure(singleFailure), true);
        if (Result.isFailure(singleFailure)) {
          assert.equal(singleFailure.failure._tag, "NestorUpstreamError");
        }

        mode = "unattributed_error";
        const unattributedFailure = yield* client
          .fetchRepoSnapshots(["Hebilicious/gommage", "Hebilicious/cssforge"])
          .pipe(Effect.result);
        assert.equal(Result.isFailure(unattributedFailure), true);
        if (Result.isFailure(unattributedFailure)) {
          assert.equal(unattributedFailure.failure._tag, "NestorUpstreamError");
        }

        mode = "all_failed";
        const allFailed = yield* client
          .fetchRepoSnapshots(["Hebilicious/a", "Hebilicious/b"])
          .pipe(Effect.result);
        assert.equal(Result.isFailure(allFailed), true);
        if (Result.isFailure(allFailed)) {
          assert.equal(allFailed.failure._tag, "NestorUpstreamError");
        }
      }).pipe(Effect.provide(clientLayer));
    })
);

function makeOwnerPrNode(
  number: number,
  headRefName: string,
  headRefOid: string
) {
  return {
    additions: 2,
    author: { __typename: "User", login: "Hebilicious" },
    authorAssociation: "OWNER",
    autoMergeRequest: null,
    baseRefName: "main",
    baseRefOid: "base000000000000000000000000000000000000",
    body: "Maintenance PR",
    changedFiles: 1,
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              contexts: { nodes: [] },
              state: "SUCCESS",
            },
          },
        },
      ],
    },
    createdAt: "2026-12-20T00:00:00Z",
    deletions: 1,
    files: { nodes: [{ path: "src/index.ts" }] },
    headRefName,
    headRefOid,
    id: `PR_${String(number)}`,
    isCrossRepository: false,
    isDraft: false,
    labels: { nodes: [] },
    mergeStateStatus: "CLEAN",
    mergeable: "MERGEABLE",
    number,
    reviewThreads: { nodes: [], pageInfo: { hasNextPage: false } },
    title: `PR #${String(number)}`,
    updatedAt: "2026-12-20T01:00:00Z",
  };
}

testEffect(
  "fetchRepoSnapshots fetches diffs for ledger-tracked non-nestor PRs while skipping untracked owner feature PRs",
  () =>
    Effect.gen(function* () {
      const pair = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { format: "pem", type: "pkcs8" },
        publicKeyEncoding: { format: "pem", type: "spki" },
      });

      const compareUrls: string[] = [];
      const mockHttpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          if (request.url.endsWith("/access_tokens")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  { expires_at: "2099-01-01T00:00:00Z", token: "ghs_diff" },
                  { status: 201 }
                )
              )
            );
          }
          if (request.method === "POST" && request.url.endsWith("/graphql")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({
                  data: {
                    r0: {
                      ...makeMinimalRawRepo("Hebilicious/gommage"),
                      pullRequests: {
                        nodes: [
                          makeOwnerPrNode(
                            25,
                            "chore/legacy-ledger-pr",
                            "ledgerhead111111111111111111111111111111"
                          ),
                          makeOwnerPrNode(
                            64,
                            "feat/owner-feature",
                            "ownerhead2222222222222222222222222222222"
                          ),
                        ],
                        totalCount: 2,
                      },
                    },
                  },
                })
              )
            );
          }
          if (request.url.includes("/compare/")) {
            compareUrls.push(request.url);
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({
                  files: [
                    {
                      additions: 2,
                      deletions: 1,
                      filename: "src/index.ts",
                      patch: "-old\n+new\n+line",
                      status: "modified",
                    },
                  ],
                })
              )
            );
          }
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response("Not found", { status: 404 })
            )
          );
        })
      );

      const clientLayer = githubClientLayer({
        apiBaseUrl: "https://api.github.test",
        appId: "42",
        installationId: "77",
        privateKeyPem: pair.privateKey,
      }).pipe(Layer.provide(Layer.mergeAll(mockHttpLayer, nodeJwtSignerLayer)));

      yield* Effect.gen(function* () {
        const client = yield* GitHubClient;
        const snapshots = yield* client.fetchRepoSnapshots(
          ["Hebilicious/gommage"],
          {
            includeDiffs: true,
            trackedPrNumbersByRepo: new Map([
              ["Hebilicious/gommage", new Set([25])],
            ]),
          }
        );
        assert.equal(compareUrls.length, 1);
        assert.match(compareUrls[0] ?? "", /ledgerhead111/u);
        const prs = snapshots[0]?.pullRequests ?? [];
        assert.equal(
          prs.find((pr) => pr.number === 25)?.diff?.head,
          "ledgerhead111111111111111111111111111111"
        );
        assert.equal(prs.find((pr) => pr.number === 64)?.diff, undefined);
      }).pipe(Effect.provide(clientLayer));
    })
);
