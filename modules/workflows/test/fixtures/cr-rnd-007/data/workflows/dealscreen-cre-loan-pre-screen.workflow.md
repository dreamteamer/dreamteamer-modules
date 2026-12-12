---
name: DealScreen CRE loan pre-screen
description: Screen a CRE loan submission against the credit policy, stopping where the broker or the credit team decides.
status: draft
mode: gated
steps:
  - name: intake
    command: commands/dealscreen/intake
    collection: collections/dealscreen-loan-submissions
    where: '{"intake":{"_null":true}}'
  - name: intake review
    collection: collections/dealscreen-loan-submissions
    where: '{"intake":"drafted"}'
    stop: The broker confirms the pre-filled intake
    decides: intake_review
    approver: roles/broker
  - name: knockout rules
    command: commands/dealscreen/knockout-rules
    collection: collections/dealscreen-loan-submissions
    where: '{"intake_review":"confirmed","knockout":{"_null":true}}'
  - name: decline approval
    collection: collections/dealscreen-loan-submissions
    where: '{"knockout":"decline-drafted"}'
    stop: Approve the drafted decline, or override it with a reason
    decides: decline
    approver: roles/credit-team
  - name: document checks
    command: commands/dealscreen/document-checks
    collection: collections/dealscreen-loan-submissions
    where: '{"_or":[{"knockout":"pass"},{"decline":"overridden"}],"checks":{"_null":true}}'
  - name: memo
    command: commands/dealscreen/memo
    collection: collections/dealscreen-loan-submissions
    where: '{"checks":"done","result":{"_null":true}}'
  - name: missing items request
    command: commands/dealscreen/missing-items-request
    collection: collections/dealscreen-loan-submissions
    where: '{"result":{"_nnull":true},"missing_requested":{"_null":true}}'
    stop: The request goes to the broker; confirm it first when the memo already has a hard stop
    stop_where: '{"result":"hard-stop"}'
    approver: roles/credit-team
  - name: screening memo
    collection: collections/dealscreen-loan-submissions
    where: '{"result":{"_nnull":true},"decision":{"_null":true}}'
    stop: The credit team records pursue or decline
    decides: decision
    approver: roles/credit-team
---
## 1. intake

Splits, classifies and extracts the packet and pre-fills the intake for every submission not yet taken in.

## 2. intake review

The broker confirms the pre-filled intake; the answer is `intake_review`.

## 3. knockout rules

Tests asset type, loan type, size and geography on every confirmed intake.

## 4. decline approval

Only drafted declines reach this step. The credit team approves the decline, or overrides it with a reason.

## 5. document checks

Checks each file and cross-checks the figures, for a pass or an overridden decline.

## 6. memo

Drafts the memo, hard stops first, each result cited.

## 7. missing items request

The request goes to the broker without asking, except on a deal whose memo already has a hard stop.

## 8. screening memo

The credit team records pursue or decline. Every memo waits here.
