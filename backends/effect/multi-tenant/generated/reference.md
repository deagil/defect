# API reference

Generated from `actions/`. Do not edit by hand.

## errors.list

Unexpected errors, one group per fingerprint (error type and where it was thrown), most recent first. Pass a fingerprint to get that group and its occurrences with stack and context, newest first. Each occurrence's requestId matches defect.action_log.request_id, and traceId the trace. A group whose error happens again moves to the first page.

- route: GET /api/v1/errors
- kind: read
- access: the errors.read permission
- mcp: a tool that only reads
- errors: none of its own
- events: none

## health.get

Return API health.

- route: GET /api/v1/health
- kind: read
- access: public
- mcp: a tool that only reads
- errors: none of its own
- events: none

## org.invite

Invite someone to the organisation by email, with the role they will hold. You can only give a role whose permissions you all hold. An app that sends email sends them a link. Otherwise, give them the invitation id: signed in with that address, they accept it with POST /api/auth/organization/accept-invitation. It lasts seven days, and replaces any earlier one.

- route: POST /api/v1/org/invitations
- kind: write
- access: the org.invite permission
- mcp: not a tool
- errors: none of its own
- events: none

## org.removeMember

Take someone out of the organisation, with their roles and direct grants. You can only remove a person whose permissions you all hold, and not the last admin. Remove yourself to leave.

- route: DELETE /api/v1/org/members/:userId
- kind: write
- access: the org.remove-member permission
- mcp: not a tool
- errors: none of its own
- events: none

## org.setRole

Give a member exactly one role, in place of any they hold. To add or take away single roles, use roles.assign and roles.unassign. You must hold every permission of the new role and of those they lose.

- route: PUT /api/v1/org/members/:userId/role
- kind: write
- access: the org.set-role permission
- mcp: not a tool
- errors: none of its own
- events: none

## roles.assign

Give a person a role. You can only give a role whose permissions you all hold.

- route: POST /api/v1/users/:userId/roles
- kind: write
- access: the roles.assign permission
- mcp: not a tool
- errors: none of its own
- events: none

## roles.list

Every role with its permissions and the ids of the people who hold it, and every permission the actions declare. A managed role follows the code and holds every permission.

- route: GET /api/v1/roles
- kind: read
- access: the roles.read permission
- mcp: a tool that only reads
- errors: none of its own
- events: none

## roles.save

Create a role, or replace an existing role's permissions. You can only include permissions you hold. Managed roles follow the code and cannot be changed here.

- route: PUT /api/v1/roles/:name
- kind: write
- access: the roles.write permission
- mcp: not a tool
- errors: none of its own
- events: none

## roles.unassign

Take a role from a person. You can only take a role whose permissions you all hold, and not the managed admin role from its last holder.

- route: DELETE /api/v1/users/:userId/roles/:role
- kind: write
- access: the roles.unassign permission
- mcp: not a tool
- errors: none of its own
- events: none
