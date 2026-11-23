# Workspace Agents

An optional caller-side skill and local helper for reusing a workspace agent's
registered conversation. It does not create a thread, run a model, read a
provider's credentials, or provide cross-workspace authorization.

## Install

For a local, unpublished build, install a local package tarball or copy the
module into a Dreamteamer workspace's `modules/` directory. When a package is
published by the operator, its install command is:

```sh
npm install @dreamteamer/workspace-agents
npx dreamteamer compile
```

The compile emits `/summon-workspace-agent`, the skill
`summoning-workspace-agents`, and its helper. Read the skill before routing.

## Register and route

An authorized operator verifies the named agent's existing Dot thread,
workspace binding, send capability, and ready reply, then registers it. No
registry is shipped with the package. On POSIX, initialize a fresh private
registry without replacing an existing one:

```sh
mkdir -p ~/.config/dreamteamer
(umask 077; set -C; printf '%s\n' '{"version":1,"routes":[]}' > ~/.config/dreamteamer/workspace-agent-routes.json)
```

The registry is local, owned by the operator, and mode 0600. Do not pass or
store this file in Git. `DREAMTEAMER_AGENT_REGISTRY` may select an alternate
private path, for example in an isolated test. Keep it outside repositories.

Invoke the local helper from the compiled workspace:

```sh
node .dreamteamer/skills/summoning-workspace-agents/bin/workspace-agent-route.cjs register 'Agent-Example' '<canonical-workspace-root>' '<verified-thread-uuid>'
node .dreamteamer/skills/summoning-workspace-agents/bin/workspace-agent-route.cjs begin 'Agent-Example'
```

`begin` creates a new request marker but does not send. It takes an optional
explicit canonical target path for authorized cross-workspace routing. The
caller uses an authorized platform tool to send and read the same thread. Pass
trusted tool results and the request to the local helper's `evidence` verb on
standard input; do not save raw evidence or provider history in the workspace.

The helper distinguishes not admitted, admitted and reply observed, and
verifies terminal state separately when the provider has recorded it. An
observed reply still needs content and scope checks before relaying it. Working
directory selection and registry entries are not security isolation. Neither an
admitted turn nor a route demonstrates a real response or file change.
