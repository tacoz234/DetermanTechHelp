// server.js
require('dotenv').config();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { google } = require('googleapis');
const nodemailer = require('nodemailer');

const app = express();

// Trust the single local Caddy reverse proxy so req.ip reflects the real client IP
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Security headers applied to ALL routes (including static HTML/JS/CSS)
app.use(
    helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    "https://fonts.googleapis.com"
                ],
                fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
                imgSrc: ["'self'", "data:"],
                connectSrc: ["'self'", "https://photon.komoot.io"],
                objectSrc: ["'none'"],
                baseUri: ["'self'"],
                formAction: ["'self'"],
                frameAncestors: ["'none'"]
            }
        }
    })
);

// Explicit small body size limits to prevent oversize payload abuse
app.use(express.json({ limit: '16kb' }));
app.use(express.urlencoded({ extended: false, limit: '16kb' }));

const corsOptions = {
    origin: ['https://determantechhelp.com', 'https://www.determantechhelp.com'],
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type']
};
app.use(cors(corsOptions));

// Log method and path only (never log query strings containing tokens or request bodies containing PII)
app.use((req, res, next) => {
    console.log(`Request received: ${req.method} ${req.path}`);
    next();
});

// Rate limiters
const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 min window
    max: 100, // 100 API requests per IP per 15 min (static files are not counted)
    standardHeaders: true,
    legacyHeaders: false
});

// Strict per-endpoint limits on email/booking/review POSTs. Each route gets its own
// counter so a customer retrying one form is not locked out of the others.
const makeFormLimiter = (max) => rateLimit({
    windowMs: 15 * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many submissions from this address. Please wait 15 minutes or call (571) 279-8040.' }
});
const bookingLimiter = makeFormLimiter(5);
const contactLimiter = makeFormLimiter(5);

// Bookings send an automatic email to whatever address is typed in, so also cap by
// recipient. Otherwise rotating IPs could flood a stranger's inbox from our account.
const bookingRecipientLimiter = rateLimit({
    windowMs: 24 * 60 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => !isValidEmail(req.body?.email), // rejected by the route's own validation
    keyGenerator: (req) => `email:${req.body.email.toLowerCase()}`,
    message: { error: 'Too many requests for this email address today. Please call (571) 279-8040.' }
});
const reviewLimiter = makeFormLimiter(3);

const busyTimesLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many calendar requests. Please try again shortly.' }
});

const adminLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false
});

// Serve Static Files (Frontend). Mounted before the general limiter so normal
// browsing (pages, CSS, JS, images) never counts against the API budget.
app.use(express.static(path.join(__dirname, 'public')));
app.use('/images', express.static(path.join(__dirname, 'public/images')));

// Handle Homepage Route
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use(generalLimiter);

// External service stub mode for safe local testing (never sends real email or calls Google Calendar)
const STUB_MODE = process.env.STUB_EXTERNAL_SERVICES === 'true';

// Google OAuth Setup
const { OAuth2 } = google.auth;
const oauth2Client = new OAuth2(
    process.env.CLIENT_ID,
    process.env.CLIENT_SECRET,
    process.env.REDIRECT_URI
);
if (process.env.REFRESH_TOKEN) {
    oauth2Client.setCredentials({ refresh_token: process.env.REFRESH_TOKEN });
}
const calendar = google.calendar({ version: 'v3', auth: oauth2Client });

// Nodemailer Setup
const transporter = STUB_MODE
    ? nodemailer.createTransport({ jsonTransport: true })
    : nodemailer.createTransport({
          service: 'gmail',
          auth: {
              user: process.env.EMAIL_USER,
              pass: process.env.EMAIL_PASS
          }
      });

// --- Validation & Security Helpers ---

// Accept only a single plain address (user@domain.tld). Rejects arrays/objects,
// display names, comments, quotes, angle brackets, CRLF, and list separators before
// anything reaches nodemailer's address parser.
const isValidEmail = (value) =>
    typeof value === 'string' &&
    value.length <= 254 &&
    !/[\r\n\0]/.test(value) &&
    /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(value);

const hasControlOrNewline = (value) => /[\r\n\0\x00-\x1F\x7F]/.test(value);
const hasDisallowedMultilineControl = (value) => /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(value);

const validateSingleLineString = (value, { required = true, maxLength = 200, fieldName = 'Field' } = {}) => {
    if (value === undefined || value === null || value === '') {
        if (!required) return { ok: true, value: '' };
        return { ok: false, error: `${fieldName} is required.` };
    }
    if (typeof value !== 'string') {
        return { ok: false, error: `${fieldName} must be plain text.` };
    }
    if (hasControlOrNewline(value)) {
        return { ok: false, error: `${fieldName} contains invalid characters.` };
    }
    const trimmed = value.trim();
    if (required && !trimmed) {
        return { ok: false, error: `${fieldName} is required.` };
    }
    if (trimmed.length > maxLength) {
        return { ok: false, error: `${fieldName} must be ${maxLength} characters or fewer.` };
    }
    return { ok: true, value: trimmed };
};

const validateMultiLineString = (value, { required = true, maxLength = 2000, fieldName = 'Field' } = {}) => {
    if (value === undefined || value === null || value === '') {
        if (!required) return { ok: true, value: '' };
        return { ok: false, error: `${fieldName} is required.` };
    }
    if (typeof value !== 'string') {
        return { ok: false, error: `${fieldName} must be plain text.` };
    }
    if (hasDisallowedMultilineControl(value)) {
        return { ok: false, error: `${fieldName} contains invalid control characters.` };
    }
    const trimmed = value.trim();
    if (required && !trimmed) {
        return { ok: false, error: `${fieldName} is required.` };
    }
    if (trimmed.length > maxLength) {
        return { ok: false, error: `${fieldName} must be ${maxLength} characters or fewer.` };
    }
    return { ok: true, value: trimmed };
};

// The auto-reply goes to an unverified address, so only greet with something that looks
// like a name. Links, phone numbers, or sentences would turn it into a phishing relay.
const greetingName = (name) =>
    name.length <= 40 && /^[\p{L}\p{M}'’ -]+(?:\.(?= |$)[\p{L}\p{M}'’ -]*)*$/u.test(name) && name.split(/\s+/).length <= 4
        ? name
        : 'there';

const escapeHtml = (value) =>
    String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

const isAdminTokenConfigured = () =>
    typeof process.env.ADMIN_TOKEN === 'string' && process.env.ADMIN_TOKEN.length >= 16;

// Admin links never carry ADMIN_TOKEN itself. Each link is an HMAC over
// (action, eventId, expiry) keyed by ADMIN_TOKEN, so a leaked link only works
// for that one action on that one event, and only until it expires.
const ADMIN_LINK_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const signAdminAction = (action, eventId, exp) =>
    crypto
        .createHmac('sha256', process.env.ADMIN_TOKEN)
        .update(`${action}:${eventId}:${exp}`)
        .digest('base64url');

const isValidAdminSignature = (action, eventId, exp, sig) => {
    if (!isAdminTokenConfigured()) return false;
    if (typeof sig !== 'string' || typeof exp !== 'string' || !/^\d{10,16}$/.test(exp)) return false;
    if (Number(exp) < Date.now()) return false;
    const expectedBuf = Buffer.from(signAdminAction(action, eventId, exp), 'utf8');
    const providedBuf = Buffer.from(sig, 'utf8');
    if (expectedBuf.length !== providedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
};

const buildAdminLink = (action, eventId) => {
    const exp = String(Date.now() + ADMIN_LINK_TTL_MS);
    const params = new URLSearchParams({ id: eventId, exp, sig: signAdminAction(action, eventId, exp) });
    return `https://determantechhelp.com/${action}-appointment?${params.toString()}`;
};

const isValidEventId = (value) =>
    typeof value === 'string' && /^[A-Za-z0-9_-]{5,128}$/.test(value);

const PENDING_SUMMARY_PREFIX = '[PENDING] Tech Support - ';

const renderAdminPage = (title, bodyHtml) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>${escapeHtml(title)} | Determan Tech Help</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 600px; margin: 3rem auto; padding: 1.5rem; color: #0f172a; line-height: 1.6; }
    .card { border: 1px solid #cbd5e1; border-radius: 12px; padding: 2rem; background: #ffffff; }
    button { background: #1d4ed8; color: #ffffff; border: none; border-radius: 8px; padding: 0.85rem 1.5rem; font-size: 1rem; font-weight: 600; cursor: pointer; }
    button.danger { background: #b91c1c; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(title)}</h1>
    ${bodyHtml}
  </main>
</body>
</html>`;

// --- Route to Add an Event (Now as a Request) ---
app.post('/add-event', bookingLimiter, bookingRecipientLimiter, async (req, res) => {
    try {
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
            return res.status(400).json({ error: 'Invalid request payload.' });
        }

        const nameCheck = validateSingleLineString(req.body.name, { required: true, maxLength: 100, fieldName: 'Name' });
        if (!nameCheck.ok) return res.status(400).json({ error: nameCheck.error });

        const email = req.body.email;
        if (!isValidEmail(email)) {
            return res.status(400).json({ error: 'Please enter a valid email address.' });
        }

        const dateCheck = validateSingleLineString(req.body.date, { required: true, maxLength: 64, fieldName: 'Date' });
        if (!dateCheck.ok) return res.status(400).json({ error: dateCheck.error });

        const locationCheck = validateSingleLineString(req.body.location, { required: true, maxLength: 200, fieldName: 'Location' });
        if (!locationCheck.ok) return res.status(400).json({ error: locationCheck.error });

        const problemCheck = validateMultiLineString(req.body.problem, { required: true, maxLength: 2000, fieldName: 'Service/Problem description' });
        if (!problemCheck.ok) return res.status(400).json({ error: problemCheck.error });

        const name = nameCheck.value;
        const date = dateCheck.value;
        const location = locationCheck.value;
        const problem = problemCheck.value;

        // Strictly validate date value and booking window
        const parsedDate = new Date(date);
        if (Number.isNaN(parsedDate.getTime())) {
            return res.status(400).json({ error: 'Please select a valid appointment date and time.' });
        }
        const nowMs = Date.now();
        const oneDayAgoMs = nowMs - 24 * 60 * 60 * 1000;
        const oneYearAheadMs = nowMs + 366 * 24 * 60 * 60 * 1000;
        if (parsedDate.getTime() < oneDayAgoMs || parsedDate.getTime() > oneYearAheadMs) {
            return res.status(400).json({ error: 'Please choose an appointment date within the next year.' });
        }

        // Validate that weekdays from 8 AM to 5 PM Eastern are not available (fail closed on error)
        let weekday;
        let hour;
        try {
            const parts = new Intl.DateTimeFormat('en-US', {
                timeZone: 'America/New_York',
                hour: 'numeric',
                hour12: false,
                weekday: 'short'
            }).formatToParts(parsedDate);
            weekday = parts.find((p) => p.type === 'weekday')?.value;
            hour = parseInt(parts.find((p) => p.type === 'hour')?.value, 10) % 24;
        } catch (tzErr) {
            console.warn('Timezone validation error:', tzErr.message);
            return res.status(400).json({ error: 'Invalid appointment date or time.' });
        }

        const isWeekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(weekday);
        if (isWeekday && hour >= 8 && hour < 17) {
            return res.status(400).json({
                error: 'Weekdays from 8:00 AM to 5:00 PM are unavailable. Please choose after 5:00 PM or on weekends.'
            });
        }

        // Attempt Google Calendar event creation without letting failure block emails
        let eventId = null;
        let calendarSynced = false;
        if (STUB_MODE) {
            eventId = 'stub_event_12345';
            calendarSynced = false;
        } else {
            try {
                const event = {
                    summary: `${PENDING_SUMMARY_PREFIX}${name}`,
                    description: `CUSTOMER_EMAIL: ${email}\nLocation: ${location}\nProblem: ${problem}`,
                    location,
                    start: { dateTime: parsedDate.toISOString(), timeZone: 'America/New_York' },
                    end: { dateTime: new Date(parsedDate.getTime() + 60 * 60000).toISOString(), timeZone: 'America/New_York' },
                    reminders: { useDefault: true },
                    colorId: '5' // Yellow/Orange for pending
                };

                const calResponse = await calendar.events.insert({ calendarId: 'primary', resource: event });
                eventId = calResponse.data?.id || null;
                calendarSynced = Boolean(eventId);
                console.log('Pending Event Created in Google Calendar:', eventId);
            } catch (calError) {
                console.warn('Google Calendar sync skipped/failed (OAuth issue or offline). Proceeding with email notification:', calError.message || calError);
            }
        }

        const formattedDate = parsedDate.toLocaleString('en-US', {
            timeZone: 'America/New_York',
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit'
        });

        const senderEmail = process.env.EMAIL_USER || 'noreply@determantechhelp.com';

        // 1. Send "Request Received" email to Customer
        // Note: Do not reflect arbitrary attacker-controlled free-text (problem/location) into
        // the customer auto-reply to prevent phishing-via-autoresponder abuse.
        const customerMailOptions = {
            from: `"Cole at Determan Tech Help" <${senderEmail}>`,
            to: email,
            replyTo: senderEmail,
            subject: 'Appointment Request Received - Determan Tech Help',
            text: `Hi ${greetingName(name)},\n\nI've received your appointment request for ${formattedDate} (Eastern Time).\n\nPlease note: This is an appointment request, NOT a confirmed booking yet. I will review my schedule and send you a final confirmation shortly.\n\nIf you need immediate assistance or have questions, reply directly to this email or call/text (571) 279-8040.\n\nBest,\nCole Determan\nDeterman Tech Help\nhttps://determantechhelp.com`
        };

        // 2. Owner notification. Reply-To is the customer so Cole can answer
        //    directly, so this email must never contain admin links (a reply
        //    would quote them back to the customer).
        let calendarNote;
        if (eventId && isAdminTokenConfigured()) {
            calendarNote = '\n\nConfirm or deny links were sent in a separate "ACTION" email. Do not forward that one.';
        } else if (eventId) {
            calendarNote = '\n\nCalendar Note: 1-click admin links are disabled because ADMIN_TOKEN is not configured (must be >= 16 characters). Manage this request directly in Google Calendar.';
        } else {
            calendarNote = `\n\nCalendar Note: Google Calendar sync was skipped (refresh token expired/disabled). Reply directly to this email to contact ${name}, or add manually to your calendar.`;
        }

        const ownerMailOptions = {
            from: `"Determan Tech Help Notifications" <${senderEmail}>`,
            to: senderEmail,
            replyTo: email,
            subject: `NEW APPOINTMENT REQUEST: ${name} (${formattedDate})`,
            text: `New appointment request received from website:\n\nName: ${name}\nEmail: ${email}\nRequested Time: ${formattedDate}\nLocation: ${location}\nService/Problem: ${problem}${calendarNote}`
        };

        const mailJobs = [
            transporter.sendMail(customerMailOptions),
            transporter.sendMail(ownerMailOptions)
        ];

        // 3. Separate admin-only email with signed, expiring, event-specific links.
        //    No customer Reply-To, so replying cannot leak the links.
        if (eventId && isAdminTokenConfigured()) {
            mailJobs.push(
                transporter.sendMail({
                    from: `"Determan Tech Help Notifications" <${senderEmail}>`,
                    to: senderEmail,
                    subject: `ACTION: Confirm or deny ${name} (${formattedDate})`,
                    text: `Private admin links for this request only. Do not forward or reply to the customer with this email. Links expire in 14 days.\n\nREVIEW & CONFIRM: ${buildAdminLink('confirm', eventId)}\n\nREVIEW & DENY: ${buildAdminLink('deny', eventId)}`
                })
            );
        }

        const emailResults = await Promise.allSettled(mailJobs);
        if (emailResults[2] && emailResults[2].status === 'rejected') {
            console.error('Failed to send owner action email:', emailResults[2].reason?.message || emailResults[2].reason);
        }

        if (emailResults[0].status === 'fulfilled') {
            console.log('Customer notification email sent successfully.');
        } else {
            console.error('Failed to send customer notification email:', emailResults[0].reason?.message || emailResults[0].reason);
        }

        if (emailResults[1].status === 'fulfilled') {
            console.log('Owner notification email sent successfully.');
        } else {
            console.error('Failed to send owner notification email:', emailResults[1].reason?.message || emailResults[1].reason);
        }

        res.json({
            message: 'Request submitted! Please check your email for updates.',
            calendarSynced
        });
    } catch (error) {
        console.error('Error adding event:', error);
        res.status(500).json({ error: 'Error submitting request. Please try again or call (571) 279-8040.' });
    }
});

// Helper to verify admin request and load a pending appointment
async function loadPendingAppointment(req, res, action) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (!isAdminTokenConfigured()) {
        res.status(503).send(renderAdminPage('Not Configured', '<p>Admin appointment links are disabled until a strong ADMIN_TOKEN is configured on the server.</p>'));
        return null;
    }

    const source = req.method === 'POST' ? req.body : req.query;
    const id = source?.id;
    const exp = source?.exp;
    const sig = source?.sig;

    if (!isValidEventId(id)) {
        res.status(400).send(renderAdminPage('Invalid Request', '<p>Invalid appointment identifier.</p>'));
        return null;
    }

    if (!isValidAdminSignature(action, id, exp, sig)) {
        res.status(403).send(renderAdminPage('Unauthorized', '<p>This link is invalid or has expired. Manage the request in Google Calendar instead.</p>'));
        return null;
    }

    if (STUB_MODE) {
        return {
            id,
            exp,
            sig,
            name: 'Test Customer',
            customerEmail: 'customer@example.com',
            startDateTime: new Date().toISOString()
        };
    }

    const event = await calendar.events.get({ calendarId: 'primary', eventId: id });
    const summary = event.data?.summary || '';
    if (!summary.startsWith(PENDING_SUMMARY_PREFIX)) {
        res.status(400).send(renderAdminPage('Not a Pending Appointment', '<p>This calendar event is not a pending appointment request.</p>'));
        return null;
    }

    const description = event.data?.description || '';
    const rawEmail = description.match(/^CUSTOMER_EMAIL:\s*([^\r\n]+)/)?.[1]?.trim();
    const customerEmail = isValidEmail(rawEmail) ? rawEmail : null;
    const name = summary.slice(PENDING_SUMMARY_PREFIX.length);
    const startDateTime = event.data?.start?.dateTime || event.data?.start?.date || '';

    return { id, exp, sig, name, customerEmail, startDateTime };
}

// Route to Confirm an Appointment (GET shows confirmation button; POST mutates state)
app.get('/confirm-appointment', adminLimiter, async (req, res) => {
    try {
        const appt = await loadPendingAppointment(req, res, 'confirm');
        if (!appt) return;

        const formattedTime = appt.startDateTime
            ? new Date(appt.startDateTime).toLocaleString('en-US', { timeZone: 'America/New_York' })
            : 'Scheduled time';

        res.send(
            renderAdminPage(
                'Confirm Appointment Request',
                `<p>Confirm appointment for <strong>${escapeHtml(appt.name)}</strong> on <strong>${escapeHtml(formattedTime)}</strong>?</p>
                 <form method="POST" action="/confirm-appointment">
                   <input type="hidden" name="id" value="${escapeHtml(appt.id)}"/>
                   <input type="hidden" name="exp" value="${escapeHtml(appt.exp)}"/>
                   <input type="hidden" name="sig" value="${escapeHtml(appt.sig)}"/>
                   <button type="submit">Confirm Appointment &amp; Email Customer</button>
                 </form>`
            )
        );
    } catch (error) {
        console.error('Confirm view error:', error);
        res.status(500).send(renderAdminPage('Error', '<p>Error loading appointment details.</p>'));
    }
});

app.post('/confirm-appointment', adminLimiter, async (req, res) => {
    try {
        const appt = await loadPendingAppointment(req, res, 'confirm');
        if (!appt) return;

        if (!STUB_MODE) {
            await calendar.events.patch({
                calendarId: 'primary',
                eventId: appt.id,
                resource: {
                    summary: `CONFIRMED: Tech Support - ${appt.name}`,
                    colorId: '10' // Green for confirmed
                }
            });
        }

        const formattedTime = appt.startDateTime
            ? new Date(appt.startDateTime).toLocaleString('en-US', { timeZone: 'America/New_York' })
            : 'your requested time';

        if (appt.customerEmail) {
            const senderEmail = process.env.EMAIL_USER || 'noreply@determantechhelp.com';
            const mailOptions = {
                from: senderEmail,
                to: appt.customerEmail,
                subject: 'Confirmed: Your Appointment with Determan Tech Help',
                text: `Hi ${appt.name},\n\nGreat news! Your appointment has been CONFIRMED for ${formattedTime}.\n\nSee you then!\n\nCole Determan\n(571) 279-8040`
            };
            try {
                await transporter.sendMail(mailOptions);
            } catch (mailErr) {
                console.error('Confirm email failed (calendar already updated):', mailErr.message || mailErr);
                appt.mailFailed = true;
            }
        }

        // The calendar change has already happened; report email outcome separately.
        const emailNote = !appt.customerEmail
            ? 'Calendar updated (no valid customer email found on event).'
            : appt.mailFailed
                ? `Calendar updated, but the confirmation email to ${escapeHtml(appt.customerEmail)} failed. Please contact them directly.`
                : `Confirmation email sent to ${escapeHtml(appt.customerEmail)}.`;

        res.send(renderAdminPage('Appointment Confirmed!', `<p>${emailNote}</p>`));
    } catch (error) {
        console.error('Confirm error:', error);
        res.status(500).send(renderAdminPage('Error', '<p>Error confirming appointment.</p>'));
    }
});

// Route to Deny an Appointment (GET shows confirmation button; POST mutates state)
app.get('/deny-appointment', adminLimiter, async (req, res) => {
    try {
        const appt = await loadPendingAppointment(req, res, 'deny');
        if (!appt) return;

        const formattedTime = appt.startDateTime
            ? new Date(appt.startDateTime).toLocaleString('en-US', { timeZone: 'America/New_York' })
            : 'Scheduled time';

        res.send(
            renderAdminPage(
                'Deny Appointment Request',
                `<p>Deny and remove pending appointment for <strong>${escapeHtml(appt.name)}</strong> on <strong>${escapeHtml(formattedTime)}</strong>?</p>
                 <form method="POST" action="/deny-appointment">
                   <input type="hidden" name="id" value="${escapeHtml(appt.id)}"/>
                   <input type="hidden" name="exp" value="${escapeHtml(appt.exp)}"/>
                   <input type="hidden" name="sig" value="${escapeHtml(appt.sig)}"/>
                   <button type="submit" class="danger">Deny Appointment &amp; Notify Customer</button>
                 </form>`
            )
        );
    } catch (error) {
        console.error('Deny view error:', error);
        res.status(500).send(renderAdminPage('Error', '<p>Error loading appointment details.</p>'));
    }
});

app.post('/deny-appointment', adminLimiter, async (req, res) => {
    try {
        const appt = await loadPendingAppointment(req, res, 'deny');
        if (!appt) return;

        if (!STUB_MODE) {
            await calendar.events.delete({ calendarId: 'primary', eventId: appt.id });
        }

        if (appt.customerEmail) {
            const senderEmail = process.env.EMAIL_USER || 'noreply@determantechhelp.com';
            const mailOptions = {
                from: senderEmail,
                to: appt.customerEmail,
                subject: 'Update regarding your appointment request',
                text: `Hi ${appt.name},\n\nI'm sorry, but I won't be able to make the requested time for your tech support appointment. Please feel free to book another time on the website or reply to this email to find a different slot.\n\nBest,\nCole Determan`
            };
            try {
                await transporter.sendMail(mailOptions);
            } catch (mailErr) {
                console.error('Deny email failed (event already removed):', mailErr.message || mailErr);
                appt.mailFailed = true;
            }
        }

        const denyNote = !appt.customerEmail
            ? 'The event has been removed (no valid customer email found on event).'
            : appt.mailFailed
                ? `The event has been removed, but the email to ${escapeHtml(appt.customerEmail)} failed. Please contact them directly.`
                : 'The event has been removed and the customer notified.';
        res.send(renderAdminPage('Appointment Denied', `<p>${denyNote}</p>`));
    } catch (error) {
        console.error('Deny error:', error);
        res.status(500).send(renderAdminPage('Error', '<p>Error denying appointment.</p>'));
    }
});

// Route to Fetch Busy Times
app.get('/get-busy-times', busyTimesLimiter, async (req, res) => {
    if (STUB_MODE) {
        return res.json([]);
    }
    try {
        const events = await calendar.events.list({
            calendarId: 'primary',
            timeMin: new Date().toISOString(),
            maxResults: 50,
            singleEvents: true,
            orderBy: 'startTime'
        });

        const busyTimes = (events.data.items || []).map((event) => ({
            title: 'Busy',
            start: event.start.dateTime || event.start.date,
            end: event.end.dateTime || event.end.date,
            backgroundColor: '#ff0000',
            borderColor: '#ff0000',
            display: 'background'
        }));

        res.json(busyTimes);
    } catch (error) {
        console.warn('Google Calendar get-busy-times unavailable (using defaults):', error.message || error);
        res.json([]);
    }
});

const REVIEWS_FILE = process.env.REVIEWS_FILE || path.join(__dirname, 'reviews.json');
const PUBLIC_REVIEWS_FILE = process.env.REVIEWS_FILE ? null : path.join(__dirname, 'public', 'reviews.json');
const MAX_REVIEWS = 500;
let reviewWriteQueue = Promise.resolve();

// Route to Fetch Reviews
app.get('/get-reviews', (req, res) => {
    fs.readFile(REVIEWS_FILE, 'utf8', (err, data) => {
        if (err) {
            console.error('Error reading reviews:', err);
            return res.status(500).json({ error: 'Failed to load reviews' });
        }
        try {
            const parsed = JSON.parse(data);
            return res.json(Array.isArray(parsed) ? parsed : []);
        } catch (parseErr) {
            console.error('Error parsing reviews JSON:', parseErr);
            return res.status(500).json({ error: 'Failed to load reviews' });
        }
    });
});

// Route to Add a Review (validated, bounded, and serialized against race conditions)
app.post('/add-review', reviewLimiter, (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        return res.status(400).json({ error: 'Invalid request payload.' });
    }

    const nameCheck = validateSingleLineString(req.body.name, { required: true, maxLength: 80, fieldName: 'Name' });
    if (!nameCheck.ok) return res.status(400).json({ error: nameCheck.error });

    const textCheck = validateMultiLineString(req.body.text, { required: true, maxLength: 1000, fieldName: 'Review text' });
    if (!textCheck.ok) return res.status(400).json({ error: textCheck.error });

    const newReview = { name: nameCheck.value, text: textCheck.value };

    reviewWriteQueue = reviewWriteQueue
        .then(async () => {
            const raw = await fs.promises.readFile(REVIEWS_FILE, 'utf8');
            const reviews = JSON.parse(raw);
            if (!Array.isArray(reviews)) {
                throw new Error('Reviews store is corrupted');
            }
            if (reviews.length >= MAX_REVIEWS) {
                return res.status(429).json({ error: 'Review storage limit reached. Please contact Cole directly.' });
            }
            reviews.push(newReview);
            const serialized = JSON.stringify(reviews, null, 2);
            await fs.promises.writeFile(REVIEWS_FILE, serialized, 'utf8');
            if (PUBLIC_REVIEWS_FILE) {
                await fs.promises.writeFile(PUBLIC_REVIEWS_FILE, serialized, 'utf8').catch(() => {});
            }
            return res.json({ message: 'Review added!', review: newReview });
        })
        .catch((err) => {
            console.error('Error saving review:', err);
            if (!res.headersSent) {
                res.status(500).json({ error: 'Failed to save review' });
            }
        });
});

// Route to Handle Contact Form
app.post('/contact', contactLimiter, async (req, res) => {
    try {
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
            return res.status(400).json({ error: 'Invalid request payload.' });
        }

        const nameCheck = validateSingleLineString(req.body.name, { required: true, maxLength: 100, fieldName: 'Name' });
        if (!nameCheck.ok) return res.status(400).json({ error: nameCheck.error });

        const email = req.body.email;
        if (!isValidEmail(email)) {
            return res.status(400).json({ error: 'Please enter a valid email address.' });
        }

        const subjectCheck = validateSingleLineString(req.body.subject, { required: false, maxLength: 150, fieldName: 'Subject' });
        if (!subjectCheck.ok) return res.status(400).json({ error: subjectCheck.error });

        const messageCheck = validateMultiLineString(req.body.message, { required: true, maxLength: 2000, fieldName: 'Message' });
        if (!messageCheck.ok) return res.status(400).json({ error: messageCheck.error });

        const senderEmail = process.env.EMAIL_USER || 'noreply@determantechhelp.com';
        const mailOptions = {
            from: senderEmail,
            to: senderEmail,
            replyTo: email,
            subject: `New Contact Form Message: ${subjectCheck.value || 'No Subject'}`,
            text: `Name: ${nameCheck.value}\nEmail: ${email}\n\nMessage:\n${messageCheck.value}`
        };

        await transporter.sendMail(mailOptions);
        console.log('Contact email sent successfully.');
        res.json({ message: 'Your message has been sent successfully!' });
    } catch (error) {
        console.error('Contact route error:', error);
        res.status(500).json({ error: 'Failed to send message.' });
    }
});

// Global error handler (prevents stack trace and internal path leaks)
app.use((err, req, res, next) => {
    if (err?.type === 'entity.too.large') {
        return res.status(413).json({ error: 'Request payload is too large.' });
    }
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
        return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    console.error('Unhandled server error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
});

// Start Server
const PORT = Number(process.env.TEST_PORT) || 5001;
// Loopback only: Caddy is the sole way in. If port 5001 were reachable directly, a client
// could forge X-Forwarded-For and dodge every rate limit.
const BIND_HOST = process.env.BIND_HOST || '127.0.0.1';
app.listen(PORT, BIND_HOST, () => console.log(`Server running on ${BIND_HOST}:${PORT}`));
