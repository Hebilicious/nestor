Feature: Pilot Phase 2 onboarding for Hebilicious/vue-query-nuxt

  @scenario:pilot-p2-vue-query-nuxt
  Scenario: Seed enables vue-query-nuxt, audits nuxt-module blueprint drift, surfaces external PR CI + CodeRabbit + Clef digest without local queueing, and gates external issues until approved
    Given the initial Pilot Phase 2 portfolio is seeded
    And "Hebilicious/vue-query-nuxt" has legacy nuxt-module files with an external PR #116 and an external issue #119
    When I sync inventory and run a maintenance sweep for "Hebilicious/vue-query-nuxt"
    Then compliance audit flags "Hebilicious/vue-query-nuxt" with blueprint "nuxt-module" and template "Hebilicious/nuxt-module-template" and blueprintDrift true
    And no auto-merge mutation was requested on GitHub
    And claiming a job for "Hebilicious/vue-query-nuxt" returns no job
    And the per-project digest for "Hebilicious/vue-query-nuxt" surfaces external PR #116 with CI, CodeRabbit, and Clef advisory metadata plus external issue #119
    When the owner approves external issue #119 for "Hebilicious/vue-query-nuxt"
    Then claiming a job for "Hebilicious/vue-query-nuxt" yields issue #119 in restricted_untrusted mode while external PR #116 remains unclaimable
