# 0002: External OS Pull Runner and Swappable Orchestrator Harness Interface

- **Status:** Accepted
- **Date:** 2026-12-09

## Context

[ADR 0001](0001-durable-object-sqlite-and-laptop-pull.md) assumed T3 Code only exposed thread launching inside an agent turn, so the initial laptop poller used a T3 `schedule_task` prompt. In practice, a scheduled T3 task binds to an active T3 thread and spins up an LLM session on every 15-minute poll—even when `agent_ledger` is empty—while `t3 thread start/list/show` already exposes thread orchestration over T3 Code's local CLI.

## Decision

1. **Move 15-minute polling outside T3 into an external process (`nestor-pull` + systemd user timer).** Empty polls call `nestor.jobs.claim` over HTTPS in Node and exit immediately with zero LLM tokens and zero open T3 polling threads.
2. **Isolate harness operations behind `OrchestratorHarness`.** Shared GitHub safety checks and PR reconciliation (`PullRequestInspector` over `gh`) stay harness-agnostic inside `packages/node-runtime`, while concrete harnesses implement only session lookup, isolated worktree launch, and outcome polling behind `OrchestratorHarness` (`T3CliOrchestratorAdapter` first, using `t3 thread start/list/show`).

## Alternatives Rejected

- **T3 `schedule_task` polling thread:** Consumes agent turns/tokens on empty ticks, clutters or binds to a workspace thread, and couples scheduling to T3 Code even if another orchestrator harness is used later.
- **Direct T3 WebSocket/internal RPC coupling in `nestor`:** Duplicates T3 Code's CLI auth/daemon handshake and ties Nestor to internal T3 server APIs rather than the public `t3 thread` CLI boundary.
