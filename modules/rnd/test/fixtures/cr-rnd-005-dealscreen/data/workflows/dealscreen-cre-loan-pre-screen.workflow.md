---
name: DealScreen CRE loan pre-screen
description: The DealScreen example's run order, the workflow its journey names. Nothing runs it.
status: draft
steps:
  - name: intake
    command: commands/dealscreen/intake
    collection: collections/dealscreen-loan-submissions
  - name: confirm intake
    collection: collections/dealscreen-loan-submissions
    stop: The broker confirms the pre-filled intake
  - name: knockout rules
    command: commands/dealscreen/knockout-rules
    collection: collections/dealscreen-loan-submissions
  - name: approve the drafted decline
    collection: collections/dealscreen-loan-submissions
    stop: The credit team approves a drafted decline before it is sent
  - name: document checks
    command: commands/dealscreen/document-checks
    collection: collections/dealscreen-loan-submissions
  - name: memo
    command: commands/dealscreen/memo
    collection: collections/dealscreen-loan-submissions
  - name: missing-items request
    command: commands/dealscreen/missing-items-request
    collection: collections/dealscreen-loan-submissions
  - name: pursue or decline
    collection: collections/dealscreen-loan-submissions
    stop: The credit team records pursue or decline
---
