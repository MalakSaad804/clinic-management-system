const router = require('express').Router();
const ctrl = require('../controllers/visit.controller');
const validate = require('../middleware/validate');
const { authorize } = require('../middleware/auth');
const { upload } = require('../middleware/upload');
const { z, objectId, idParams } = require('../validators/common');
const v = require('../validators/visit');

// ==========================================
// ROLE PERMISSIONS
// ==========================================

const staff = authorize('admin', 'doctor');

const allRoles = authorize(
  'admin',
  'doctor',
  'patient'
);

const patientOnly = authorize('patient');

// ==========================================
// FILE VALIDATION
// ==========================================

const fileParams = z.object({
  id: objectId,
  filename: z.string().regex(/^[\w-]+\.(jpg|png|webp)$/),
});

// ==========================================
// GET APPOINTMENTS
// ==========================================

router.get(
  '/',
  allRoles,
  validate({ query: v.list }),
  ctrl.list
);

// ==========================================
// GET DOCTOR AVAILABLE SLOTS
// ==========================================

router.get(
  '/slots',
  allRoles,
  validate({ query: v.slots }),
  ctrl.slots
);

// ==========================================
// PATIENT SELF-APPOINTMENT BOOKING
// ==========================================

router.post(
  '/self-book',
  patientOnly,
  validate({ body: v.selfBook }),
  ctrl.selfBook
);

// ==========================================
// ADMIN / DOCTOR CREATE APPOINTMENT
// ==========================================

router.post(
  '/',
  staff,
  validate({ body: v.create }),
  ctrl.create
);

// ==========================================
// GET SINGLE APPOINTMENT
// ==========================================

router.get(
  '/:id',
  allRoles,
  validate({ params: idParams }),
  ctrl.getOne
);

// ==========================================
// UPDATE APPOINTMENT
// ==========================================

router.patch(
  '/:id',
  staff,
  validate({
    params: idParams,
    body: v.update,
  }),
  ctrl.update
);

// ==========================================
// DELETE APPOINTMENT
// ==========================================

router.delete(
  '/:id',
  authorize('admin'),
  validate({ params: idParams }),
  ctrl.remove
);

// ==========================================
// UPLOAD PRESCRIPTION
// ==========================================

router.post(
  '/:id/prescriptions',
  staff,
  validate({ params: idParams }),
  upload.single('prescription'),
  ctrl.uploadPrescription
);

// ==========================================
// GET PRESCRIPTION
// ==========================================

router.get(
  '/:id/prescriptions/:filename',
  allRoles,
  validate({ params: fileParams }),
  ctrl.getPrescription
);

// ==========================================
// DELETE PRESCRIPTION
// ==========================================

router.delete(
  '/:id/prescriptions/:filename',
  staff,
  validate({ params: fileParams }),
  ctrl.deletePrescription
);

module.exports = router;