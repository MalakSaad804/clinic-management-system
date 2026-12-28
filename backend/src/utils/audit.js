
const context = require('./context');

async function recordAudit({
  action,
  entity,
  entityId,
  changedFields = [],
  user,
  userRole,
  session,
}) {
  try {
    const Audit = require('../models/Audit');
    const ctx = context.get();

    const entry = {
      action,
      entity,
      entityId,
      changedFields,
      user: user || ctx.user?._id,
      userRole: userRole || ctx.user?.role,
      ip: ctx.ip,
      method: ctx.method,
      path: ctx.path,
    };

    if (session?.inTransaction()) {
      await Audit.create([entry], { session });
    } else {
      await Audit.create(entry);
    }
  } catch (err) {
    console.error(
      '[audit] failed to write audit entry:',
      err.message
    );

    if (session?.inTransaction()) {
      throw err;
    }
  }
}

module.exports = { recordAudit };
