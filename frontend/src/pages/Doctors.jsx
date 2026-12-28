import {
  useCallback,
  useEffect,
  useState,
} from 'react';

import { useNavigate } from 'react-router-dom';

import api, { errorMessage } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { Alert, Modal } from '../components/ui.jsx';

const EMPTY = {
  firstName: '',
  lastName: '',
  email: '',
  specialization: '',
  licenseNumber: '',
  phone: '',
};

const DAYS = [
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
];

export default function Doctors() {
  const { user } = useAuth();

  const navigate = useNavigate();

  const isPatient = user.role === 'patient';

  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [formError, setFormError] = useState('');

  // ==========================================
  // LOAD DOCTORS
  // ==========================================

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/doctors', {
        params: { limit: 100 },
      });

      setRows(
        isPatient
          ? data.data.filter(
              (d) => d.isActive !== false
            )
          : data.data
      );

      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [isPatient]);

  useEffect(() => {
    load();
  }, [load]);

  // ==========================================
  // EXISTING ADMIN CREATE DOCTOR
  // ==========================================

  const save = async (e) => {
    e.preventDefault();

    setFormError('');

    try {
      const body = { ...form };

      if (!body.phone) {
        delete body.phone;
      }

      await api.post('/doctors', body);

      setAdding(false);
      setForm(EMPTY);

      load();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  };

  // ==========================================
  // EXISTING ADMIN DELETE DOCTOR
  // ==========================================

  const remove = async (d) => {
    if (!window.confirm(`Delete ${d.fullName}?`)) {
      return;
    }

    try {
      await api.delete(`/doctors/${d._id}`);

      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  // ==========================================
  // PATIENT BOOK APPOINTMENT
  // ==========================================

  const bookAppointment = (doctor) => {
    if (!isPatient || doctor.isActive === false) {
      return;
    }

    navigate(
      `/calendar?doctorId=${encodeURIComponent(
        doctor._id
      )}`
    );
  };

  const set = (k) => (e) =>
    setForm((previous) => ({
      ...previous,
      [k]: e.target.value,
    }));

  // ==========================================
  // RENDER
  // ==========================================

  return (
    <>
      <div className="row between">
        <h2>Doctors</h2>

        {user.role === 'admin' && (
          <button
            className="btn"
            onClick={() => setAdding(true)}
          >
            + New doctor
          </button>
        )}
      </div>

      {isPatient && (
        <p className="muted">
          Select a doctor to view available
          appointment slots and book your visit.
        </p>
      )}

      <Alert>{error}</Alert>

      <div className="cards">
        {rows.map((d) => (
          <div className="card" key={d._id}>
            <h3>{d.fullName}</h3>

            <p className="muted">
              {d.specialization}
            </p>

            <p className="small-text">
              {d.workingDays
                .map((n) => DAYS[n])
                .join(', ')}
              {' · '}
              {d.workingHours.start}
              {' - '}
              {d.workingHours.end}
              {' · '}
              {d.slotMinutes} min slots
            </p>

            <p className="small-text">
              {d.email}
            </p>

            {/* Existing Admin Delete Button */}

            {user.role === 'admin' && (
              <button
                className="btn small danger"
                onClick={() => remove(d)}
              >
                Delete
              </button>
            )}

            {/* New Patient Booking Button */}

            {isPatient && (
              <button
                className="btn"
                onClick={() =>
                  bookAppointment(d)
                }
                style={{
                  width: '100%',
                  marginTop: '12px',
                }}
              >
                Book Appointment
              </button>
            )}
          </div>
        ))}
      </div>

      {isPatient && rows.length === 0 && !error && (
        <p className="muted">
          No doctors to display.
        </p>
      )}

      {/* Existing Admin Add Doctor Modal */}

      {adding && user.role === 'admin' && (
        <Modal
          title="New doctor"
          onClose={() => setAdding(false)}
        >
          <form
            onSubmit={save}
            className="form"
          >
            <Alert>{formError}</Alert>

            <div className="grid2">
              <label>
                First name

                <input
                  required
                  value={form.firstName}
                  onChange={set('firstName')}
                />
              </label>

              <label>
                Last name

                <input
                  required
                  value={form.lastName}
                  onChange={set('lastName')}
                />
              </label>
            </div>

            <label>
              Email

              <input
                type="email"
                required
                value={form.email}
                onChange={set('email')}
              />
            </label>

            <div className="grid2">
              <label>
                Specialization

                <input
                  required
                  value={form.specialization}
                  onChange={set('specialization')}
                />
              </label>

              <label>
                License number

                <input
                  required
                  value={form.licenseNumber}
                  onChange={set('licenseNumber')}
                />
              </label>
            </div>

            <label>
              Phone

              <input
                value={form.phone}
                onChange={set('phone')}
              />
            </label>

            <p className="muted small-text">
              Default schedule: Mon-Fri,
              09:00-17:00, 30 minute slots.
            </p>

            <button className="btn">
              Save doctor
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}