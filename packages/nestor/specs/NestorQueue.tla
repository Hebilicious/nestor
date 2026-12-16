------------------------------ MODULE NestorQueue ------------------------------
\* Models atomic claim/expire/review/round lease invariants (Claim, StartRunning,
\* ExpireLease, ReportNeedsReview, ReportChangesRequested, ReportDone, ExhaustAttempts).
\* Alarm scheduling and follow-up review queueing are verified separately in TS tests.
EXTENDS Integers, FiniteSets

CONSTANTS Jobs, Workers, MaxAttempts, MaxRounds

Null == "none"
Families == {"anthropic", "openai", "google"}
Statuses == {"queued", "claimed", "running", "needs_review", "done", "blocked", "failed"}

VARIABLES status, holder, attempts, round, implFam, revFam

vars == <<status, holder, attempts, round, implFam, revFam>>

Init ==
  /\ status = [j \in Jobs |-> "queued"]
  /\ holder = [j \in Jobs |-> Null]
  /\ attempts = [j \in Jobs |-> 0]
  /\ round = [j \in Jobs |-> 1]
  /\ implFam = [j \in Jobs |-> Null]
  /\ revFam = [j \in Jobs |-> Null]

Claim(j, w, implF, revF) ==
  /\ status[j] = "queued"
  /\ holder[j] = Null
  /\ attempts[j] < MaxAttempts
  /\ implF \in Families
  /\ revF \in Families
  /\ implF # revF
  /\ status' = [status EXCEPT ![j] = "claimed"]
  /\ holder' = [holder EXCEPT ![j] = w]
  /\ attempts' = [attempts EXCEPT ![j] = attempts[j] + 1]
  /\ implFam' = [implFam EXCEPT ![j] = implF]
  /\ revFam' = [revFam EXCEPT ![j] = revF]
  /\ UNCHANGED <<round>>

StartRunning(j) ==
  /\ status[j] = "claimed"
  /\ holder[j] # Null
  /\ status' = [status EXCEPT ![j] = "running"]
  /\ UNCHANGED <<holder, attempts, round, implFam, revFam>>

ExpireLease(j) ==
  /\ status[j] \in {"claimed", "running"}
  /\ holder[j] # Null
  /\ IF attempts[j] < MaxAttempts
     THEN status' = [status EXCEPT ![j] = "queued"]
     ELSE status' = [status EXCEPT ![j] = "failed"]
  /\ holder' = [holder EXCEPT ![j] = Null]
  /\ UNCHANGED <<attempts, round, implFam, revFam>>

ReportNeedsReview(j) ==
  /\ status[j] \in {"claimed", "running"}
  /\ holder[j] # Null
  /\ implFam[j] # revFam[j]
  /\ status' = [status EXCEPT ![j] = "needs_review"]
  /\ holder' = [holder EXCEPT ![j] = Null]
  /\ UNCHANGED <<attempts, round, implFam, revFam>>

ReportChangesRequested(j) ==
  /\ status[j] \in {"claimed", "running"}
  /\ holder[j] # Null
  /\ IF round[j] >= MaxRounds
     THEN /\ status' = [status EXCEPT ![j] = "blocked"]
          /\ round' = round
     ELSE /\ status' = [status EXCEPT ![j] = "queued"]
          /\ round' = [round EXCEPT ![j] = round[j] + 1]
  /\ holder' = [holder EXCEPT ![j] = Null]
  /\ UNCHANGED <<attempts, implFam, revFam>>

ReportDone(j) ==
  /\ status[j] \in {"claimed", "running"}
  /\ holder[j] # Null
  /\ status' = [status EXCEPT ![j] = "done"]
  /\ holder' = [holder EXCEPT ![j] = Null]
  /\ UNCHANGED <<attempts, round, implFam, revFam>>

ExhaustAttempts(j) ==
  /\ status[j] = "queued"
  /\ attempts[j] >= MaxAttempts
  /\ status' = [status EXCEPT ![j] = "failed"]
  /\ UNCHANGED <<holder, attempts, round, implFam, revFam>>

ReportFailure(j) ==
  /\ status[j] \in {"claimed", "running"}
  /\ status' = [status EXCEPT ![j] = "failed"]
  /\ holder' = [holder EXCEPT ![j] = Null]
  /\ UNCHANGED <<attempts, round, implFam, revFam>>

RetrySkills(j) ==
  /\ status[j] = "failed"
  /\ attempts[j] < MaxAttempts
  /\ status' = [status EXCEPT ![j] = "queued"]
  /\ UNCHANGED <<holder, attempts, round, implFam, revFam>>

TerminalStutter ==
  /\ \A j \in Jobs : status[j] \in {"needs_review", "done", "blocked", "failed"}
  /\ UNCHANGED vars

Next ==
  \/ \E j \in Jobs, w \in Workers, iF \in Families, rF \in Families : Claim(j, w, iF, rF)
  \/ \E j \in Jobs : StartRunning(j)
  \/ \E j \in Jobs : ExpireLease(j)
  \/ \E j \in Jobs : ReportNeedsReview(j)
  \/ \E j \in Jobs : ReportChangesRequested(j)
  \/ \E j \in Jobs : ReportDone(j)
  \/ \E j \in Jobs : ExhaustAttempts(j)
  \/ \E j \in Jobs : ReportFailure(j)
  \/ \E j \in Jobs : RetrySkills(j)
  \/ TerminalStutter

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ status \in [Jobs -> Statuses]
  /\ holder \in [Jobs -> Workers \cup {Null}]
  /\ attempts \in [Jobs -> 0..MaxAttempts]
  /\ round \in [Jobs -> 1..MaxRounds]
  /\ implFam \in [Jobs -> Families \cup {Null}]
  /\ revFam \in [Jobs -> Families \cup {Null}]

ExclusiveClaim ==
  \A j \in Jobs :
    (status[j] \in {"claimed", "running"}) <=> (holder[j] # Null)

BoundedAttempts ==
  \A j \in Jobs : attempts[j] <= MaxAttempts

BoundedRound ==
  \A j \in Jobs : round[j] <= MaxRounds

CrossModelDistinct ==
  \A j \in Jobs :
    (implFam[j] # Null /\ revFam[j] # Null) => (implFam[j] # revFam[j])

=============================================================================
