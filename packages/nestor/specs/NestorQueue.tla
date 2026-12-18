------------------------------ MODULE NestorQueue ------------------------------
\* Models atomic NestorDO SQLite job-lease, approval, cross-model assignment,
\* and retry transitions across:
\*   - packages/nestor/src/job-lease.machine.ts
\*   - packages/nestor/src/queue.ts
\*   - packages/nestor/src/sweep.ts (skills retry, external issue gate, stale batch retire)
\*   - packages/nestor/src/sql/{mark_job_claimed,update_ledger_job_report,
\*       requeue_expired_leases,fail_expired_leases,approve_external_issue_job}.sql
EXTENDS Integers, FiniteSets

CONSTANTS Jobs, Workers, MaxAttempts, MaxRounds

Null == "none"
Families == {"anthropic", "openai", "google"}
JobKinds == {"standard", "external_issue", "skills", "renovate"}
Statuses == {
  "queued", "claimed", "running", "needs_review",
  "done", "blocked", "failed", "automerged", "released"
}
ActiveStatuses == {"claimed", "running"}
TerminalStatuses == {"done", "blocked", "failed", "automerged", "released"}

VARIABLES
  status, jobKind, ownerApproved,
  holder, claimToken, workerToken, staleReportAccepted,
  attempts, round, implFam, revFam

vars == <<
  status, jobKind, ownerApproved,
  holder, claimToken, workerToken, staleReportAccepted,
  attempts, round, implFam, revFam
>>

Init ==
  /\ jobKind \in [Jobs -> JobKinds]
  /\ ownerApproved = [j \in Jobs |-> jobKind[j] # "external_issue"]
  /\ status = [j \in Jobs |-> IF jobKind[j] = "external_issue" THEN "needs_review" ELSE "queued"]
  /\ holder = [j \in Jobs |-> Null]
  /\ claimToken = [j \in Jobs |-> 0]
  /\ workerToken = [w \in Workers |-> [j \in Jobs |-> 0]]
  /\ staleReportAccepted = FALSE
  /\ attempts = [j \in Jobs |-> 0]
  /\ round = [j \in Jobs |-> 1]
  /\ implFam = [j \in Jobs |-> Null]
  /\ revFam = [j \in Jobs |-> Null]

\* approveExternalIssueJob (queue.ts) + evaluateJobApproveTransition (job-lease.machine.ts)
ApproveExternalIssue(j) ==
  /\ status[j] = "needs_review"
  /\ jobKind[j] = "external_issue"
  /\ attempts[j] = 0
  /\ status' = [status EXCEPT ![j] = "queued"]
  /\ ownerApproved' = [ownerApproved EXCEPT ![j] = TRUE]
  /\ UNCHANGED <<jobKind, holder, claimToken, workerToken, staleReportAccepted, attempts, round, implFam, revFam>>

\* claimNextJob (queue.ts) + evaluateJobClaimTransition (job-lease.machine.ts) + mark_job_claimed.sql
Claim(j, w, implF, revF) ==
  /\ status[j] = "queued"
  /\ (jobKind[j] # "external_issue" \/ ownerApproved[j])
  /\ attempts[j] < MaxAttempts
  /\ round[j] <= MaxRounds
  /\ implF \in Families
  /\ revF \in Families
  /\ implF # revF
  /\ LET nextToken == attempts[j] + 1
     IN /\ status' = [status EXCEPT ![j] = "claimed"]
        /\ holder' = [holder EXCEPT ![j] = w]
        /\ claimToken' = [claimToken EXCEPT ![j] = nextToken]
        /\ workerToken' = [workerToken EXCEPT ![w][j] = nextToken]
        /\ attempts' = [attempts EXCEPT ![j] = nextToken]
        /\ implFam' = [implFam EXCEPT ![j] = implF]
        /\ revFam' = [revFam EXCEPT ![j] = revF]
  /\ UNCHANGED <<jobKind, ownerApproved, staleReportAccepted, round>>

\* reportJobOutcome(outcome="running") (queue.ts) + validateReportTarget + update_ledger_job_report.sql
ReportRunning(j, w, nextRevF) ==
  /\ status[j] \in ActiveStatuses
  /\ claimToken[j] # 0
  /\ workerToken[w][j] = claimToken[j]
  /\ nextRevF \in Families
  /\ nextRevF # implFam[j]
  /\ status' = [status EXCEPT ![j] = "running"]
  /\ revFam' = [revFam EXCEPT ![j] = nextRevF]
  /\ staleReportAccepted' = (staleReportAccepted \/ (w # holder[j]))
  /\ UNCHANGED <<jobKind, ownerApproved, holder, claimToken, workerToken, attempts, round, implFam>>

\* reapExpiredLeasesSync (queue.ts) + requeue_expired_leases.sql + fail_expired_leases.sql
ExpireLease(j) ==
  /\ status[j] \in ActiveStatuses
  /\ IF attempts[j] < MaxAttempts
     THEN status' = [status EXCEPT ![j] = "queued"]
     ELSE status' = [status EXCEPT ![j] = "failed"]
  /\ holder' = [holder EXCEPT ![j] = Null]
  /\ claimToken' = [claimToken EXCEPT ![j] = 0]
  /\ UNCHANGED <<jobKind, ownerApproved, workerToken, staleReportAccepted, attempts, round, implFam, revFam>>

\* reportJobOutcome(outcome="quota_limit") (queue.ts) + validateReportTarget + job-lease.machine.ts
ReportQuotaLimit(j, w, nextRevF) ==
  /\ status[j] \in ActiveStatuses
  /\ claimToken[j] # 0
  /\ workerToken[w][j] = claimToken[j]
  /\ nextRevF \in Families
  /\ nextRevF # implFam[j]
  /\ IF attempts[j] >= MaxAttempts
     THEN status' = [status EXCEPT ![j] = "failed"]
     ELSE status' = [status EXCEPT ![j] = "queued"]
  /\ revFam' = [revFam EXCEPT ![j] = nextRevF]
  /\ holder' = [holder EXCEPT ![j] = Null]
  /\ claimToken' = [claimToken EXCEPT ![j] = 0]
  /\ staleReportAccepted' = (staleReportAccepted \/ (w # holder[j]))
  /\ UNCHANGED <<jobKind, ownerApproved, workerToken, attempts, round, implFam>>

\* reportJobOutcome(outcome="changes_requested") (queue.ts) + validateReportTarget + job-lease.machine.ts
ReportChangesRequested(j, w, nextRevF) ==
  /\ status[j] \in ActiveStatuses
  /\ claimToken[j] # 0
  /\ workerToken[w][j] = claimToken[j]
  /\ nextRevF \in Families
  /\ nextRevF # implFam[j]
  /\ IF round[j] >= MaxRounds
     THEN /\ status' = [status EXCEPT ![j] = "blocked"]
          /\ round' = round
     ELSE IF attempts[j] >= MaxAttempts
          THEN /\ status' = [status EXCEPT ![j] = "failed"]
               /\ round' = round
          ELSE /\ status' = [status EXCEPT ![j] = "queued"]
               /\ round' = [round EXCEPT ![j] = round[j] + 1]
  /\ revFam' = [revFam EXCEPT ![j] = nextRevF]
  /\ holder' = [holder EXCEPT ![j] = Null]
  /\ claimToken' = [claimToken EXCEPT ![j] = 0]
  /\ staleReportAccepted' = (staleReportAccepted \/ (w # holder[j]))
  /\ UNCHANGED <<jobKind, ownerApproved, workerToken, attempts, implFam>>

\* reportJobOutcome(outcome="pr_opened" | "needs_review") (queue.ts) + validateReportTarget
ReportNeedsReview(j, w, nextRevF) ==
  /\ status[j] \in ActiveStatuses
  /\ claimToken[j] # 0
  /\ workerToken[w][j] = claimToken[j]
  /\ nextRevF \in Families
  /\ nextRevF # implFam[j]
  /\ status' = [status EXCEPT ![j] = "needs_review"]
  /\ revFam' = [revFam EXCEPT ![j] = nextRevF]
  /\ holder' = [holder EXCEPT ![j] = Null]
  /\ claimToken' = [claimToken EXCEPT ![j] = 0]
  /\ staleReportAccepted' = (staleReportAccepted \/ (w # holder[j]))
  /\ UNCHANGED <<jobKind, ownerApproved, workerToken, attempts, round, implFam>>

\* reportJobOutcome(outcome="done" | "approved" | "blocked" | "failed" | "automerged" | "released")
ReportTerminal(j, w, target, nextRevF) ==
  /\ status[j] \in ActiveStatuses
  /\ claimToken[j] # 0
  /\ workerToken[w][j] = claimToken[j]
  /\ target \in TerminalStatuses
  /\ nextRevF \in Families
  /\ nextRevF # implFam[j]
  /\ status' = [status EXCEPT ![j] = target]
  /\ revFam' = [revFam EXCEPT ![j] = nextRevF]
  /\ holder' = [holder EXCEPT ![j] = Null]
  /\ claimToken' = [claimToken EXCEPT ![j] = 0]
  /\ staleReportAccepted' = (staleReportAccepted \/ (w # holder[j]))
  /\ UNCHANGED <<jobKind, ownerApproved, workerToken, attempts, round, implFam>>

\* enqueueTemplateSyncJobs (sweep.ts) + canRetrySkillsJob (job-lease.machine.ts)
RetrySkills(j) ==
  /\ jobKind[j] = "skills"
  /\ status[j] = "failed"
  /\ attempts[j] < MaxAttempts
  /\ round[j] <= MaxRounds
  /\ status' = [status EXCEPT ![j] = "queued"]
  /\ UNCHANGED <<jobKind, ownerApproved, holder, claimToken, workerToken, staleReportAccepted, attempts, round, implFam, revFam>>

\* retireStaleQueuedRenovateBatchesSync (sweep.ts)
RetireQueuedRenovateBatch(j) ==
  /\ jobKind[j] = "renovate"
  /\ status[j] = "queued"
  /\ status' = [status EXCEPT ![j] = "done"]
  /\ UNCHANGED <<jobKind, ownerApproved, holder, claimToken, workerToken, staleReportAccepted, attempts, round, implFam, revFam>>

QuiescentStutter ==
  /\ \A j \in Jobs : status[j] \in (TerminalStatuses \cup {"needs_review"})
  /\ UNCHANGED vars

Next ==
  \/ \E j \in Jobs : ApproveExternalIssue(j)
  \/ \E j \in Jobs, w \in Workers, iF \in Families, rF \in Families : Claim(j, w, iF, rF)
  \/ \E j \in Jobs, w \in Workers, rF \in Families : ReportRunning(j, w, rF)
  \/ \E j \in Jobs : ExpireLease(j)
  \/ \E j \in Jobs, w \in Workers, rF \in Families : ReportQuotaLimit(j, w, rF)
  \/ \E j \in Jobs, w \in Workers, rF \in Families : ReportChangesRequested(j, w, rF)
  \/ \E j \in Jobs, w \in Workers, rF \in Families : ReportNeedsReview(j, w, rF)
  \/ \E j \in Jobs, w \in Workers, target \in TerminalStatuses, rF \in Families : ReportTerminal(j, w, target, rF)
  \/ \E j \in Jobs : RetrySkills(j)
  \/ \E j \in Jobs : RetireQueuedRenovateBatch(j)
  \/ QuiescentStutter

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ status \in [Jobs -> Statuses]
  /\ jobKind \in [Jobs -> JobKinds]
  /\ ownerApproved \in [Jobs -> BOOLEAN]
  /\ holder \in [Jobs -> Workers \cup {Null}]
  /\ \A j \in Jobs : claimToken[j] \in Nat
  /\ \A w \in Workers : \A j \in Jobs : workerToken[w][j] \in Nat
  /\ staleReportAccepted \in BOOLEAN
  /\ \A j \in Jobs : attempts[j] \in Nat
  /\ \A j \in Jobs : round[j] \in Nat /\ round[j] >= 1
  /\ implFam \in [Jobs -> Families \cup {Null}]
  /\ revFam \in [Jobs -> Families \cup {Null}]

ExclusiveClaim ==
  \A j \in Jobs :
    /\ (status[j] \in ActiveStatuses) <=> (holder[j] # Null)
    /\ (status[j] \in ActiveStatuses) <=> (claimToken[j] # 0)

HolderOwnsActiveToken ==
  \A j \in Jobs :
    (status[j] \in ActiveStatuses) =>
      /\ holder[j] \in Workers
      /\ claimToken[j] # 0
      /\ workerToken[holder[j]][j] = claimToken[j]
      /\ \A w \in Workers : w # holder[j] => workerToken[w][j] # claimToken[j]

NoStaleWorkerMutation ==
  ~staleReportAccepted

NoUnapprovedExternalClaim ==
  \A j \in Jobs :
    (jobKind[j] = "external_issue" /\ ~ownerApproved[j]) =>
      /\ status[j] = "needs_review"
      /\ attempts[j] = 0
      /\ holder[j] = Null
      /\ claimToken[j] = 0

QueuedJobClaimable ==
  \A j \in Jobs :
    status[j] = "queued" =>
      /\ attempts[j] < MaxAttempts
      /\ (jobKind[j] # "external_issue" \/ ownerApproved[j])

BoundedAttempts ==
  \A j \in Jobs : attempts[j] <= MaxAttempts

BoundedRound ==
  \A j \in Jobs : round[j] <= MaxRounds

CrossModelDistinct ==
  \A j \in Jobs :
    (implFam[j] # Null /\ revFam[j] # Null) => (implFam[j] # revFam[j])

=============================================================================
