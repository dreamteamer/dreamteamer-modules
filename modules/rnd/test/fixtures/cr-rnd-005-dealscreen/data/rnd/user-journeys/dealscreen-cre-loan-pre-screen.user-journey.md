---
key: dealscreen-cre-loan-pre-screen
name: Pre-screen a CRE loan submission against the credit policy (DealScreen example)
products:
  - rnd/products/dealscreen-example
workflow: workflows/dealscreen-cre-loan-pre-screen
steps:
  - system: true
    command: commands/dealscreen/intake
    caption: Splits, classifies and extracts the packet and pre-fills intake
  - screen: rnd/screens/dealscreen-intake-review
    story: rnd/user-stories/2026-12-05--confirm-prefilled-intake
    persona: rnd/personas/broker
  - system: true
    command: commands/dealscreen/knockout-rules
    caption: Tests asset type, loan type, size and geography
  - screen: rnd/screens/dealscreen-decline-approval
    story: rnd/user-stories/2026-12-05--approve-drafted-knockout-decline
    persona: rnd/personas/credit-team
    caption: Held only when step 3 drafted a decline
  - system: true
    command: commands/dealscreen/document-checks
    story: rnd/user-stories/2026-12-05--see-document-cross-checks
    persona: rnd/personas/underwriter
    caption: Checks each file and cross-checks the figures
  - system: true
    command: commands/dealscreen/memo
    story: rnd/user-stories/2026-12-05--read-the-screening-memo
    persona: rnd/personas/underwriter
    caption: Drafts the memo, hard stops first, each result cited
  - system: true
    command: commands/dealscreen/missing-items-request
    story: rnd/user-stories/2026-12-05--get-one-missing-items-request
    caption: Sends the broker one request listing every missing item
  - screen: rnd/screens/dealscreen-screening-memo
    story: rnd/user-stories/2026-12-05--record-pursue-or-decline
    persona: rnd/personas/credit-team
    caption: Held only when the memo has a flag or a hard stop
---
The DealScreen worked example (cr-rnd-005 fixture).
