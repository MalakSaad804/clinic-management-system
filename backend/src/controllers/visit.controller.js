
const mongoose = require('mongoose');
const { Visit, Doctor, Patient } = require('../models');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const { getPagination, pageMeta } = require('../utils/pagination');
const { recordAudit } = require('../utils/audit');

const {
  isWithinWorkingHours,
  clinicTimeToDate,
  clinicParts,
  toMinutes,
  MIN,
} = require('../utils/time');

const {
  hasImageSignature,
  removeFile,
  uploadRoot,
} = require('../middleware/upload');

// ==========================================
// POPULATE CONFIGURATION
// ==========================================

const POPULATE = [
  ['patient', 'firstName lastName email phone'],
  ['doctor', 'firstName lastName specialization'],
];

const withPopulate = (q) =>
  POPULATE.reduce(
    (query, [p, s]) => query.populate(p, s),
    q
  );

// ==========================================
// PATIENT PRIVACY
// ==========================================

function present(user, visit) {
  const obj = visit.toJSON();

  if (user.role === 'patient') {
    delete obj.internalNotes;
  }

  return obj;
}

// ==========================================
// VIEW PERMISSION
// ==========================================

function assertCanView(user, visit) {
  if (
    user.role === 'patient' &&
    String(visit.patient?._id || visit.patient) !==
      String(user.patient)
  ) {
    throw new AppError(
      'You can only view your own visits',
      403
    );
  }
}

// ==========================================
// MODIFY PERMISSION
// ==========================================

function assertCanModify(user, visit) {
  if (
    user.role === 'doctor' &&
    String(visit.doctor?._id || visit.doctor) !==
      String(user.doctor)
  ) {
    throw new AppError(
      'You can only modify your own visits',
      403
    );
  }
}

// ==========================================
// FIND VISIT
// ==========================================

async function findVisitOrFail(id, session = null) {
  const visit = await Visit.findById(id).session(session);

  if (!visit) {
    throw new AppError('Visit not found', 404);
  }

  return visit;
}

// ==========================================
// DOCTOR BOOKING LOCK
// ==========================================

async function lockDoctor(doctorId, session) {
  const result = await Doctor.updateOne(
    { _id: doctorId },
    { $inc: { bookingVersion: 1 } },
    {
      session,
      timestamps: false,
    }
  );

  if (result.matchedCount !== 1) {
    throw new AppError('Doctor not found', 404);
  }

  return Doctor.findById(doctorId).session(session);
}

// ==========================================
// VALIDATE APPOINTMENT SLOT
// ==========================================

async function assertSlotBookable(
  doctor,
  start,
  durationMinutes,
  ignoreVisitId = null,
  session = null,
  validateSchedule = true
) {
  if (validateSchedule) {
    if (start <= new Date()) {
      throw new AppError(
        'Visit time must be in the future',
        400
      );
    }

    if (!isWithinWorkingHours(
      doctor,
      start,
      durationMinutes
    )) {
      throw new AppError(
        "This time is outside the doctor's working days/hours",
        400
      );
    }
  }

  const end = new Date(
    start.getTime() + durationMinutes * MIN
  );

  const filter = {
    doctor: doctor._id,
    status: { $ne: 'cancelled' },
    scheduledAt: { $lt: end },
    endsAt: { $gt: start },
  };

  if (ignoreVisitId) {
    filter._id = { $ne: ignoreVisitId };
  }

  const existing = await Visit.exists(filter)
    .session(session);

  if (existing) {
    throw new AppError(
      'This time slot is already booked',
      409
    );
  }
}

// ==========================================
// VALIDATE PATIENT SLOT ALIGNMENT
// ==========================================

function assertPatientSlotAlignment(doctor, start) {
  const parts = clinicParts(start);

  const startMinutes =
    parts.hour * 60 + parts.minute;

  const workingStart = toMinutes(
    doctor.workingHours.start
  );

  const difference = startMinutes - workingStart;

  if (
    !Number.isInteger(doctor.slotMinutes) ||
    doctor.slotMinutes <= 0 ||
    difference < 0 ||
    difference % doctor.slotMinutes !== 0 ||
    start.getUTCSeconds() !== 0 ||
    start.getUTCMilliseconds() !== 0
  ) {
    throw new AppError(
      'Please select a valid available appointment slot',
      400
    );
  }
}

// ==========================================
// ADMIN / DOCTOR CREATE APPOINTMENT
// ==========================================

exports.create = asyncHandler(async (req, res) => {
  const { user } = req;

  const doctorId =
    req.body.doctor ||
    (user.role === 'doctor'
      ? String(user.doctor)
      : undefined);

  if (!doctorId) {
    throw new AppError('doctor is required', 400);
  }

  if (
    user.role === 'doctor' &&
    String(doctorId) !== String(user.doctor)
  ) {
    throw new AppError(
      'Doctors can only schedule their own visits',
      403
    );
  }

  let visitId;

  await mongoose.connection.transaction(
    async (session) => {
      const doctor = await lockDoctor(
        doctorId,
        session
      );

      if (!doctor || !doctor.isActive) {
        throw new AppError(
          'Doctor not found or inactive',
          404
        );
      }

      const patient = await Patient.findById(
        req.body.patient
      ).session(session);

      if (!patient) {
        throw new AppError('Patient not found', 404);
      }

      const duration =
        req.body.durationMinutes ||
        doctor.slotMinutes;

      await assertSlotBookable(
        doctor,
        req.body.scheduledAt,
        duration,
        null,
        session
      );

      const visit = new Visit({
        ...req.body,
        doctor: doctor._id,
        durationMinutes: duration,
      });

      await visit.save({ session });

      visitId = visit._id;
    }
  );

  const populated = await withPopulate(
    Visit.findById(visitId)
  );

  res.status(201).json({
    success: true,
    data: present(user, populated),
  });
});

// ==========================================
// PATIENT SELF-APPOINTMENT BOOKING
// ==========================================

exports.selfBook = asyncHandler(async (req, res) => {
  const { user } = req;

  const {
    doctor: doctorId,
    scheduledAt,
    reason,
  } = req.body;

  if (user.role !== 'patient') {
    throw new AppError(
      'Only patients can book their own appointments',
      403
    );
  }

  if (!user.patient) {
    throw new AppError(
      'Patient profile not found',
      404
    );
  }

  let visitId;

  await mongoose.connection.transaction(
    async (session) => {
      const doctor = await lockDoctor(
        doctorId,
        session
      );

      if (!doctor || !doctor.isActive) {
        throw new AppError(
          'Doctor not found or inactive',
          404
        );
      }

      const patient = await Patient.findById(
        user.patient
      ).session(session);

      if (!patient) {
        throw new AppError(
          'Patient profile not found',
          404
        );
      }

      const duration = doctor.slotMinutes;

      assertPatientSlotAlignment(
        doctor,
        scheduledAt
      );

      await assertSlotBookable(
        doctor,
        scheduledAt,
        duration,
        null,
        session
      );

      const visit = new Visit({
        patient: patient._id,
        doctor: doctor._id,
        scheduledAt,
        durationMinutes: duration,
        reason,
        status: 'scheduled',
      });

      await visit.save({ session });

      visitId = visit._id;
    }
  );

  const populated = await withPopulate(
    Visit.findById(visitId)
  );

  res.status(201).json({
    success: true,
    message: 'Appointment booked successfully',
    data: present(user, populated),
  });
});

// ==========================================
// GET ALL APPOINTMENTS
// ==========================================

exports.list = asyncHandler(async (req, res) => {
  const { user } = req;

  const { page, limit, skip } = getPagination(
    req.query,
    500
  );

  const filter = {};

  if (req.query.doctor) {
    filter.doctor = req.query.doctor;
  }

  if (req.query.status) {
    filter.status = req.query.status;
  }

  if (user.role === 'patient') {
    if (!user.patient) {
      throw new AppError(
        'Patient profile not found',
        404
      );
    }

    filter.patient = user.patient;
  } else if (req.query.patient) {
    filter.patient = req.query.patient;
  }

  if (req.query.from || req.query.to) {
    filter.scheduledAt = {};

    if (req.query.from) {
      filter.scheduledAt.$gte = req.query.from;
    }

    if (req.query.to) {
      filter.scheduledAt.$lt = req.query.to;
    }
  }

  let query = withPopulate(
    Visit.find(filter)
      .sort({ scheduledAt: 1 })
      .skip(skip)
      .limit(limit)
  );

  if (user.role === 'patient') {
    query = query.select('-internalNotes');
  }

  const [items, total] = await Promise.all([
    query,
    Visit.countDocuments(filter),
  ]);

  res.json({
    success: true,
    data: items,
    meta: pageMeta(total, page, limit),
  });
});

// ==========================================
// GET SINGLE APPOINTMENT
// ==========================================

exports.getOne = asyncHandler(async (req, res) => {
  const visit = await withPopulate(
    Visit.findById(req.params.id)
  );

  if (!visit) {
    throw new AppError('Visit not found', 404);
  }

  assertCanView(req.user, visit);

  res.json({
    success: true,
    data: present(req.user, visit),
  });
});

// ==========================================
// UPDATE APPOINTMENT
// ==========================================

exports.update = asyncHandler(async (req, res) => {
  let visitId;

  await mongoose.connection.transaction(
    async (session) => {
      const visit = await findVisitOrFail(
        req.params.id,
        session
      );

      assertCanModify(req.user, visit);

      const before = {
        at: visit.scheduledAt.getTime(),
        dur: visit.durationMinutes,
        status: visit.status,
      };

      Object.assign(visit, req.body);

      const timeChanged =
        visit.scheduledAt.getTime() !== before.at ||
        visit.durationMinutes !== before.dur;

      const reopened =
        before.status === 'cancelled' &&
        visit.status !== 'cancelled';

      const requiresCheck =
        visit.status !== 'cancelled' &&
        (timeChanged || reopened);

      if (requiresCheck) {
        const doctor = await lockDoctor(
          visit.doctor,
          session
        );

        const validateSchedule =
          visit.status === 'scheduled';

        if (
          !doctor ||
          (validateSchedule && !doctor.isActive)
        ) {
          throw new AppError(
            'Doctor not found or inactive',
            404
          );
        }

        await assertSlotBookable(
          doctor,
          visit.scheduledAt,
          visit.durationMinutes,
          visit._id,
          session,
          validateSchedule
        );
      }

      await visit.save({ session });

      visitId = visit._id;
    }
  );

  const populated = await withPopulate(
    Visit.findById(visitId)
  );

  res.json({
    success: true,
    data: present(req.user, populated),
  });
});

// ==========================================
// DELETE APPOINTMENT
// ==========================================

exports.remove = asyncHandler(async (req, res) => {
  const visit = await Visit.findOneAndDelete({
    _id: req.params.id,
  });

  if (!visit) {
    throw new AppError('Visit not found', 404);
  }

  visit.prescriptions.forEach((p) =>
    removeFile(p.filename)
  );

  res.json({
    success: true,
    message: 'Visit deleted',
  });
});

// ==========================================
// GET DOCTOR AVAILABLE TIME SLOTS
// ==========================================

exports.slots = asyncHandler(async (req, res) => {
  const { doctorId, date } = req.query;

  const from = date || req.query.from;
  const to = date || req.query.to;

  const doctor = await Doctor.findById(doctorId);

  if (!doctor || !doctor.isActive) {
    throw new AppError(
      'Doctor not found or inactive',
      404
    );
  }

  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);

  const dayCount =
    Math.round(
      (
        Date.UTC(ty, tm - 1, td) -
        Date.UTC(fy, fm - 1, fd)
      ) / 86400000
    ) + 1;

  if (dayCount < 1 || dayCount > 14) {
    throw new AppError(
      'Date range must be between 1 and 14 days',
      400
    );
  }

  const rangeStart = clinicTimeToDate(fy, fm, fd);

  const rangeEnd = new Date(
    rangeStart.getTime() + dayCount * 86400000
  );

  const booked = await Visit.find({
    doctor: doctor._id,
    status: { $ne: 'cancelled' },
    scheduledAt: { $lt: rangeEnd },
    endsAt: { $gt: rangeStart },
  }).select('scheduledAt endsAt');

  const now = new Date();
  const slots = [];

  for (let i = 0; i < dayCount; i += 1) {
    const day = new Date(
      Date.UTC(fy, fm - 1, fd + i)
    );

    if (!doctor.workingDays.includes(day.getUTCDay())) {
      continue;
    }

    const y = day.getUTCFullYear();
    const m = day.getUTCMonth() + 1;
    const d = day.getUTCDate();

    const startMin = toMinutes(
      doctor.workingHours.start
    );

    const endMin = toMinutes(
      doctor.workingHours.end
    );

    for (
      let t = startMin;
      t + doctor.slotMinutes <= endMin;
      t += doctor.slotMinutes
    ) {
      const start = clinicTimeToDate(
        y,
        m,
        d,
        Math.floor(t / 60),
        t % 60
      );

      const end = new Date(
        start.getTime() + doctor.slotMinutes * MIN
      );

      const taken = booked.some(
        (b) =>
          b.scheduledAt < end &&
          b.endsAt > start
      );

      slots.push({
        start,
        end,
        available: !taken && start > now,
      });
    }
  }

  res.json({
    success: true,
    data: slots,
  });
});

// ==========================================
// UPLOAD PRESCRIPTION
// ==========================================

exports.uploadPrescription = asyncHandler(
  async (req, res) => {
    const { file } = req;

    if (!file) {
      throw new AppError(
        'Attach an image in the "prescription" field',
        400
      );
    }

    try {
      if (!hasImageSignature(file.path)) {
        throw new AppError(
          'File content is not a valid image',
          415
        );
      }

      const visit = await findVisitOrFail(
        req.params.id
      );

      assertCanModify(req.user, visit);

      if (visit.prescriptions.length >= 10) {
        throw new AppError(
          'Maximum 10 prescriptions per visit',
          400
        );
      }

      visit.prescriptions.push({
        filename: file.filename,
        originalName: file.originalname.slice(0, 120),
        mimetype: file.mimetype,
        size: file.size,
      });

      await visit.save();

      const populated = await withPopulate(
        Visit.findById(visit._id)
      );

      res.status(201).json({
        success: true,
        data: present(req.user, populated),
      });
    } catch (err) {
      removeFile(file.filename);
      throw err;
    }
  }
);

// ==========================================
// GET PRESCRIPTION
// ==========================================

exports.getPrescription = asyncHandler(
  async (req, res, next) => {
    const visit = await findVisitOrFail(
      req.params.id
    );

    assertCanView(req.user, visit);

    const item = visit.prescriptions.find(
      (p) => p.filename === req.params.filename
    );

    if (!item) {
      throw new AppError(
        'Prescription not found',
        404
      );
    }

    await recordAudit({
      action: 'READ',
      entity: 'Visit',
      entityId: visit._id,
    });

    res.sendFile(
      item.filename,
      {
        root: uploadRoot,
        headers: {
          'Content-Type': item.mimetype,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
        },
      },
      (err) =>
        err &&
        next(new AppError('File not found', 404))
    );
  }
);

// ==========================================
// DELETE PRESCRIPTION
// ==========================================

exports.deletePrescription = asyncHandler(
  async (req, res) => {
    const visit = await findVisitOrFail(
      req.params.id
    );

    assertCanModify(req.user, visit);

    const item = visit.prescriptions.find(
      (p) => p.filename === req.params.filename
    );

    if (!item) {
      throw new AppError(
        'Prescription not found',
        404
      );
    }

    visit.prescriptions = visit.prescriptions.filter(
      (p) => p.filename !== item.filename
    );

    await visit.save();

    removeFile(item.filename);

    res.json({
      success: true,
      message: 'Prescription removed',
    });
  }
);
