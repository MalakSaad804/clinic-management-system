import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import api, { errorMessage } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { Alert, Modal } from './ui.jsx';

const toInput = (d) =>
  format(d, "yyyy-MM-dd'T'HH:mm");

export default function BookingModal({
  start,
  doctors,
  defaultDoctorId,
  onClose,
  onSaved,
}) {
  const { user } = useAuth();

  const isPatient = user.role === 'patient';

  const selectedDoctor = doctors.find(
    (d) => d._id === defaultDoctorId
  );

  const [patients, setPatients] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    patient: '',
    doctor: defaultDoctorId || doctors[0]?._id || '',
    scheduledAt: toInput(start),
    durationMinutes: isPatient
      ? selectedDoctor?.slotMinutes || 30
      : 30,
    reason: '',
  });

  // Load patient list only for Admin and Doctor
  useEffect(() => {
    if (isPatient) return;

    api
      .get('/patients', {
        params: { limit: 100 },
      })
      .then((r) => setPatients(r.data.data))
      .catch((e) => setError(errorMessage(e)));
  }, [isPatient]);

  const set = (k) => (e) =>
    setForm((previous) => ({
      ...previous,
      [k]: e.target.value,
    }));

  // ==========================================
  // SUBMIT APPOINTMENT
  // ==========================================

  const submit = async (e) => {
    e.preventDefault();

    if (busy) return;

    setBusy(true);
    setError('');

    try {
      if (isPatient) {
        // Patient self-booking

        if (!selectedDoctor || !defaultDoctorId) {
          throw new Error('Please select a doctor');
        }

        await api.post('/visits/self-book', {
          doctor: defaultDoctorId,
          scheduledAt: start.toISOString(),
          reason: form.reason.trim(),
        });
      } else {
        // Existing Admin and Doctor booking

        const body = {
          patient: form.patient,
          scheduledAt: new Date(
            form.scheduledAt
          ).toISOString(),
          durationMinutes: Number(
            form.durationMinutes
          ),
          reason: form.reason,
        };

        if (user.role === 'admin') {
          body.doctor = form.doctor;
        }

        await api.post('/visits', body);
      }

      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={
        isPatient
          ? 'Book an appointment'
          : 'Schedule a visit'
      }
      onClose={onClose}
    >
      <form className="form" onSubmit={submit}>
        <Alert>{error}</Alert>

        {/* Existing staff patient selection */}

        {!isPatient && (
          <label>
            Patient

            <select
              required
              value={form.patient}
              onChange={set('patient')}
            >
              <option value="">
                Select patient...
              </option>

              {patients.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.fullName} - {p.phone}
                </option>
              ))}
            </select>
          </label>
        )}

        {/* Existing Admin doctor selection */}

        {user.role === 'admin' && (
          <label>
            Doctor

            <select
              required
              value={form.doctor}
              onChange={set('doctor')}
            >
              {doctors.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.fullName} - {d.specialization}
                </option>
              ))}
            </select>
          </label>
        )}

        {/* Patient selected doctor */}

        {isPatient && (
          <>
            <label>
              Doctor

              <input
                type="text"
                value={selectedDoctor?.fullName || ''}
                readOnly
              />
            </label>

            <label>
              Specialization

              <input
                type="text"
                value={
                  selectedDoctor?.specialization || ''
                }
                readOnly
              />
            </label>
          </>
        )}

        {/* Appointment date and duration */}

        <div className="grid2">
          <label>
            Date &amp; time

            <input
              type="datetime-local"
              required
              value={form.scheduledAt}
              onChange={set('scheduledAt')}
              readOnly={isPatient}
            />
          </label>

          <label>
            Duration (min)

            <input
              type="number"
              min="10"
              max="240"
              step={isPatient ? 1 : 5}
              required
              value={form.durationMinutes}
              onChange={set('durationMinutes')}
              readOnly={isPatient}
            />
          </label>
        </div>

        <label>
          Reason for visit

          <input
            required
            minLength={3}
            maxLength={300}
            value={form.reason}
            onChange={set('reason')}
            placeholder={
              isPatient
                ? 'Enter your reason for appointment'
                : undefined
            }
          />
        </label>

        <button
          className="btn"
          disabled={
            busy || (isPatient && !selectedDoctor)
          }
        >
          {busy
            ? 'Saving...'
            : isPatient
              ? 'Confirm appointment'
              : 'Schedule visit'}
        </button>
      </form>
    </Modal>
  );
}