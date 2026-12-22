import { actionRegistry } from "../core/action.js";
import { errorsList } from "./errors.list.js";
// dstack:feature storage
import { filesCreate } from "./files.create.js";
import { filesDelete } from "./files.delete.js";
import { filesDownloadLink } from "./files.download-link.js";
import { filesFinish } from "./files.finish.js";
import { filesForget } from "./files.forget.js";
import { filesLeftovers } from "./files.leftovers.js";
import { filesList } from "./files.list.js";
import { filesUploadLink } from "./files.upload-link.js";
// dstack:end storage
import { healthGet } from "./health.get.js";
// dstack:multi-tenant
import { orgInvite } from "./org.invite.js";
import { orgRemoveMember } from "./org.remove-member.js";
import { orgSetRole } from "./org.set-role.js";
// dstack:end multi-tenant
import { rolesAssign } from "./roles.assign.js";
import { rolesList } from "./roles.list.js";
import { rolesSave } from "./roles.save.js";
import { rolesUnassign } from "./roles.unassign.js";

export const actions = actionRegistry([
  errorsList,
  // dstack:feature storage
  filesCreate,
  filesDelete,
  filesDownloadLink,
  filesFinish,
  filesForget,
  filesLeftovers,
  filesList,
  filesUploadLink,
  // dstack:end storage
  healthGet,
  // dstack:multi-tenant
  orgInvite,
  orgRemoveMember,
  orgSetRole,
  // dstack:end multi-tenant
  rolesAssign,
  rolesList,
  rolesSave,
  rolesUnassign,
]);
