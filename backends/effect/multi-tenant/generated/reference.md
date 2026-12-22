# API reference

Generated from `actions/`. Do not edit by hand.

## errors.list

Unexpected errors, one group per fingerprint (error type and where it was thrown), most recent first. Pass a fingerprint to get its latest occurrences with stack and context. Each occurrence's requestId matches dstack.action_log.request_id, and traceId the trace.

- kind: read
- auth: session
- permission: errors.read
- errors: none of its own
- events: none

## health.get

Return API health.

- kind: read
- auth: public
- permission: none
- errors: none of its own
- events: none

## org.invite

Invite someone to the organisation by email, with the role they will hold. You can only give a role whose permissions you all hold. Send them the invitation id: signed in with that address, they accept it with POST /api/auth/organization/accept-invitation. It lasts seven days, and replaces any earlier one.

- kind: write
- auth: session
- permission: org.invite
- errors: none of its own
- events: none

## org.removeMember

Take someone out of the organisation, with their roles and direct grants. You can only remove a person whose permissions you all hold, and not the last admin. Remove yourself to leave.

- kind: write
- auth: session
- permission: org.remove-member
- errors: none of its own
- events: none

## org.setRole

Give a member exactly one role, in place of any they hold. To add or take away single roles, use roles.assign and roles.unassign. You must hold every permission of the new role and of those they lose.

- kind: write
- auth: session
- permission: org.set-role
- errors: none of its own
- events: none

## roles.assign

Give a person a role. You can only give a role whose permissions you all hold.

- kind: write
- auth: session
- permission: roles.assign
- errors: none of its own
- events: none

## roles.list

Every role with its permissions and the ids of the people who hold it, and every permission the actions declare. A managed role follows the code and holds every permission.

- kind: read
- auth: session
- permission: roles.read
- errors: none of its own
- events: none

## roles.save

Create a role, or replace an existing role's permissions. You can only include permissions you hold. Managed roles follow the code and cannot be changed here.

- kind: write
- auth: session
- permission: roles.write
- errors: none of its own
- events: none

## roles.unassign

Take a role from a person. You can only take a role whose permissions you all hold, and not the managed admin role from its last holder.

- kind: write
- auth: session
- permission: roles.unassign
- errors: none of its own
- events: none
