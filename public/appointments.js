// appointments.js for determantechhelp.com
document.addEventListener('DOMContentLoaded', function () {
    const calendarEl = document.getElementById('calendar');
    const loadingOverlay = document.getElementById('loading-overlay');
    const appointmentForm = document.getElementById('appointmentForm');
    const dateCardsContainer = document.getElementById('date-cards');
    const timeSelection = document.getElementById('time-selection');
    const timeSlotsContainer = document.getElementById('time-slots');
    const bookingError = document.getElementById('booking-error');
    const calendarStatus = document.getElementById('calendar-status');

    // --- Core Navigation ---
    const showSimpleBtn = document.getElementById('show-simple');
    const showCalendarBtn = document.getElementById('show-calendar');
    const simpleView = document.getElementById('simple-view');
    const calendarView = document.getElementById('calendar-view');

    let calendarEvents = [
        // Recurring unavailable block for Weekdays 8:00 AM - 5:00 PM
        {
            groupId: 'weekdayUnavailable',
            daysOfWeek: [1, 2, 3, 4, 5],
            startTime: '08:00:00',
            endTime: '17:00:00',
            display: 'background',
            color: '#fee2e2'
        }
    ];

    let calendar = null;
    let calendarInitialized = false;

    function showStatusMessage(el, message, isError = true) {
        if (!el) return;
        el.textContent = message;
        el.className = isError ? 'status-box status-box--error' : 'status-box status-box--success';
        el.hidden = false;
    }

    function clearStatusMessage(el) {
        if (!el) return;
        el.textContent = '';
        el.hidden = true;
    }

    // Switch between Simple View and Calendar View
    function switchView(toCalendar) {
        clearStatusMessage(calendarStatus);
        if (toCalendar) {
            showCalendarBtn.classList.add('active');
            showCalendarBtn.setAttribute('aria-pressed', 'true');
            showSimpleBtn.classList.remove('active');
            showSimpleBtn.setAttribute('aria-pressed', 'false');
            calendarView.classList.add('active');
            simpleView.classList.remove('active');

            if (!calendarInitialized) {
                initCalendar();
            } else if (calendar) {
                calendar.updateSize();
            }

            setTimeout(() => {
                if (calendar) calendar.updateSize();
            }, 60);
        } else {
            showSimpleBtn.classList.add('active');
            showSimpleBtn.setAttribute('aria-pressed', 'true');
            showCalendarBtn.classList.remove('active');
            showCalendarBtn.setAttribute('aria-pressed', 'false');
            simpleView.classList.add('active');
            calendarView.classList.remove('active');
        }
    }

    if (showSimpleBtn && showCalendarBtn) {
        showSimpleBtn.addEventListener('click', () => switchView(false));
        showCalendarBtn.addEventListener('click', () => switchView(true));
    }

    // --- Common Selection Handler ---
    function handleTimeSelection(start, end) {
        clearStatusMessage(calendarStatus);
        clearStatusMessage(bookingError);

        const options = { hour: 'numeric', minute: 'numeric', hour12: true };
        const startTime = start.toLocaleTimeString('en-US', options);
        const endTime = end.toLocaleTimeString('en-US', options);
        const selectedDateStr = start.toLocaleDateString('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        });

        const timeDisplayString = `Selected Slot: ${selectedDateStr}, ${startTime} – ${endTime}`;
        const selectedTimeDisplay = document.getElementById('selected-time-display');
        if (selectedTimeDisplay) {
            selectedTimeDisplay.textContent = timeDisplayString;
        }

        const bookingForm = document.getElementById('booking-form');
        if (bookingForm) {
            bookingForm.hidden = false;
            bookingForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        const selectedDateInput = document.getElementById('selected-date');
        if (selectedDateInput) {
            selectedDateInput.value = start.toISOString();
        }
    }

    // --- Simple View (Quick Book) ---
    function generateDates() {
        if (!dateCardsContainer) return;
        dateCardsContainer.textContent = '';
        const today = new Date();

        for (let i = 1; i <= 7; i++) {
            const date = new Date(today);
            date.setDate(today.getDate() + i);

            const weekdayStr = date.toLocaleDateString('en-US', { weekday: 'short' });
            const monthDayStr = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
            const fullDateLabel = date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'booking-card';
            card.setAttribute('aria-pressed', 'false');
            card.setAttribute('aria-label', `Select ${fullDateLabel}`);

            const titleSpan = document.createElement('span');
            titleSpan.className = 'booking-card__title';
            titleSpan.textContent = weekdayStr;

            const subSpan = document.createElement('span');
            subSpan.className = 'booking-card__sub';
            subSpan.textContent = monthDayStr;

            card.append(titleSpan, subSpan);

            card.addEventListener('click', () => {
                document.querySelectorAll('.date-grid .booking-card').forEach((c) => {
                    c.classList.remove('active');
                    c.setAttribute('aria-pressed', 'false');
                });
                card.classList.add('active');
                card.setAttribute('aria-pressed', 'true');

                const bookingForm = document.getElementById('booking-form');
                if (bookingForm) bookingForm.hidden = true;
                const selectedTimeDisplay = document.getElementById('selected-time-display');
                if (selectedTimeDisplay) selectedTimeDisplay.textContent = '';

                generateTimeSlots(date);
            });

            dateCardsContainer.appendChild(card);
        }
    }

    function generateTimeSlots(selectedDate) {
        if (!timeSelection || !timeSlotsContainer) return;
        timeSelection.hidden = false;
        timeSlotsContainer.textContent = '';

        const day = selectedDate.getDay();
        const isWeekday = day >= 1 && day <= 5;
        const startHour = isWeekday ? 17 : 9;
        const endHour = 19; // Last slot starts at 7:00 PM, finishes at 8:00 PM
        let availableCount = 0;

        for (let hour = startHour; hour <= endHour; hour++) {
            const slotStart = new Date(selectedDate);
            slotStart.setHours(hour, 0, 0, 0);
            const slotEnd = new Date(slotStart);
            slotEnd.setHours(hour + 1, 0, 0, 0);

            if (isWeekday && hour >= 8 && hour < 17) continue;

            const isBusy = calendarEvents.some((event) => {
                if (!event.start || !event.end || event.groupId === 'weekdayUnavailable') return false;
                return slotStart < new Date(event.end) && slotEnd > new Date(event.start);
            });

            if (!isBusy) {
                availableCount++;
                const timeLabel = slotStart.toLocaleTimeString('en-US', {
                    hour: 'numeric',
                    minute: '2-digit',
                    hour12: true
                });

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'booking-card';
                btn.setAttribute('aria-pressed', 'false');

                const titleSpan = document.createElement('span');
                titleSpan.className = 'booking-card__title';
                titleSpan.textContent = timeLabel;
                btn.appendChild(titleSpan);

                btn.addEventListener('click', () => {
                    document.querySelectorAll('.time-grid .booking-card').forEach((c) => {
                        c.classList.remove('active');
                        c.setAttribute('aria-pressed', 'false');
                    });
                    btn.classList.add('active');
                    btn.setAttribute('aria-pressed', 'true');
                    handleTimeSelection(slotStart, slotEnd);
                });

                timeSlotsContainer.appendChild(btn);
            }
        }

        if (availableCount === 0) {
            const emptyBox = document.createElement('div');
            emptyBox.className = 'card text-center';
            emptyBox.style.gridColumn = '1 / -1';

            const p1 = document.createElement('p');
            const strong = document.createElement('strong');
            strong.textContent = 'No open slots remaining for this date.';
            p1.appendChild(strong);

            const p2 = document.createElement('p');
            p2.append('Weekdays are available from 5:00 PM – 8:00 PM. Please pick another day or call/text ');
            const telLink = document.createElement('a');
            telLink.href = 'tel:5712798040';
            telLink.textContent = '(571) 279-8040';
            p2.append(telLink, '.');

            emptyBox.append(p1, p2);
            timeSlotsContainer.appendChild(emptyBox);
        }

        timeSelection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    generateDates();

    // --- FullCalendar Initialization ---
    function initCalendar() {
        if (!calendarEl || calendarInitialized) return;
        if (typeof FullCalendar === 'undefined') {
            showStatusMessage(
                calendarStatus,
                'The full calendar view could not load. Please use Quick Book or call (571) 279-8040.'
            );
            return;
        }

        const isMobile = window.innerWidth < 768;
        calendar = new FullCalendar.Calendar(calendarEl, {
            initialView: isMobile ? 'timeGridDay' : 'timeGridWeek',
            headerToolbar: {
                left: 'prev,next today',
                center: 'title',
                right: isMobile ? 'timeGridDay,listWeek' : 'timeGridWeek,timeGridDay'
            },
            businessHours: [
                { daysOfWeek: [1, 2, 3, 4, 5], startTime: '17:00', endTime: '20:00' },
                { daysOfWeek: [0, 6], startTime: '09:00', endTime: '20:00' }
            ],
            selectable: true,
            slotMinTime: '08:00:00',
            slotMaxTime: '20:00:00',
            allDaySlot: false,
            height: 'auto',
            expandRows: true,
            weekends: true,
            dayHeaderFormat: { weekday: 'short', month: 'numeric', day: 'numeric', omitCommas: true },
            events: calendarEvents,
            select: function (info) {
                const start = new Date(info.start);
                const day = start.getDay();
                const hour = start.getHours();
                const isWeekday = day >= 1 && day <= 5;

                if (isWeekday && hour >= 8 && hour < 17) {
                    showStatusMessage(
                        calendarStatus,
                        'Weekdays from 8:00 AM to 5:00 PM are unavailable. Please choose after 5:00 PM or a weekend time.'
                    );
                    calendar.unselect();
                    return;
                }

                const isBusy = calendarEvents.some((event) => {
                    if (!event.start || !event.end || event.groupId === 'weekdayUnavailable') return false;
                    return info.start < new Date(event.end) && info.end > new Date(event.start);
                });
                if (isBusy) {
                    showStatusMessage(calendarStatus, 'That time slot is already booked. Please choose another open time.');
                    calendar.unselect();
                    return;
                }
                handleTimeSelection(info.start, info.end);
            }
        });

        calendar.render();
        calendarInitialized = true;
    }

    // --- Asynchronous Busy Times Loading (Non-blocking) ---
    async function loadBusyTimes() {
        try {
            const res = await fetch('/get-busy-times');
            if (res.ok) {
                const busyTimes = await res.json();
                if (Array.isArray(busyTimes)) {
                    const mappedEvents = busyTimes.map((slot) => {
                        const start = new Date(slot.start);
                        const end = new Date(slot.end);
                        return {
                            title: 'Busy',
                            start: start.toISOString(),
                            end: new Date(end.getTime() + 60 * 60 * 1000).toISOString(),
                            display: 'background',
                            color: '#fecaca'
                        };
                    });
                    calendarEvents = [...calendarEvents, ...mappedEvents];
                    if (calendar) {
                        mappedEvents.forEach((e) => calendar.addEvent(e));
                    }
                }
            }
        } catch (error) {
            console.warn('Could not load Google Calendar busy times:', error);
        } finally {
            if (loadingOverlay) loadingOverlay.hidden = true;
        }
    }

    loadBusyTimes();

    // --- Form Submission ---
    if (appointmentForm) {
        appointmentForm.addEventListener('submit', async function (e) {
            e.preventDefault();
            clearStatusMessage(bookingError);

            const submitBtn = appointmentForm.querySelector('button[type="submit"]');
            const originalBtnText = submitBtn.textContent;
            submitBtn.disabled = true;
            submitBtn.textContent = 'Submitting Request...';

            const formData = {
                name: document.getElementById('name').value.trim(),
                email: document.getElementById('email').value.trim(),
                date: document.getElementById('selected-date').value,
                service: document.getElementById('service').value,
                notes: document.getElementById('questions').value.trim(),
                location: document.getElementById('location').value.trim()
            };

            try {
                const response = await fetch('/add-event', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        name: formData.name,
                        email: formData.email,
                        date: formData.date,
                        problem: formData.notes || formData.service,
                        location: formData.location
                    })
                });

                if (!response.ok) {
                    const errData = await response.json().catch(() => ({}));
                    throw new Error(errData.error || `Server responded with status ${response.status}`);
                }

                const confirmationDiv = document.getElementById('confirmation-message');
                if (confirmationDiv) {
                    const startDate = new Date(formData.date);
                    const formattedStart = startDate.toLocaleString('en-US', {
                        weekday: 'long',
                        month: 'long',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit'
                    });

                    confirmationDiv.textContent = '';

                    const card = document.createElement('div');
                    card.className = 'confirmation-card';

                    const heading = document.createElement('h3');
                    heading.textContent = 'Request Submitted Successfully!';
                    card.appendChild(heading);

                    const intro = document.createElement('p');
                    intro.append('Hi ');
                    const strongName = document.createElement('strong');
                    strongName.textContent = formData.name;
                    intro.append(strongName, ', your appointment request for ');
                    const strongDate = document.createElement('strong');
                    strongDate.textContent = formattedStart;
                    intro.append(strongDate, ' has been received.');
                    card.appendChild(intro);

                    const notice = document.createElement('div');
                    notice.className = 'confirmation-notice';
                    notice.textContent = 'Important: This is an appointment request, not a confirmed booking yet.';
                    card.appendChild(notice);

                    const followUp = document.createElement('p');
                    followUp.append('Cole will review your details and send a confirmation email to ');
                    const strongEmail = document.createElement('strong');
                    strongEmail.textContent = formData.email;
                    followUp.append(strongEmail, ' shortly.');
                    card.appendChild(followUp);

                    const urgent = document.createElement('p');
                    urgent.append('If you need urgent assistance, feel free to call or text ');
                    const phoneLink = document.createElement('a');
                    phoneLink.href = 'tel:5712798040';
                    phoneLink.textContent = '(571) 279-8040';
                    urgent.append(phoneLink, ' directly.');
                    card.appendChild(urgent);

                    confirmationDiv.appendChild(card);
                    confirmationDiv.hidden = false;
                    const bookingForm = document.getElementById('booking-form');
                    if (bookingForm) bookingForm.hidden = true;
                    confirmationDiv.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            } catch (err) {
                console.error('Submission failed:', err);
                showStatusMessage(
                    bookingError,
                    `Could not submit your request: ${err.message || 'Please try again.'} You can also call or text Cole directly at (571) 279-8040.`
                );
                submitBtn.disabled = false;
                submitBtn.textContent = originalBtnText;
            }
        });
    }

    // --- Location Autocomplete ---
    const locationInput = document.getElementById('location');
    const resultsContainer = document.getElementById('location-results');
    if (locationInput && resultsContainer) {
        let timeout = null;
        locationInput.addEventListener('input', () => {
            clearTimeout(timeout);
            const query = locationInput.value.trim();
            if (query.length < 3) {
                resultsContainer.style.display = 'none';
                return;
            }
            timeout = setTimeout(async () => {
                try {
                    const res = await fetch(
                        `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&lat=38.85&lon=-77.16&limit=5`
                    );
                    const data = await res.json();
                    resultsContainer.textContent = '';
                    let count = 0;
                    (data.features || []).forEach((feature) => {
                        const props = feature.properties || {};
                        if (props.country !== 'United States' && props.countrycode !== 'US') return;
                        const fullAddress = [
                            [props.housenumber, props.street || props.name].filter(Boolean).join(' '),
                            [props.city || props.town, props.state].filter(Boolean).join(', ')
                        ]
                            .filter(Boolean)
                            .join(', ');
                        if (!fullAddress) return;
                        count++;
                        const btn = document.createElement('button');
                        btn.type = 'button';
                        btn.className = 'result-item';
                        btn.textContent = fullAddress;
                        btn.addEventListener('click', () => {
                            locationInput.value = fullAddress;
                            resultsContainer.style.display = 'none';
                            locationInput.focus();
                        });
                        resultsContainer.appendChild(btn);
                    });
                    resultsContainer.style.display = count ? 'block' : 'none';
                } catch (err) {
                    console.error('Autocomplete error:', err);
                }
            }, 300);
        });
        document.addEventListener('click', (e) => {
            if (!locationInput.contains(e.target) && !resultsContainer.contains(e.target)) {
                resultsContainer.style.display = 'none';
            }
        });
    }
});
