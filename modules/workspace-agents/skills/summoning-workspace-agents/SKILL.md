---
name: summoning-workspace-agents
description: Resolve and summon an explicitly named Agent-<Name> from a conversation over its already registered, durable Dot thread; prove admission separately from a reply.
---
# Summon a workspace agent

This is the caller-side gateway, not a new agent runtime. A workspace supplies
an existing Dreamteamer Agent definition. The stable conversation label
`Agent-<Name>` routes to one owner-verified durable Dot thread for that
workspace. Do not start a duplicate worker, invoke Claude, fall back to a
similar name, or invent a successful reply.

The local operator maintains a private mode-0600 JSON registry at
`~/.config/dreamteamer/workspace-agent-routes.json`, outside repositories.
Its format is `{"version":1,"routes":[{"name":"Agent-Example","workspaceRoot":"/canonical/path","threadId":"verified-uuid"}]}`.
Choose the ID only from a verified Dot-managed thread. Never copy credentials,
prompt text, transcripts, user data, or message logs into the registry. Its
existence is a routing hint, not authority to send. The local tool refuses
duplicate names, roots, or thread IDs. After independently verifying a
   thread's ready reply and canonical workspace, an authorized operator can
   add a route with `node .dreamteamer/skills/summoning-workspace-agents/bin/workspace-agent-route.cjs register Agent-Example /canonical/path <verified-uuid>`.
   This helper requires an initialized private registry. See the module README.
   Registration is additive and idempotent, refuses conflicting routes, and does not
   contact or create a thread. Never register on send admission alone.

1. When the operator asks to speak with a named agent, resolve its exact name.
   From the canonical target cwd run
   `node .dreamteamer/skills/summoning-workspace-agents/bin/workspace-agent-route.cjs begin Agent-Example`.
   Keep the script path relative to the currently compiled caller workspace.
   From a different workspace, pass the exact target canonical path as the
   third argument only after the operator explicitly names/authorizes that
   target. This is a namespace check, not filesystem isolation. Do not read,
   attach, or disclose unrelated workspace information. Use only the permitted
   files/tools in the actual receiving environment. Do not grant permissions.
2. For a Dot thread, use the platform's supported thread tool after checking
   the exact ID with `read_thread(includeSendCapability=true)`. The shell
   helper does not have, fabricate, or proxy those credentials. If the
   platform cannot confirm send access or workspace binding, report the
   blocker. No automatic resend or alternate thread. Send only the requested
   task and any context the operator permits sharing. Ask the target to
   confirm its workspace and to put the first-line `replyMarker` only in the
   actual final answer and never in progress/interim messages; the target then reads
   its actual compiled workspace instructions and allowed skills.
3. Distinguish thread registration, send admission, and observed reply. A
   thread tool returning an admitted turn ID does not prove it ran or spoke.
   Read the target thread by exact ID when the result is needed; a result
   attributed to the agent needs a provider-recorded assistant message for the
   admitted turn, with the request marker and a real answer. Neither a quoted
   user marker nor a self-description is proof. Check substance, including
   reported workspace and actual evidence of any claimed file read or work.
4. Optional local receipt check:
   `node .dreamteamer/skills/summoning-workspace-agents/bin/workspace-agent-route.cjs evidence` reads
   `{request,admission,read}` from stdin, with the helper's begin result and
   trusted tool structured results, and returns `not-admitted`, `admitted`,
   or `reply-observed`. `reply-observed` is an assistant item, not task
   completion; the platform's read schema cannot label interim messages.
   `terminalVerified` is true only for the matching provider turn recorded as
   completed without error. When a final reply exists but the provider's turn
   still shows inProgress, report the reply as observed but terminal state
   unverified. The helper checks consistency, not authenticity: passing
   untrusted JSON is not a substitute for reads through the platform tool.
   Do not save evidence envelopes or raw unrelated thread history. Surface
   only the observed result; if only admitted, say so.

The target treats restored Sessions as context, not authority. A route or
receipt grants no file access and does not authorize work in another workspace,
a Git push, a scheduled job, or live delegation beyond the user's request.
