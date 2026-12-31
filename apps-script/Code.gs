/**
 * Wild Honey Spa — Complete Single-File Google Apps Script Backend (Code.gs)
 *
 * EVERYTHING IN ONE FILE:
 * - GET  ?action=init                               -> Branding, staff, services, waiver fields
 * - GET  ?action=slots&staffId=&serviceId=&date=    -> Live open appointment slots
 * - POST { action: "book", ... }                    -> Create booking + Google Calendar event + confirmation email
 * - POST { action: "submitWaiver", ... }            -> Save signed booking waiver + PNG signature to Drive
 * - POST { action: "submitIntake", ... }            -> Save standalone New Client Intake + PNG signature to Drive
 * - POST { action: "cancel", ... }                  -> Self-cancel booking (token or email verified) + remove Calendar event
 * - setupWildHoneySpa()                             -> One-click sheet setup (all 78 Wild Honey Spa services + Carrie & Amber)
 *
 * EMAIL UPDATE FOR AN EXISTING SITE:
 * Replace Code.gs only. Run checkEmailSetup once, then deploy a new version.
 * Do NOT rerun setupWildHoneySpa on an existing installation. It resets the menu and schedules.
 *
 * FIRST INSTALL ONLY:
 * 1. Open your Google Sheet -> Extensions -> Apps Script.
 * 2. Replace the entire contents of Code.gs with this file and press Ctrl+S / Cmd+S.
 * 3. Select `setupWildHoneySpa` in the top toolbar and click Run (grant Sheets, Calendar, Drive, Mail permissions).
 * 4. Optional: In the `Staff` sheet, paste Carrie/Amber's Google Calendar IDs (or leave blank to use your default calendar).
 *    In the `Config` sheet, paste your Google Calendar embed URL in `adminCalendarEmbedUrl` if not already set.
 * 5. Click Deploy -> Manage deployments -> Edit (pencil icon) -> Version: New version -> Deploy.
 *    (Keeping the same deployment preserves your existing /exec URL!)
 */

const SIGNATURE_FOLDER_NAME = 'Wild Honey Spa Signatures';
const MAX_SIGNATURE_DATA_URL_LENGTH = 1500000; // ~1.1 MB PNG cap

// ============================================================================
// WEB APP ENTRY POINTS
// ============================================================================

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = String(params.action || 'init').trim();

    if (action === 'init') {
      return jsonResponse_({ ok: true, data: handleInit_() });
    }
    if (action === 'slots') {
      return jsonResponse_({ ok: true, data: handleSlots_(params) });
    }
    return jsonResponse_({ ok: false, error: 'Unknown GET action: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: formatError_(err) });
  }
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || '';
    if (!raw) {
      return jsonResponse_({ ok: false, error: 'Empty request body.' });
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch (parseErr) {
      return jsonResponse_({ ok: false, error: 'Invalid JSON payload.' });
    }

    const action = String((body && body.action) || '').trim();
    switch (action) {
      case 'book':
        return jsonResponse_({ ok: true, data: handleBook_(body) });
      case 'submitWaiver':
        return jsonResponse_({ ok: true, data: handleSubmitWaiver_(body) });
      case 'submitIntake':
        return jsonResponse_({ ok: true, data: handleSubmitIntake_(body) });
      case 'cancel':
        return jsonResponse_({ ok: true, data: handleCancel_(body) });
      default:
        return jsonResponse_({ ok: false, error: 'Unknown POST action: ' + action });
    }
  } catch (err) {
    return jsonResponse_({ ok: false, error: formatError_(err) });
  }
}

function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function formatError_(err) {
  if (!err) return 'Unexpected server error.';
  return String(err.message || err).slice(0, 300);
}

// ============================================================================
// 1. INIT — Config, Staff, Services, WaiverFields
// ============================================================================

function handleInit_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const config = readConfig_(ss);
  const staff = readStaff_(ss)
    .filter(function (s) { return s.active; })
    .map(function (s) {
      return {
        staffId: s.staffId,
        name: s.name,
        scheduleMode: s.scheduleMode,
      };
    });

  const services = readServices_(ss)
    .filter(function (sv) { return sv.active; })
    .map(function (sv) {
      return {
        serviceId: sv.serviceId,
        name: sv.name,
        durationMins: sv.durationMins,
        bufferMins: sv.bufferMins,
        price: sv.price,
        requiresWaiver: sv.requiresWaiver,
        staffIds: sv.staffIds,
      };
    });

  const waiverFields = readWaiverFields_(ss);

  return {
    config: config,
    staff: staff,
    services: services,
    waiverFields: waiverFields,
  };
}

// ============================================================================
// 2. SLOTS — Live Availability Calculation
// ============================================================================

function handleSlots_(params) {
  const staffId = String(params.staffId || '').trim();
  const serviceId = String(params.serviceId || '').trim();
  const dateStr = String(params.date || '').trim();

  if (!staffId || !serviceId || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new Error('staffId, serviceId, and date (YYYY-MM-DD) are required.');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const config = readConfig_(ss);
  const staffList = readStaff_(ss).filter(function (s) { return s.active; });
  const serviceList = readServices_(ss).filter(function (sv) { return sv.active; });

  const staff = staffList.find(function (s) { return s.staffId === staffId; });
  const service = serviceList.find(function (sv) { return sv.serviceId === serviceId; });

  if (!staff) throw new Error('Selected staff member was not found.');
  if (!service) throw new Error('Selected service was not found.');
  if (service.staffIds.length && service.staffIds.indexOf(staffId) === -1) {
    throw new Error(staff.name + ' does not offer ' + service.name + '.');
  }

  const slots = computeAvailableSlots_(ss, config, staff, service, dateStr);
  return {
    date: dateStr,
    timezone: config.timezone,
    slots: slots,
  };
}

function computeAvailableSlots_(ss, config, staff, service, dateStr) {
  const tz = config.timezone || 'America/Indiana/Indianapolis';
  const leadHours = Math.max(0, Number(config.leadTimeHours) || 0);
  const maxDaysAhead = Math.max(1, Number(config.maxDaysAhead) || 60);
  const stepMins = Math.max(5, Number(config.slotIntervalMins) || 30);
  const durationMins = Math.max(5, Number(service.durationMins) || 30);
  const bufferMins = Math.max(0, Number(service.bufferMins) || 0);
  const blockMs = (durationMins + bufferMins) * 60000;
  const durationMs = durationMins * 60000;

  const now = new Date();
  const minStartMs = now.getTime() + leadHours * 3600000;

  const todayKey = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const maxDate = new Date(now.getTime() + maxDaysAhead * 86400000);
  const maxKey = Utilities.formatDate(maxDate, tz, 'yyyy-MM-dd');
  if (dateStr < todayKey || dateStr > maxKey) {
    return [];
  }

  const dayStart = zonedDateTime_(dateStr, 0, 0, tz);
  const dayEnd = zonedDateTime_(dateStr, 23, 59, tz);
  const dayOfWeek = Number(Utilities.formatDate(zonedDateTime_(dateStr, 12, 0, tz), tz, 'u')) % 7; // 0=Sun..6=Sat

  const calendar = getStaffCalendar_(staff);
  const calendarEvents = calendar ? calendar.getEvents(dayStart, dayEnd) : [];

  // Determine open working windows for the requested day
  let openWindows = [];
  const busyIntervals = [];

  if (staff.scheduleMode === 'OPEN_EVENT' && calendar) {
    for (let i = 0; i < calendarEvents.length; i++) {
      const ev = calendarEvents[i];
      const title = String(ev.getTitle() || '').trim();
      const sMs = ev.getStartTime().getTime();
      const eMs = ev.getEndTime().getTime();
      if (/^open\b/i.test(title) || /\bopen\s*slot\b/i.test(title)) {
        openWindows.push({ startMs: sMs, endMs: eMs });
      } else if (!ev.isAllDayEvent()) {
        busyIntervals.push({ startMs: sMs, endMs: eMs });
      }
    }
    // If no OPEN events exist on the calendar yet, fall back to StaffHours rows if configured
    if (!openWindows.length) {
      openWindows = getStaffHoursWindows_(ss, staff.staffId, dayOfWeek, dateStr, tz);
    }
  } else {
    openWindows = getStaffHoursWindows_(ss, staff.staffId, dayOfWeek, dateStr, tz);
    for (let i = 0; i < calendarEvents.length; i++) {
      const ev = calendarEvents[i];
      if (!ev.isAllDayEvent()) {
        busyIntervals.push({
          startMs: ev.getStartTime().getTime(),
          endMs: ev.getEndTime().getTime(),
        });
      }
    }
  }

  if (!openWindows.length) return [];

  // Also add active bookings from the Bookings sheet as busy intervals (including buffer)
  const sheetBookings = readActiveBookingsForStaffOnDate_(ss, staff.staffId, dayStart.getTime(), dayEnd.getTime());
  for (let i = 0; i < sheetBookings.length; i++) {
    busyIntervals.push(sheetBookings[i]);
  }

  const slots = [];
  const seenStarts = {};

  for (let w = 0; w < openWindows.length; w++) {
    const win = openWindows[w];
    let cursorMs = win.startMs;

    while (cursorMs + durationMs <= win.endMs) {
      const candidateEndMs = cursorMs + durationMs;
      const candidateBlockEndMs = cursorMs + blockMs;

      if (cursorMs >= minStartMs && !seenStarts[cursorMs]) {
        const overlapsBusy = busyIntervals.some(function (b) {
          return cursorMs < b.endMs && candidateBlockEndMs > b.startMs;
        });

        if (!overlapsBusy) {
          seenStarts[cursorMs] = true;
          const startDate = new Date(cursorMs);
          const endDate = new Date(candidateEndMs);
          slots.push({
            startIso: startDate.toISOString(),
            endIso: endDate.toISOString(),
            label: Utilities.formatDate(startDate, tz, 'h:mm a'),
          });
        }
      }
      cursorMs += stepMins * 60000;
    }
  }

  slots.sort(function (a, b) {
    return a.startIso.localeCompare(b.startIso);
  });
  return slots;
}

// ============================================================================
// 3. BOOK — Create Booking (Locked against Double-Booking)
// ============================================================================

function handleBook_(body) {
  const staffId = String(body.staffId || '').trim();
  const serviceId = String(body.serviceId || '').trim();
  const startIso = String(body.startIso || '').trim();
  const clientName = String(body.clientName || '').trim();
  const clientEmail = String(body.clientEmail || '').trim();
  const clientPhone = String(body.clientPhone || '').trim();

  if (!staffId || !serviceId || !startIso) {
    throw new Error('Staff, service, and appointment time are required.');
  }
  if (clientName.length < 2 || !isValidEmail_(clientEmail) || clientPhone.replace(/\D/g, '').length < 7) {
    throw new Error('Please provide a valid full name, email address, and phone number.');
  }

  const startDate = new Date(startIso);
  if (isNaN(startDate.getTime())) {
    throw new Error('Invalid appointment start time.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const config = readConfig_(ss);
    const tz = config.timezone || 'America/Indiana/Indianapolis';
    const staff = readStaff_(ss).find(function (s) { return s.active && s.staffId === staffId; });
    const service = readServices_(ss).find(function (sv) { return sv.active && sv.serviceId === serviceId; });

    if (!staff) throw new Error('Selected staff member is no longer available.');
    if (!service) throw new Error('Selected service is no longer available.');
    if (service.staffIds.length && service.staffIds.indexOf(staffId) === -1) {
      throw new Error(staff.name + ' does not offer ' + service.name + '.');
    }

    // Re-verify slot is still open inside the lock
    const dateStr = Utilities.formatDate(startDate, tz, 'yyyy-MM-dd');
    const availableSlots = computeAvailableSlots_(ss, config, staff, service, dateStr);
    const matchedSlot = availableSlots.find(function (sl) {
      return Math.abs(new Date(sl.startIso).getTime() - startDate.getTime()) < 60000;
    });
    if (!matchedSlot) {
      throw new Error('Sorry, that time was just booked. Please pick another available slot.');
    }

    const endDate = new Date(startDate.getTime() + service.durationMins * 60000);
    const bookingId = 'WH-' + Utilities.getUuid().slice(0, 6).toUpperCase();
    const cancelToken = 'CN-' + Utilities.getUuid().replace(/-/g, '').slice(0, 12).toUpperCase();
    const createdAtIso = new Date().toISOString();

    // Create Google Calendar event
    let calendarEventId = '';
    const calendar = getStaffCalendar_(staff);
    if (calendar) {
      try {
        const eventTitle = service.name + ' — ' + clientName + ' (' + bookingId + ')';
        const eventDesc = [
          'Booking ID: ' + bookingId,
          'Service: ' + service.name + ' (' + service.durationMins + ' min · $' + service.price + ')',
          'Esthetician: ' + staff.name,
          'Client: ' + clientName,
          'Email: ' + clientEmail,
          'Phone: ' + clientPhone,
          'Waiver required: ' + (service.requiresWaiver ? 'Yes' : 'No'),
        ].join('\n');
        const ev = calendar.createEvent(eventTitle, startDate, endDate, {
          description: eventDesc,
          location: '616 S Randolph St, Garrett, IN 46738',
        });
        calendarEventId = ev.getId();
      } catch (calErr) {
        Logger.log('Calendar createEvent warning: ' + calErr);
      }
    }

    const bookingsSheet = ensureBookingsSheet_(ss);
    bookingsSheet.appendRow([
      bookingId,
      createdAtIso,
      'CONFIRMED',
      staff.staffId,
      staff.name,
      service.serviceId,
      service.name,
      service.durationMins,
      service.bufferMins,
      service.price,
      startDate.toISOString(),
      endDate.toISOString(),
      sanitizeCell_(clientName),
      sanitizeCell_(clientEmail),
      sanitizeCell_(clientPhone),
      service.requiresWaiver,
      false, // waiverSigned
      cancelToken,
      calendarEventId,
      '', // cancelledAtIso
      '', // cancelReason
    ]);

    SpreadsheetApp.flush();
    const emailSent = sendClientReceipt_('book', {
      bookingId: bookingId,
      cancelToken: cancelToken,
      clientName: clientName,
      clientEmail: clientEmail,
      serviceName: service.name,
      staffName: staff.name,
      price: service.price,
      durationMins: service.durationMins,
      startDate: startDate,
      waiverRequired: service.requiresWaiver,
    });

    return {
      bookingId: bookingId,
      cancelToken: cancelToken,
      waiverRequired: Boolean(service.requiresWaiver),
      startIso: startDate.toISOString(),
      endIso: endDate.toISOString(),
      serviceName: service.name,
      staffName: staff.name,
      calendarEventId: calendarEventId,
      emailSent: emailSent,
    };
  } finally {
    lock.releaseLock();
  }
}

// ============================================================================
// 4. SUBMIT WAIVER — Booking-Attached Digital Waiver
// ============================================================================

function handleSubmitWaiver_(body) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    return saveBookingWaiver_(body);
  } finally {
    lock.releaseLock();
  }
}

function saveBookingWaiver_(body) {
  const bookingId = String(body.bookingId || '').trim();
  const signerName = String(body.signerName || '').trim();
  const signatureDataUrl = String(body.signatureDataUrl || '');
  const answers = body.answers && typeof body.answers === 'object' ? body.answers : {};

  if (!bookingId) throw new Error('bookingId is required.');
  if (signerName.length < 2) throw new Error('Typed full legal name is required.');
  validateSignatureDataUrl_(signatureDataUrl);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const waiverFields = readWaiverFields_(ss);
  for (let i = 0; i < waiverFields.length; i++) {
    const f = waiverFields[i];
    if (!f.required) continue;
    const val = answers[f.title];
    if (f.type === 'CHECKBOX' && val !== true) {
      throw new Error('Please check "' + f.title + '" before submitting.');
    }
    if (f.type === 'YES_NO' && val !== 'YES' && val !== 'NO') {
      throw new Error('Please answer Yes or No for "' + f.title + '".');
    }
    if (f.type === 'TEXT' && !String(val || '').trim()) {
      throw new Error('Please complete "' + f.title + '".');
    }
  }

  const booking = waiverBooking_(ss, bookingId);
  const waiverId = 'WV-' + Utilities.getUuid().slice(0, 8).toUpperCase();
  const signedAtIso = new Date().toISOString();
  const signatureFileUrl = saveSignatureToDrive_(signatureDataUrl, waiverId + '-' + bookingId + '-' + signerName);

  const waiversSheet = ensureWaiversSheet_(ss);
  waiversSheet.appendRow([
    waiverId,
    signedAtIso,
    sanitizeCell_(bookingId),
    sanitizeCell_(signerName),
    sanitizeCell_(JSON.stringify(answers)),
    signatureFileUrl,
  ]);

  booking.signedCell.setValue(true);
  SpreadsheetApp.flush();
  const emailSent = sendClientReceipt_('waiver', {
    bookingId: booking.bookingId, clientEmail: booking.clientEmail, clientName: booking.clientName,
    waiverId: waiverId, signedAtIso: signedAtIso,
  });

  return {
    waiverId: waiverId,
    bookingId: bookingId,
    signedAtIso: signedAtIso,
    emailSent: emailSent,
    signatureFileUrl: signatureFileUrl,
  };
}

// ============================================================================
// 5. SUBMIT INTAKE — Standalone New Client Skincare Intake Form
// ============================================================================

function handleSubmitIntake_(body) {
  const clientName = String(body.clientName || '').trim();
  const clientEmail = String(body.clientEmail || '').trim();
  const clientPhone = String(body.clientPhone || '').trim();
  const dateOfBirth = String(body.dateOfBirth || '').trim();
  const emergencyContactName = String(body.emergencyContactName || '').trim();
  const emergencyContactPhone = String(body.emergencyContactPhone || '').trim();
  const skinType = String(body.skinType || '').trim();
  const signerName = String(body.signerName || '').trim();
  const signatureDataUrl = String(body.signatureDataUrl || '');

  if (clientName.length < 2 || !isValidEmail_(clientEmail) || clientPhone.replace(/\D/g, '').length < 7) {
    throw new Error('Valid client name, email, and phone are required.');
  }
  if (!dateOfBirth || !emergencyContactName || !emergencyContactPhone) {
    throw new Error('Date of birth and emergency contact information are required.');
  }
  if (!skinType) {
    throw new Error('Primary skin type is required.');
  }
  if (body.consentConfirmed !== true || body.policyConfirmed !== true) {
    throw new Error('Treatment consent and cancellation policy acknowledgement are required.');
  }
  if (signerName.length < 2) {
    throw new Error('Typed full legal name is required.');
  }
  validateSignatureDataUrl_(signatureDataUrl);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ensureClientIntakesSheet_(ss);
  const intakeId = 'IN-' + Utilities.getUuid().slice(0, 8).toUpperCase();
  const submittedAtIso = new Date().toISOString();
  const signatureFileUrl = saveSignatureToDrive_(signatureDataUrl, intakeId + '-' + clientName);

  const skinConcerns = Array.isArray(body.skinConcerns)
    ? body.skinConcerns.map(String).join(', ')
    : String(body.skinConcerns || '');

  sheet.appendRow([
    intakeId,
    submittedAtIso,
    sanitizeCell_(String(body.bookingId || '').trim()),
    sanitizeCell_(clientName),
    sanitizeCell_(clientEmail),
    sanitizeCell_(clientPhone),
    sanitizeCell_(dateOfBirth),
    sanitizeCell_(emergencyContactName),
    sanitizeCell_(emergencyContactPhone),
    sanitizeCell_(skinType),
    sanitizeCell_(skinConcerns),
    sanitizeCell_(String(body.currentRoutine || '').trim()),
    sanitizeCell_(String(body.allergies || '').trim()),
    sanitizeCell_(String(body.medications || '').trim()),
    sanitizeCell_(String(body.recentActives || '').trim()),
    sanitizeCell_(String(body.pregnantOrNursing || '').trim()),
    sanitizeCell_(String(body.recentProcedures || '').trim()),
    sanitizeCell_(String(body.medicalContraindications || '').trim()),
    sanitizeCell_(String(body.clinicalNotes || '').trim()),
    true,
    true,
    sanitizeCell_(signerName),
    signatureFileUrl,
  ]);

  SpreadsheetApp.flush();
  const emailSent = sendClientReceipt_('intake', {
    intakeId: intakeId, submittedAtIso: submittedAtIso, clientEmail: clientEmail, clientName: clientName,
  });
  return {
    intakeId: intakeId,
    emailSent: emailSent,
    submittedAtIso: submittedAtIso,
    clientName: clientName,
    signatureFileUrl: signatureFileUrl,
  };
}

// ============================================================================
// 6. CANCEL — Self-Cancellation (Verified by Token or Client Email)
// ============================================================================

function handleCancel_(body) {
  const bookingId = String(body.bookingId || '').trim();
  const providedToken = String(body.cancelToken || body.token || '').trim();
  const providedEmail = String(body.clientEmail || body.email || '').trim().toLowerCase();
  const reason = String(body.reason || '').trim().slice(0, 400);

  if (!bookingId) {
    throw new Error('Booking confirmation ID is required.');
  }
  if (!providedToken && !providedEmail) {
    throw new Error('Please provide your confirmation email or cancellation token.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ensureBookingsSheet_(ss);
    const values = sheet.getDataRange().getValues();
    if (values.length < 2) {
      throw new Error('Booking not found.');
    }

    const headers = values[0].map(function (h) { return String(h).trim(); });
    const col = indexHeaders_(headers);

    let matchRowIdx = -1;
    let row = null;
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][col.bookingId] || '').trim().toLowerCase() === bookingId.toLowerCase()) {
        matchRowIdx = i + 1; // 1-indexed sheet row
        row = values[i];
        break;
      }
    }

    if (!row) {
      throw new Error('We could not find booking ' + bookingId + '. Please check your confirmation ID.');
    }

    const currentStatus = String(row[col.status] || '').trim().toUpperCase();
    if (currentStatus === 'CANCELLED') {
      throw new Error('Booking ' + bookingId + ' has already been cancelled.');
    }

    const storedToken = String(row[col.cancelToken] || '').trim();
    const storedEmail = String(row[col.clientEmail] || '').trim().toLowerCase();
    const tokenOk = providedToken && storedToken && safeEqual_(providedToken, storedToken);
    const emailOk = providedEmail && storedEmail && providedEmail === storedEmail;

    if (!tokenOk && !emailOk) {
      throw new Error('Email or cancellation token did not match booking ' + bookingId + '.');
    }

    // Delete Google Calendar event if present
    const calendarEventId = String(row[col.calendarEventId] || '').trim();
    const staffId = String(row[col.staffId] || '').trim();
    if (calendarEventId) {
      try {
        const staff = readStaff_(ss).find(function (s) { return s.staffId === staffId; });
        const calendar = staff ? getStaffCalendar_(staff) : CalendarApp.getDefaultCalendar();
        if (calendar) {
          const ev = calendar.getEventById(calendarEventId);
          if (ev) ev.deleteEvent();
        }
      } catch (calErr) {
        Logger.log('Calendar deleteEvent warning: ' + calErr);
      }
    }

    const cancelledAtIso = new Date().toISOString();
    sheet.getRange(matchRowIdx, col.status + 1).setValue('CANCELLED');
    if (col.cancelledAtIso !== undefined) {
      sheet.getRange(matchRowIdx, col.cancelledAtIso + 1).setValue(cancelledAtIso);
    }
    if (col.cancelReason !== undefined) {
      sheet.getRange(matchRowIdx, col.cancelReason + 1).setValue(sanitizeCell_(reason));
    }

    SpreadsheetApp.flush();
    const emailSent = sendClientReceipt_('cancel', {
      bookingId: row[col.bookingId], clientEmail: row[col.clientEmail], clientName: row[col.clientName],
      startDate: new Date(row[col.startIso]), serviceName: row[col.serviceName], staffName: row[col.staffName],
    });
    return {
      emailSent: emailSent,
      bookingId: String(row[col.bookingId] || bookingId),
      status: 'CANCELLED',
      cancelledAtIso: cancelledAtIso,
    };
  } finally {
    lock.releaseLock();
  }
}

// ============================================================================
// 7. ONE-CLICK WILD HONEY SPA SETUP — Run Once from Apps Script Editor
// ============================================================================

function setupWildHoneySpa() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const existingEmbedUrl = readExistingConfigValue_(ss, 'adminCalendarEmbedUrl') || '';
  const existingStaffCals = readExistingStaffCalendarMap_(ss);

  // 1. Config sheet
  const configRows = [
    ['key', 'value'],
    ['businessName', 'Wild Honey Spa'],
    ['logoUrl', 'assets/logo-1.png'],
    ['primaryColor', '#895120'],
    ['timezone', 'America/Indiana/Indianapolis'],
    ['leadTimeHours', 2],
    ['maxDaysAhead', 60],
    ['slotIntervalMins', 30],
    ['adminCalendarEmbedUrl', existingEmbedUrl],
  ];
  writeSheetRows_(ss, 'Config', configRows);

  // 2. Staff sheet (preserves any existing Google Calendar IDs you entered)
  const staffRows = [
    ['staffId', 'name', 'scheduleMode', 'calendarId', 'active'],
    ['S1', 'Carrie Mills', 'FIXED', existingStaffCals.S1 || '', true],
    ['S2', 'Amber Fultz', 'OPEN_EVENT', existingStaffCals.S2 || '', true],
  ];
  writeSheetRows_(ss, 'Staff', staffRows);

  // 3. StaffHours sheet (default Tue-Sat 9:00 AM - 5:00 PM; edit anytime in Google Sheets)
  // dayOfWeek: 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
  const hoursRows = [
    ['staffId', 'dayOfWeek', 'startTime', 'endTime', 'active'],
    ['S1', 2, '09:00', '17:00', true],
    ['S1', 3, '09:00', '17:00', true],
    ['S1', 4, '09:00', '18:00', true],
    ['S1', 5, '09:00', '17:00', true],
    ['S1', 6, '09:00', '14:00', true],
    ['S2', 2, '09:00', '17:00', true],
    ['S2', 3, '09:00', '17:00', true],
    ['S2', 4, '09:00', '18:00', true],
    ['S2', 5, '09:00', '17:00', true],
    ['S2', 6, '09:00', '14:00', true],
  ];
  writeSheetRows_(ss, 'StaffHours', hoursRows);

  // 4. Services sheet — All 78 Wild Honey Spa services & prices from index.html
  const serviceRows = [
    ['serviceId', 'name', 'durationMins', 'bufferMins', 'price', 'requiresWaiver', 'staffIds', 'active'],
    // Consultations
    ['SV01', 'Skincare Consult', 30, 10, 15, false, 'S1,S2', true],
    // Signature Facials
    ['SV02', 'Wild Honey Facial', 90, 15, 185, true, 'S1', true],
    ['SV03', 'Vita Glow Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV04', 'Champagne Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV05', 'Hydrating Lactic Acid Peel Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV06', 'Firming Peptide Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV07', 'CBD Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV08', 'Back Facial', 60, 15, 135, true, 'S1,S2', true],
    ['SV09', 'Custom Facial', 60, 15, 105, true, 'S1,S2', true],
    ['SV10', 'Male Facial', 60, 15, 105, true, 'S1,S2', true],
    ['SV11', 'Acne Facial', 60, 15, 105, true, 'S1,S2', true],
    ['SV12', 'Teen Facial (Ages 13-19)', 50, 15, 105, true, 'S1,S2', true],
    ['SV13', 'Fire & Ice Facial', 60, 15, 105, true, 'S1,S2', true],
    ['SV14', 'Kid Facial (12 & under)', 30, 10, 75, true, 'S1,S2', true],
    ['SV15', 'Custom Facial and 30 Minute Massage Combo', 90, 15, 140, true, 'S1', true],
    ['SV16', 'Custom Lymphatic Drainage Facial', 75, 15, 150, true, 'S1', true],
    // Dermaplaning
    ['SV17', 'Dermaplane', 30, 10, 60, true, 'S1,S2', true],
    ['SV18', 'Dermaplane Facial', 60, 15, 105, true, 'S1,S2', true],
    ['SV19', 'Dermaplane & Signature Facial', 75, 15, 185, true, 'S1,S2', true],
    // HydroJelly Masks
    ['SV20', 'HydroJelly Mask Dermaplane Facial', 60, 15, 125, true, 'S1,S2', true],
    ['SV21', 'HydroJelly Mask Microdermabrasion Facial', 60, 15, 125, true, 'S1,S2', true],
    ['SV22', 'HydroJelly Mask Custom Facial', 60, 15, 125, true, 'S1,S2', true],
    // Microdermabrasion
    ['SV23', 'Microdermabrasion Facial', 60, 15, 105, true, 'S1', true],
    ['SV24', 'Microderm & Chemical Peel', 60, 15, 160, true, 'S1', true],
    // Microneedling
    ['SV25', 'Microneedle Consult', 30, 10, 15, false, 'S1', true],
    ['SV26', 'Face Microneedle', 75, 15, 175, true, 'S1', true],
    ['SV27', 'Face & Neck Microneedle', 90, 15, 225, true, 'S1', true],
    ['SV28', 'Chest Microneedle', 75, 15, 225, true, 'S1', true],
    ['SV29', 'Stomach Microneedle', 90, 15, 275, true, 'S1', true],
    ['SV30', 'Face, Neck & Chest Microneedle', 105, 15, 375, true, 'S1', true],
    // Skin Classic
    ['SV31', 'Thread Vein (Face Only)', 45, 15, 150, true, 'S1', true],
    ['SV32', 'Milia Removal', 45, 15, 150, true, 'S1', true],
    ['SV33', 'Age Spot Treatment', 45, 15, 150, true, 'S1', true],
    ['SV34', 'Broken Capillaries Treatment', 45, 15, 150, true, 'S1', true],
    ['SV35', 'Hyperplasia Treatment (sebaceous hyperplasia)', 45, 15, 150, true, 'S1', true],
    ['SV36', 'Skin Tag Removal', 45, 15, 150, true, 'S1', true],
    ['SV37', 'Hyperpigmentation Treatment', 45, 15, 150, true, 'S1', true],
    ['SV38', 'Cherry Angioma Removal', 45, 15, 150, true, 'S1', true],
    // Lashes & Brows
    ['SV39', 'Eyebrow Tint', 20, 10, 25, false, 'S1,S2', true],
    ['SV40', 'Lash Tint', 25, 10, 25, true, 'S1,S2', true],
    ['SV41', 'Brow Lamination', 45, 10, 75, true, 'S1,S2', true],
    // Waxing
    ['SV42', 'Full Leg Wax', 60, 10, 99, true, 'S1,S2', true],
    ['SV43', 'Brazilian Wax', 45, 10, 74, true, 'S1,S2', true],
    ['SV44', 'Back Wax (Full)', 45, 10, 75, true, 'S1,S2', true],
    ['SV45', 'Chest Wax (Full)', 45, 10, 75, true, 'S1,S2', true],
    ['SV46', 'Extended Bikini Wax', 35, 10, 58, true, 'S1,S2', true],
    ['SV47', 'Upper Leg & Bikini Wax', 45, 10, 58, true, 'S1,S2', true],
    ['SV48', 'Half Chest Wax', 30, 10, 55, true, 'S1,S2', true],
    ['SV49', 'Half Back Wax', 30, 10, 55, true, 'S1,S2', true],
    ['SV50', 'Lower Leg & Knee Wax', 35, 10, 50, true, 'S1,S2', true],
    ['SV51', 'Bikini Wax', 25, 10, 40, true, 'S1,S2', true],
    ['SV52', 'Underarm Wax', 20, 10, 30, true, 'S1,S2', true],
    ['SV53', 'Brow Wax', 15, 5, 20, false, 'S1,S2', true],
    ['SV54', 'Chin Wax', 15, 5, 20, false, 'S1,S2', true],
    ['SV55', 'Lip Wax', 15, 5, 15, false, 'S1,S2', true],
    ['SV56', 'Nose Wax', 15, 5, 15, false, 'S1,S2', true],
    // Peels, Threading & Tanning
    ['SV57', 'Chemical Peel', 45, 15, 95, true, 'S1,S2', true],
    ['SV58', 'Eyebrow Threading', 15, 5, 20, false, 'S1,S2', true],
    ['SV59', 'Lip Threading', 15, 5, 15, false, 'S1,S2', true],
    ['SV60', 'Spray Tan', 30, 15, 40, true, 'S2', true],
    // Massage (45 / 60 / 90 min)
    ['SV61', 'Deep Tissue Massage (45 min)', 45, 15, 75, true, 'S1', true],
    ['SV62', 'Deep Tissue Massage (60 min)', 60, 15, 95, true, 'S1', true],
    ['SV63', 'Deep Tissue Massage (90 min)', 90, 15, 125, true, 'S1', true],
    ['SV64', 'Sport Massage (45 min)', 45, 15, 70, true, 'S1', true],
    ['SV65', 'Sport Massage (60 min)', 60, 15, 90, true, 'S1', true],
    ['SV66', 'Sport Massage (90 min)', 90, 15, 120, true, 'S1', true],
    ['SV67', 'Prenatal Massage (45 min)', 45, 15, 70, true, 'S1', true],
    ['SV68', 'Prenatal Massage (60 min)', 60, 15, 90, true, 'S1', true],
    ['SV69', 'Prenatal Massage (90 min)', 90, 15, 120, true, 'S1', true],
    ['SV70', 'Himalayan Hot Stone Massage (45 min)', 45, 15, 75, true, 'S1', true],
    ['SV71', 'Himalayan Hot Stone Massage (60 min)', 60, 15, 95, true, 'S1', true],
    ['SV72', 'Himalayan Hot Stone Massage (90 min)', 90, 15, 125, true, 'S1', true],
    ['SV73', 'Lymphatic Drainage Massage (45 min)', 45, 15, 75, true, 'S1', true],
    ['SV74', 'Lymphatic Drainage Massage (60 min)', 60, 15, 95, true, 'S1', true],
    ['SV75', 'Lymphatic Drainage Massage (90 min)', 90, 15, 125, true, 'S1', true],
    ['SV76', 'Therapeutic Swedish Massage (45 min)', 45, 15, 65, true, 'S1', true],
    ['SV77', 'Therapeutic Swedish Massage (60 min)', 60, 15, 85, true, 'S1', true],
    ['SV78', 'Therapeutic Swedish Massage (90 min)', 90, 15, 115, true, 'S1', true],
  ];
  writeSheetRows_(ss, 'Services', serviceRows);

  // 5. WaiverFields sheet
  const waiverRows = [
    ['order', 'title', 'body', 'type', 'required'],
    [1, 'Health & Allergies', 'Please list any allergies, skin sensitivities, medications, or conditions we should know about (or write None).', 'TEXT', false],
    [2, 'Retinoids & Recent Exfoliation', 'Have you used prescription retinoids (Retin-A, Accutane, tretinoin) or had a chemical peel or laser treatment within the past 14 days?', 'YES_NO', true],
    [3, 'Pregnancy or Nursing', 'Are you currently pregnant, nursing, or trying to conceive?', 'YES_NO', true],
    [4, 'Cancellation Policy', 'I understand Wild Honey Spa requires at least 24 hours notice to cancel or reschedule. Cancellations under 24 hours incur a 50% charge; cancellations within 1 hour and missed visits are charged in full. Services are non-refundable.', 'CHECKBOX', true],
    [5, 'Release of Liability', 'I confirm the information provided is accurate and consent to receive the booked skincare or spa treatment at Wild Honey Spa.', 'CHECKBOX', true],
  ];
  writeSheetRows_(ss, 'WaiverFields', waiverRows);

  // 6. Transaction sheets (created only if missing; never overwrites existing records)
  ensureBookingsSheet_(ss);
  ensureWaiversSheet_(ss);
  ensureClientIntakesSheet_(ss);

  Logger.log('Wild Honey Spa full backend initialized: 2 estheticians, 78 services, 5 waiver fields, StaffHours, Bookings, Waivers, and ClientIntakes.');
}

// ============================================================================
// SHEET READERS & SCHEMA INITIALIZERS
// ============================================================================

function readConfig_(ss) {
  const defaults = {
    businessName: 'Wild Honey Spa',
    logoUrl: 'assets/logo-1.png',
    primaryColor: '#895120',
    timezone: 'America/Indiana/Indianapolis',
    leadTimeHours: 2,
    maxDaysAhead: 60,
    slotIntervalMins: 30,
    adminCalendarEmbedUrl: '',
  };
  const sheet = ss.getSheetByName('Config');
  if (!sheet) return defaults;

  const rows = sheet.getDataRange().getValues();
  const map = {};
  for (let i = 1; i < rows.length; i++) {
    const k = String(rows[i][0] || '').trim();
    if (k) map[k] = rows[i][1];
  }

  return {
    businessName: String(map.businessName || defaults.businessName).trim(),
    logoUrl: String(map.logoUrl || defaults.logoUrl).trim(),
    primaryColor: String(map.primaryColor || defaults.primaryColor).trim(),
    timezone: String(map.timezone || defaults.timezone).trim(),
    leadTimeHours: Number(map.leadTimeHours !== undefined && map.leadTimeHours !== '' ? map.leadTimeHours : defaults.leadTimeHours),
    maxDaysAhead: Number(map.maxDaysAhead !== undefined && map.maxDaysAhead !== '' ? map.maxDaysAhead : defaults.maxDaysAhead),
    slotIntervalMins: Number(map.slotIntervalMins !== undefined && map.slotIntervalMins !== '' ? map.slotIntervalMins : defaults.slotIntervalMins),
    adminCalendarEmbedUrl: String(map.adminCalendarEmbedUrl || '').trim(),
  };
}

function readStaff_(ss) {
  const sheet = ss.getSheetByName('Staff');
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];
  const col = indexHeaders_(rows[0]);
  const out = [];

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const staffId = String(r[col.staffId] || '').trim();
    if (!staffId) continue;
    const mode = String(r[col.scheduleMode] || 'FIXED').trim().toUpperCase();
    out.push({
      staffId: staffId,
      name: String(r[col.name] || staffId).trim(),
      scheduleMode: mode === 'OPEN_EVENT' ? 'OPEN_EVENT' : 'FIXED',
      calendarId: col.calendarId !== undefined ? String(r[col.calendarId] || '').trim() : '',
      active: col.active !== undefined ? toBool_(r[col.active], true) : true,
    });
  }
  return out;
}

function readServices_(ss) {
  const sheet = ss.getSheetByName('Services');
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];
  const col = indexHeaders_(rows[0]);
  const out = [];

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const serviceId = String(r[col.serviceId] || '').trim();
    if (!serviceId) continue;
    const rawStaffIds = col.staffIds !== undefined ? String(r[col.staffIds] || '') : '';
    const staffIds = rawStaffIds
      .split(',')
      .map(function (id) { return id.trim(); })
      .filter(Boolean);

    out.push({
      serviceId: serviceId,
      name: String(r[col.name] || serviceId).trim(),
      durationMins: Number(r[col.durationMins]) || 60,
      bufferMins: Number(r[col.bufferMins]) || 0,
      price: Number(r[col.price]) || 0,
      requiresWaiver: toBool_(r[col.requiresWaiver], false),
      staffIds: staffIds,
      active: col.active !== undefined ? toBool_(r[col.active], true) : true,
    });
  }
  return out;
}

function readWaiverFields_(ss) {
  const sheet = ss.getSheetByName('WaiverFields');
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];
  const col = indexHeaders_(rows[0]);
  const out = [];

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const title = String(r[col.title] || '').trim();
    if (!title) continue;
    const rawType = String(r[col.type] || 'TEXT').trim().toUpperCase();
    const type = rawType === 'CHECKBOX' || rawType === 'YES_NO' ? rawType : 'TEXT';
    out.push({
      order: Number(r[col.order]) || i,
      title: title,
      body: String(r[col.body] || '').trim(),
      type: type,
      required: toBool_(r[col.required], false),
    });
  }

  out.sort(function (a, b) { return a.order - b.order; });
  return out;
}

function getStaffHoursWindows_(ss, staffId, dayOfWeek, dateStr, tz) {
  const sheet = ss.getSheetByName('StaffHours');
  if (!sheet) {
    // Default Tue-Sat 9:00-17:00 if StaffHours sheet has not been created yet
    if (dayOfWeek >= 2 && dayOfWeek <= 6) {
      return [{
        startMs: zonedDateTime_(dateStr, 9, 0, tz).getTime(),
        endMs: zonedDateTime_(dateStr, 17, 0, tz).getTime(),
      }];
    }
    return [];
  }

  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];
  const col = indexHeaders_(rows[0]);
  const windows = [];

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (String(r[col.staffId] || '').trim() !== staffId) continue;
    if (Number(r[col.dayOfWeek]) !== dayOfWeek) continue;
    if (col.active !== undefined && !toBool_(r[col.active], true)) continue;

    const startHM = parseTimeCell_(r[col.startTime], tz);
    const endHM = parseTimeCell_(r[col.endTime], tz);
    if (!startHM || !endHM) continue;

    const startMs = zonedDateTime_(dateStr, startHM.h, startHM.m, tz).getTime();
    const endMs = zonedDateTime_(dateStr, endHM.h, endHM.m, tz).getTime();
    if (endMs > startMs) {
      windows.push({ startMs: startMs, endMs: endMs });
    }
  }
  return windows;
}

function readActiveBookingsForStaffOnDate_(ss, staffId, dayStartMs, dayEndMs) {
  const sheet = ss.getSheetByName('Bookings');
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];
  const col = indexHeaders_(rows[0]);
  const busy = [];

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const status = String(r[col.status] || '').trim().toUpperCase();
    if (status === 'CANCELLED') continue;
    if (String(r[col.staffId] || '').trim() !== staffId) continue;

    const startMs = new Date(r[col.startIso]).getTime();
    const endMs = new Date(r[col.endIso]).getTime();
    const bufferMins = Number(r[col.bufferMins]) || 0;
    if (isNaN(startMs) || isNaN(endMs)) continue;

    const bufferedEndMs = endMs + bufferMins * 60000;
    if (startMs < dayEndMs && bufferedEndMs > dayStartMs) {
      busy.push({ startMs: startMs, endMs: bufferedEndMs });
    }
  }
  return busy;
}

function waiverBooking_(ss, bookingId) {
  const sheet = ensureBookingsSheet_(ss);
  const rows = sheet.getDataRange().getValues();
  const col = indexHeaders_(rows[0]);

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][col.bookingId] || '').trim().toLowerCase() === bookingId.toLowerCase()) {
      const row = rows[i];
      if (row[col.status] !== 'CONFIRMED' || !toBool_(row[col.requiresWaiver], false)) {
        throw new Error('This appointment does not accept a waiver.');
      }
      if (toBool_(row[col.waiverSigned], false)) throw new Error('This waiver is already on file.');
      return {
        bookingId: row[col.bookingId], clientEmail: row[col.clientEmail], clientName: row[col.clientName],
        signedCell: sheet.getRange(i + 1, col.waiverSigned + 1),
      };
    }
  }
  throw new Error('Booking not found. Please check your confirmation.');
}

function ensureBookingsSheet_(ss) {
  return ensureSheetWithHeaders_(ss, 'Bookings', [
    'bookingId',
    'createdAtIso',
    'status',
    'staffId',
    'staffName',
    'serviceId',
    'serviceName',
    'durationMins',
    'bufferMins',
    'price',
    'startIso',
    'endIso',
    'clientName',
    'clientEmail',
    'clientPhone',
    'requiresWaiver',
    'waiverSigned',
    'cancelToken',
    'calendarEventId',
    'cancelledAtIso',
    'cancelReason',
  ]);
}

function ensureWaiversSheet_(ss) {
  return ensureSheetWithHeaders_(ss, 'Waivers', [
    'waiverId',
    'signedAtIso',
    'bookingId',
    'signerName',
    'answersJson',
    'signatureFileUrl',
  ]);
}

function ensureClientIntakesSheet_(ss) {
  return ensureSheetWithHeaders_(ss, 'ClientIntakes', [
    'intakeId',
    'submittedAtIso',
    'bookingId',
    'clientName',
    'clientEmail',
    'clientPhone',
    'dateOfBirth',
    'emergencyContactName',
    'emergencyContactPhone',
    'skinType',
    'skinConcerns',
    'currentRoutine',
    'allergies',
    'medications',
    'recentActives',
    'pregnantOrNursing',
    'recentProcedures',
    'medicalContraindications',
    'clinicalNotes',
    'consentConfirmed',
    'policyConfirmed',
    'signerName',
    'signatureFileUrl',
  ]);
}

function ensureSheetWithHeaders_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// ============================================================================
// UTILITIES — Calendar, Drive, Email, Timezone & Security Helpers
// ============================================================================

function getStaffCalendar_(staff) {
  try {
    if (staff && staff.calendarId) {
      const cal = CalendarApp.getCalendarById(staff.calendarId);
      if (cal) return cal;
    }
    return CalendarApp.getDefaultCalendar();
  } catch (err) {
    Logger.log('Calendar lookup warning: ' + err);
    return null;
  }
}

function saveSignatureToDrive_(signatureDataUrl, label) {
  try {
    const base64 = signatureDataUrl.split(',')[1];
    const bytes = Utilities.base64Decode(base64);
    const safeLabel = String(label || 'signature').replace(/[^a-zA-Z0-9-_]+/g, '_').slice(0, 60);
    const blob = Utilities.newBlob(bytes, 'image/png', safeLabel + '.png');

    const folders = DriveApp.getFoldersByName(SIGNATURE_FOLDER_NAME);
    const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(SIGNATURE_FOLDER_NAME);
    const file = folder.createFile(blob);
    return file.getUrl();
  } catch (err) {
    throw new Error('Your signature could not be saved. Please try again or contact the spa.');
  }
}

// The sender address belongs to the Google account that runs the web app.
// MailApp sets the display name and directs replies to the spa.
const SPA_EMAIL = {
  name: 'Wild Honey Spa',
  replyTo: 'WildHoneySpa@yahoo.com',
  phone: '(260) 357-5544',
  address: '616 S Randolph Street, Garrett, IN 46738',
  website: 'https://wildhoney-mocha.vercel.app/',
};

// Run once after pasting this update. Does not send mail or change any sheet.
function checkEmailSetup() {
  const quota = MailApp.getRemainingDailyQuota();
  console.log('MailApp authorized. Remaining recipients today: ' + quota);
  console.log('Display name: ' + SPA_EMAIL.name + '. Replies: ' + SPA_EMAIL.replyTo);
}

function escapeMail_(value) {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function receiptContent_(kind, info, tz) {
  const format = date => Utilities.formatDate(new Date(date), tz, 'EEEE, MMMM d, yyyy • h:mm a z');
  const appointment = () => [
    ['Treatment', info.serviceName], ['With', info.staffName],
    ['Appointment', format(info.startDate)], ['Booking ID', info.bookingId]
  ];
  const bookLink = SPA_EMAIL.website + '#booking';
  switch (kind) {
    case 'book': {
      const details = appointment();
      details.splice(2, 0, ['Duration', info.durationMins + ' minutes']);
      return {
        title: 'Your appointment is confirmed',
        message: 'We look forward to welcoming you to the spa. Parking is available behind the building.',
        details,
        note: (info.waiverRequired ? 'Please complete the digital waiver in your booking window. ' : '') +
          'To cancel, use your booking ID and the email address you booked with. Please give at least 24 hours’ notice. Late cancellation fees may apply.',
        button: 'Manage your appointment',
        link: SPA_EMAIL.website + '?bookingId=' + encodeURIComponent(info.bookingId) + '#booking',
      };
    }
    case 'intake':
      return {
        title: 'We received your intake form',
        message: 'Thank you for sharing your skincare history and goals. Your form is ready for your esthetician to review before your visit.',
        details: [['Intake reference', info.intakeId], ['Received', format(info.submittedAtIso)]],
        note: 'If you already booked a visit, you’re all set with intake. If you still need an appointment, you can choose a time below. Please call us to update any health information.',
        button: 'Book a visit', link: bookLink,
      };
    case 'waiver':
      return {
        title: 'Your signed waiver is on file',
        message: 'Thank you for completing your digital waiver. We attached it to the appointment listed below.',
        details: [['Booking ID', info.bookingId], ['Waiver reference', info.waiverId], ['Signed', format(info.signedAtIso)]],
        note: 'Keep this receipt for your records. Please call us if anything changes before your visit.',
        button: 'Get directions', link: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(SPA_EMAIL.address),
      };
    case 'cancel':
      return {
        title: 'Your appointment was cancelled',
        message: 'We cancelled the visit listed below. We’d be happy to see you another time.',
        details: appointment(),
        note: 'Our cancellation policy still applies. Please call us if you have questions about a fee or need help finding a new time.',
        button: 'Choose another appointment', link: bookLink,
      };
    default: throw new Error('Unknown receipt type');
  }
}

function buildReceipt_(kind, info, tz) {
  const c = receiptContent_(kind, info, tz);
  const brand = SPA_EMAIL;
  const h = escapeMail_;
  const first = String(info.clientName || '').trim().split(/\s+/)[0];
  const greeting = /^[\p{L}\p{M}’'-]{1,40}$/u.test(first) ? 'Hi ' + first + ',' : 'Hello,';
  const closing = 'Warmly,\nThe ' + brand.name + ' team';
  const body = [
    brand.name, c.title, greeting, c.message,
    c.details.map(([label, value]) => label + '  ' + value).join('\n'),
    c.note, c.button + '\n' + c.link, closing,
    [brand.address, brand.phone, brand.replyTo].join('\n'),
  ].join('\n\n');
  const rows = c.details.map(([label, value]) =>
    '<tr><th scope="row" align="left" style="padding:10px 8px 10px 0;border-bottom:1px solid #eadccb;color:#765035;font-size:13px">' +
    h(label) + '</th><td style="padding:10px 0;border-bottom:1px solid #eadccb;font-size:15px">' +
    h(value) + '</td></tr>').join('');
  const htmlBody = `<!doctype html>
<html lang="en"><body style="margin:0;background:#f5efe6;color:#39291f;font:16px/1.6 Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:22px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fffbf4;border:1px solid #eadccb">
<tr><td align="center" style="background:#39291f;padding:26px;color:#fffbf4;font:28px Georgia,serif;border-bottom:3px solid #c59655">${h(brand.name)}</td></tr>
<tr><td style="padding:28px 24px;color:#39291f;font:16px/1.6 Arial,sans-serif">
<h1 style="font:normal 29px/1.2 Georgia,serif;margin:0 0 24px">${h(c.title)}</h1>
<p>${h(greeting)}</p><p>${h(c.message)}</p>
<table width="100%" cellspacing="0" cellpadding="0" style="color:#39291f;font-family:Arial,sans-serif">${rows}</table>
<p style="margin:22px 0">${h(c.note)}</p>
<a href="${h(c.link)}" style="display:inline-block;background:#895120;color:#ffffff;padding:13px 21px;text-decoration:none;border-radius:5px;font-weight:bold">${h(c.button)}</a>
<p style="margin:26px 0 0">${h(closing).replace('\n','<br>')}</p></td></tr>
<tr><td align="center" style="background:#f1e5d6;padding:18px;color:#513826;font:14px/1.8 Arial,sans-serif">
${h(brand.address)}<br><a style="color:#513826" href="tel:+12603575544">${h(brand.phone)}</a> &nbsp;·&nbsp;
<a style="color:#513826" href="mailto:${h(brand.replyTo)}">${h(brand.replyTo)}</a></td></tr>
</table></td></tr></table></body></html>`;
  return { name: brand.name, replyTo: brand.replyTo, to: String(info.clientEmail).trim(),
    subject: c.title + ' | ' + brand.name, body, htmlBody };
}

function sendClientReceipt_(kind, info) {
  // A delivery failure must never tell the client to submit a saved form again.
  try {
    if (!isValidEmail_(info.clientEmail)) throw new Error('Invalid address');
    const config = readConfig_(SpreadsheetApp.getActiveSpreadsheet());
    MailApp.sendEmail(buildReceipt_(kind, info, config.timezone));
    return true;
  } catch (err) {
    const ref = info.intakeId || info.waiverId || info.bookingId;
    console.error('Email failed for ' + kind + ' ' + ref + '. Check MailApp authorization and quota.');
    return false;
  }
}

function validateSignatureDataUrl_(signatureDataUrl) {
  if (typeof signatureDataUrl !== 'string' || signatureDataUrl.indexOf('data:image/png;base64,') !== 0) {
    throw new Error('A drawn PNG signature is required.');
  }
  if (signatureDataUrl.length < 100 || signatureDataUrl.length > MAX_SIGNATURE_DATA_URL_LENGTH) {
    throw new Error('Signature image payload is invalid or too large.');
  }
}

function isValidEmail_(email) {
  return /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(String(email || '').trim());
}

/**
 * Prevents spreadsheet formula injection (CSV/Excel/Sheets formulas starting with =, +, -, @).
 */
function sanitizeCell_(val) {
  const s = String(val === undefined || val === null ? '' : val);
  if (/^[=+\-@\t\r]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function safeEqual_(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function indexHeaders_(headerRow) {
  const map = {};
  for (let i = 0; i < headerRow.length; i++) {
    const key = String(headerRow[i] || '').trim();
    if (key) map[key] = i;
  }
  return map;
}

function toBool_(val, fallback) {
  if (typeof val === 'boolean') return val;
  const s = String(val === undefined || val === null ? '' : val).trim().toLowerCase();
  if (s === 'true' || s === 'yes' || s === '1') return true;
  if (s === 'false' || s === 'no' || s === '0') return false;
  return Boolean(fallback);
}

function parseTimeCell_(val, tz) {
  if (val instanceof Date) {
    return {
      h: Number(Utilities.formatDate(val, tz, 'H')),
      m: Number(Utilities.formatDate(val, tz, 'm')),
    };
  }
  const m = String(val || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return { h: Number(m[1]), m: Number(m[2]) };
}

/**
 * Constructs an exact Date instant for YYYY-MM-DD HH:MM in the target IANA timezone,
 * handling Daylight Saving Time transitions accurately.
 */
function zonedDateTime_(dateStr, hour, minute, tz) {
  const parts = dateStr.split('-').map(Number);
  const pad = function (n) { return (n < 10 ? '0' : '') + n; };
  // Use noon UTC on that date to get the timezone offset for that calendar day, then refine once
  const approx = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], hour, minute, 0));
  const offsetStr = Utilities.formatDate(approx, tz, 'Z'); // e.g. -0400 or -0500
  const iso = dateStr + 'T' + pad(hour) + ':' + pad(minute) + ':00' + offsetStr.slice(0, 3) + ':' + offsetStr.slice(3);
  const candidate = new Date(iso);
  // Refine in case hour crosses a DST boundary compared to UTC approximation
  const refinedOffset = Utilities.formatDate(candidate, tz, 'Z');
  if (refinedOffset !== offsetStr) {
    const refinedIso = dateStr + 'T' + pad(hour) + ':' + pad(minute) + ':00' + refinedOffset.slice(0, 3) + ':' + refinedOffset.slice(3);
    return new Date(refinedIso);
  }
  return candidate;
}

function readExistingConfigValue_(ss, key) {
  const sheet = ss.getSheetByName('Config');
  if (!sheet) return '';
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]).trim() === key) {
      return String(values[i][1] || '').trim();
    }
  }
  return '';
}

function readExistingStaffCalendarMap_(ss) {
  const out = {};
  const sheet = ss.getSheetByName('Staff');
  if (!sheet) return out;
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return out;
  const col = indexHeaders_(rows[0]);
  if (col.staffId === undefined || col.calendarId === undefined) return out;
  for (let i = 1; i < rows.length; i++) {
    const id = String(rows[i][col.staffId] || '').trim();
    const cal = String(rows[i][col.calendarId] || '').trim();
    if (id && cal) out[id] = cal;
  }
  return out;
}

function writeSheetRows_(ss, name, rows) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  sheet.clearContents();
  sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sheet.setFrozenRows(1);
}
