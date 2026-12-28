import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';

import {
  useNavigate,
  useSearchParams,
} from 'react-router-dom';

import {
  Calendar,
  dateFnsLocalizer,
} from 'react-big-calendar';

import withDragAndDrop from 'react-big-calendar/lib/addons/dragAndDrop';

import {
  addDays,
  endOfWeek,
  format,
  getDay,
  parse,
  startOfDay,
  startOfWeek,
} from 'date-fns';

import { enUS } from 'date-fns/locale';

import 'react-big-calendar/lib/css/react-big-calendar.css';
import 'react-big-calendar/lib/addons/dragAndDrop/styles.css';

import api, { errorMessage } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { Alert } from '../components/ui.jsx';
import BookingModal from '../components/BookingModal.jsx';

// ==========================================
// CALENDAR CONFIGURATION
// ==========================================

const localizer = dateFnsLocalizer({
  format,
  parse,
  startOfWeek,
  getDay,
  locales: { 'en-US': enUS },
});

const DnDCalendar = withDragAndDrop(Calendar);

const MAX_SLOT_DAYS = 14;

// ==========================================
// CALENDAR DATE RANGE
// ==========================================

function rangeOf(date, view) {
  if (view === 'day') {
    return {
      start: startOfDay(date),
      end: addDays(startOfDay(date), 1),
    };
  }

  if (view === 'week') {
    const start = startOfWeek(date);

    return {
      start,
      end: addDays(start, 7),
    };
  }

  const first = new Date(
    date.getFullYear(),
    date.getMonth(),
    1
  );

  return {
    start: startOfWeek(first),

    end: addDays(
      endOfWeek(
        new Date(
          date.getFullYear(),
          date.getMonth() + 1,
          0
        )
      ),
      1
    ),
  };
}

function normalizeRange(r) {
  if (Array.isArray(r)) {
    return {
      start: startOfDay(r[0]),
      end: addDays(
        startOfDay(r[r.length - 1]),
        1
      ),
    };
  }

  return {
    start: r.start,
    end: r.end,
  };
}

// ==========================================
// CALENDAR PAGE
// ==========================================

export default function CalendarPage() {
  const { user, isStaff } = useAuth();

  const navigate = useNavigate();

  const [searchParams] = useSearchParams();

  const requestedDoctorId =
    searchParams.get('doctorId') || '';

  const isPatient = user.role === 'patient';

  const canBook = isStaff || isPatient;

  const [view, setView] = useState('week');

  const [date, setDate] = useState(new Date());

  const [range, setRange] = useState(() =>
    rangeOf(new Date(), 'week')
  );

  const [doctors, setDoctors] = useState([]);

  const [doctorId, setDoctorId] = useState(
    user.role === 'doctor'
      ? user.doctor
      : isPatient
        ? requestedDoctorId
        : ''
  );

  const [visits, setVisits] = useState([]);

  const [slots, setSlots] = useState([]);

  const [booking, setBooking] = useState(null);

  const [error, setError] = useState('');

  const [success, setSuccess] = useState('');

  const [slotsLoading, setSlotsLoading] =
    useState(false);

  // ==========================================
  // LOAD DOCTORS
  // ==========================================

  useEffect(() => {
    let active = true;

    api
      .get('/doctors', {
        params: { limit: 100 },
      })
      .then((r) => {
        if (!active) return;

        const doctorList = isPatient
          ? r.data.data.filter(
              (d) => d.isActive !== false
            )
          : r.data.data;

        setDoctors(doctorList);

        setDoctorId((current) => {
          if (isPatient) {
            const requested = doctorList.find(
              (d) => d._id === requestedDoctorId
            );

            if (requested) {
              return requested._id;
            }

            if (
              doctorList.some(
                (d) => d._id === current
              )
            ) {
              return current;
            }

            return doctorList[0]?._id || '';
          }

          if (
            !current &&
            user.role === 'admin' &&
            doctorList[0]
          ) {
            return doctorList[0]._id;
          }

          return current;
        });
      })
      .catch((e) => {
        if (active) {
          setError(errorMessage(e));
        }
      });

    return () => {
      active = false;
    };
  }, [
    isPatient,
    user.role,
    requestedDoctorId,
  ]);

  // ==========================================
  // LOAD APPOINTMENTS
  // ==========================================

  const loadVisits = useCallback(async () => {
    try {
      const params = {
        from: range.start.toISOString(),
        to: range.end.toISOString(),
        limit: 500,
      };

      if (isStaff && doctorId) {
        params.doctor = doctorId;
      }

      const { data } = await api.get(
        '/visits',
        { params }
      );

      setVisits(data.data);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [range, doctorId, isStaff]);

  // ==========================================
  // LOAD AVAILABLE DOCTOR SLOTS
  // ==========================================

  const loadSlots = useCallback(
    async (signal) => {
      const days = Math.round(
        (range.end - range.start) / 86400000
      );

      setSlots([]);

      if (
        !canBook ||
        !doctorId ||
        view === 'month' ||
        view === 'agenda' ||
        days > MAX_SLOT_DAYS
      ) {
        setSlotsLoading(false);
        return;
      }

      setSlotsLoading(true);

      try {
        const { data } = await api.get(
          '/visits/slots',
          {
            params: {
              doctorId,

              from: format(
                range.start,
                'yyyy-MM-dd'
              ),

              to: format(
                addDays(range.end, -1),
                'yyyy-MM-dd'
              ),
            },

            signal,
          }
        );

        if (signal?.aborted) return;

        const availableSlots = data.data
          .filter((s) => s.available)
          .map((s) => ({
            ...s,
            doctorId,
          }));

        setSlots(availableSlots);
      } catch (err) {
        if (!signal?.aborted) {
          setError(errorMessage(err));
        }
      } finally {
        if (!signal?.aborted) {
          setSlotsLoading(false);
        }
      }
    },
    [range, doctorId, view, canBook]
  );

  useEffect(() => {
    loadVisits();
  }, [loadVisits]);

  useEffect(() => {
    const controller = new AbortController();

    loadSlots(controller.signal);

    return () => controller.abort();
  }, [loadSlots]);

  // ==========================================
  // CALENDAR EVENTS
  // ==========================================

  const events = useMemo(() => {
    const visibleVisits = isPatient && doctorId
      ? visits.filter(
          (v) =>
            String(v.doctor?._id || v.doctor) ===
            String(doctorId)
        )
      : visits;

    const visitEvents = visibleVisits.map(
      (v) => ({
        id: v._id,

        type: 'visit',

        status: v.status,

        title: isStaff
          ? `${v.patient?.firstName || ''} ${
              v.patient?.lastName || ''
            } - ${v.reason}`
          : `Dr. ${
              v.doctor?.lastName || ''
            } - ${v.reason}`,

        start: new Date(v.scheduledAt),

        end: new Date(
          v.endsAt ||
            new Date(v.scheduledAt).getTime() +
              v.durationMinutes * 60000
        ),
      })
    );

    const slotEvents = slots
      .filter(
        (s) => s.doctorId === doctorId
      )
      .map((s) => ({
        id: `slot-${s.start}`,

        type: 'slot',

        doctorId: s.doctorId,

        title: 'Available',

        start: new Date(s.start),

        end: new Date(s.end),
      }));

    return [...slotEvents, ...visitEvents];
  }, [
    visits,
    slots,
    isStaff,
    isPatient,
    doctorId,
  ]);

  // ==========================================
  // EXISTING STAFF APPOINTMENT UPDATE
  // ==========================================

  const patchVisit = async (event, changes) => {
    try {
      await api.patch(
        `/visits/${event.id}`,
        changes
      );

      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }

    loadVisits();
    loadSlots();
  };

  const onMove = ({ event, start, end }) => {
    if (!isStaff || event.type !== 'visit') {
      return;
    }

    patchVisit(event, {
      scheduledAt: start.toISOString(),

      durationMinutes: Math.round(
        (end - start) / 60000
      ),
    });
  };

  // ==========================================
  // EVENT STYLING
  // ==========================================

  const eventStyle = (event) => {
    if (event.type === 'slot') {
      return {
        className: 'ev-slot',
      };
    }

    return {
      className: `ev-${event.status}`,
    };
  };

  const canDrag = (e) =>
    isStaff &&
    e.type === 'visit' &&
    e.status === 'scheduled';

  // ==========================================
  // DOCTOR SELECTION
  // ==========================================

  const handleDoctorChange = (e) => {
    setSlots([]);
    setBooking(null);
    setSuccess('');
    setError('');
    setDoctorId(e.target.value);
  };

  // ==========================================
  // SELECT APPOINTMENT SLOT
  // ==========================================

  const handleSelectEvent = (event) => {
    if (event.type === 'slot') {
      if (!canBook) return;

      if (
        isPatient &&
        (
          slotsLoading ||
          event.doctorId !== doctorId ||
          event.start <= new Date()
        )
      ) {
        return;
      }

      setSuccess('');
      setBooking(event.start);

      return;
    }

    navigate(`/visits/${event.id}`);
  };

  // ==========================================
  // BOOKING SUCCESS
  // ==========================================

  const handleBookingSaved = () => {
    setBooking(null);
    setError('');

    if (isPatient) {
      setSuccess(
        'Appointment booked successfully!'
      );
    }

    loadVisits();
    loadSlots();
  };

  // ==========================================
  // SELECTED DOCTOR
  // ==========================================

  const selectedDoctor = doctors.find(
    (d) => d._id === doctorId
  );

  // ==========================================
  // RENDER
  // ==========================================

  return (
    <>
      <div className="row between">
        <h2>Appointment calendar</h2>

        {/* Existing Admin and Doctor controls */}

        {isStaff && (
          <div className="row">
            {user.role === 'admin' && (
              <select
                value={doctorId}
                onChange={handleDoctorChange}
                aria-label="Doctor"
              >
                <option value="">
                  All doctors
                </option>

                {doctors.map((d) => (
                  <option
                    key={d._id}
                    value={d._id}
                  >
                    {d.fullName}
                  </option>
                ))}
              </select>
            )}

            <button
              className="btn"
              onClick={() =>
                setBooking(
                  new Date(
                    Date.now() + 3600000
                  )
                )
              }
            >
              + Schedule visit
            </button>
          </div>
        )}

        {/* New Patient doctor selection */}

        {isPatient && (
          <div className="row">
            <select
              value={doctorId}
              onChange={handleDoctorChange}
              aria-label="Select doctor"
            >
              <option value="">
                Select doctor
              </option>

              {doctors.map((d) => (
                <option
                  key={d._id}
                  value={d._id}
                >
                  {d.fullName} -{' '}
                  {d.specialization}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Existing staff instructions */}

      {isStaff && (
        <p className="muted small-text">
          Green blocks are free slots
          (week/day view) - click one to book
          it. Drag a visit to reschedule it,
          or click it to open.
        </p>
      )}

      {/* New patient instructions */}

      {isPatient && (
        <div className="card">
          <h3>Book an appointment</h3>

          {selectedDoctor && (
            <>
              <p>
                <strong>
                  {selectedDoctor.fullName}
                </strong>
              </p>

              <p className="muted">
                {selectedDoctor.specialization}
              </p>

              <p className="small-text">
                Appointment duration:{' '}
                {selectedDoctor.slotMinutes}{' '}
                minutes
              </p>
            </>
          )}

          <p className="muted small-text">
            Select a doctor and click any
            green available time slot to
            book your appointment.
          </p>

          {!doctorId && (
            <p>Please select a doctor.</p>
          )}

          {slotsLoading && (
            <p>Loading available slots...</p>
          )}

          {doctorId &&
            !slotsLoading &&
            slots.length === 0 &&
            ['week', 'day'].includes(view) && (
              <p className="muted">
                No available slots in this
                period. Try another date.
              </p>
            )}

          {['month', 'agenda'].includes(
            view
          ) && (
            <p className="muted">
              Switch to Week or Day view
              to book an appointment.
            </p>
          )}
        </div>
      )}

      <Alert>{error}</Alert>

      {success && (
        <div
          role="status"
          style={{
            padding: '12px',
            margin: '12px 0',
            backgroundColor: '#dcfce7',
            color: '#166534',
            border: '1px solid #86efac',
            borderRadius: '6px',
          }}
        >
          {success}
        </div>
      )}

      {/* Appointment calendar */}

      <div className="card calendar-box">
        <DnDCalendar
          localizer={localizer}
          events={events}
          view={view}
          date={date}
          onView={(v) => {
            setView(v);
            setRange(rangeOf(date, v));
          }}
          onNavigate={(d) => {
            setDate(d);
            setRange(rangeOf(d, view));
          }}
          onRangeChange={(r) =>
            setRange(normalizeRange(r))
          }
          views={[
            'month',
            'week',
            'day',
            'agenda',
          ]}
          step={30}
          timeslots={1}
          selectable={isStaff}
          resizable={isStaff}
          draggableAccessor={canDrag}
          resizableAccessor={canDrag}
          onEventDrop={onMove}
          onEventResize={onMove}
          onSelectSlot={({ start }) => {
            if (isStaff) {
              setBooking(start);
            }
          }}
          onSelectEvent={handleSelectEvent}
          eventPropGetter={eventStyle}
          min={new Date(1970, 0, 1, 7, 0)}
          max={new Date(1970, 0, 1, 20, 0)}
          style={{ height: 680 }}
        />
      </div>

      {/* Appointment booking modal */}

      {booking && (
        <BookingModal
          start={booking}
          doctors={doctors}
          defaultDoctorId={doctorId}
          onClose={() => setBooking(null)}
          onSaved={handleBookingSaved}
        />
      )}
    </>
  );
}