(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BookingLogic = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PLACEHOLDER_API_URL = 'YOUR_APPS_SCRIPT_EXEC_URL';

  function isConfiguredApiUrl(url) {
    if (typeof url !== 'string') return false;
    const trimmed = url.trim();
    if (!trimmed || trimmed === PLACEHOLDER_API_URL) return false;
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }

  function validateHexColor(value, fallback) {
    const safeFallback = typeof fallback === 'string' && /^#[0-9a-fA-F]{6}$/.test(fallback)
      ? fallback
      : '#895120';
    if (typeof value !== 'string') return safeFallback;
    const trimmed = value.trim();
    return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : safeFallback;
  }

  function validateSafeUrl(value, options) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    if (!trimmed) return '';
    const allowRelative = Boolean(options && options.allowRelative);
    if (allowRelative && /^\/?(assets\/[\w.-]+\.(png|jpg|jpeg|webp|svg))$/i.test(trimmed)) {
      return trimmed;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return '';
      if (options && Array.isArray(options.allowedHosts) && options.allowedHosts.length > 0) {
        const host = parsed.hostname.toLowerCase();
        const allowed = options.allowedHosts.some(h => host === h.toLowerCase());
        if (!allowed) return '';
      }
      if (options && typeof options.requiredPathPrefix === 'string') {
        if (!parsed.pathname.startsWith(options.requiredPathPrefix)) return '';
      }
      return parsed.toString();
    } catch {
      return '';
    }
  }

  /**
   * Build a CORS-safe fetch specification for Google Apps Script.
   * CRITICAL: GAS rejects JSON OPTIONS preflights.
   * - POST requests MUST use text/plain;charset=utf-8, redirect: 'follow', and JSON.stringify(body).
   * - GET requests MUST NOT attach custom headers.
   */
  function buildGasRequest(apiUrl, action, payload, method) {
    const verb = (method || 'GET').toUpperCase();
    const base = new URL(apiUrl);

    if (verb === 'GET') {
      base.searchParams.set('action', action);
      if (payload && typeof payload === 'object') {
        for (const [key, val] of Object.entries(payload)) {
          if (val !== undefined && val !== null && val !== '') {
            base.searchParams.set(key, String(val));
          }
        }
      }
      return {
        url: base.toString(),
        init: {
          method: 'GET',
          redirect: 'follow',
        },
      };
    }

    const bodyObj = Object.assign({ action: action }, payload || {});
    return {
      url: base.toString(),
      init: {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        redirect: 'follow',
        body: JSON.stringify(bodyObj),
      },
    };
  }

  function parseGasEnvelope(httpOk, status, parsedJson) {
    if (!httpOk) {
      const msg =
        parsedJson && typeof parsedJson.error === 'string' && parsedJson.error.trim()
          ? parsedJson.error.trim()
          : 'Request failed (HTTP ' + status + '). Please try again.';
      return { ok: false, error: msg };
    }
    if (!parsedJson || typeof parsedJson !== 'object') {
      return { ok: false, error: 'Received an unexpected response from the booking service.' };
    }
    if (parsedJson.ok !== true) {
      const msg =
        typeof parsedJson.error === 'string' && parsedJson.error.trim()
          ? parsedJson.error.trim()
          : 'The booking service could not complete this request.';
      return { ok: false, error: msg };
    }
    return { ok: true, data: parsedJson.data };
  }

  function getEligibleStaffForService(service, staffList) {
    if (!service || !Array.isArray(staffList)) return [];
    const allowed = Array.isArray(service.staffIds) ? service.staffIds : [];
    if (allowed.length === 0) return staffList.slice();
    return staffList.filter(member => allowed.includes(member.staffId));
  }

  function formatDateKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function parseDateKey(dateStr) {
    if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
    const parts = dateStr.split('-').map(Number);
    const dt = new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
    if (dt.getFullYear() !== parts[0] || dt.getMonth() !== parts[1] - 1 || dt.getDate() !== parts[2]) {
      return null;
    }
    return dt;
  }

  function formatTimeLabel(hours, minutes) {
    const period = hours >= 12 ? 'PM' : 'AM';
    const h12 = hours % 12 === 0 ? 12 : hours % 12;
    const mm = String(minutes).padStart(2, '0');
    return h12 + ':' + mm + ' ' + period;
  }

  function formatCurrency(amount) {
    const n = Number(amount);
    if (!Number.isFinite(n)) return '$0';
    return Number.isInteger(n) ? '$' + n.toLocaleString('en-US') : '$' + n.toFixed(2);
  }

  function formatDuration(mins) {
    const n = Number(mins);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n < 60) return n + ' min';
    const h = Math.floor(n / 60);
    const rem = n % 60;
    return rem === 0 ? h + (h === 1 ? ' hr' : ' hrs') : h + ' hr ' + rem + ' min';
  }

  /**
   * Deterministic local preview slot generator used only when BOOKING_API_URL is unconfigured.
   * Respects leadTimeHours, maxDaysAhead, slotIntervalMins, durationMins + bufferMins,
   * staff scheduleMode (FIXED vs OPEN_EVENT), and existing booked intervals.
   */
  function generatePreviewSlots(opts) {
    const dateObj = parseDateKey(opts.dateStr);
    if (!dateObj || !opts.service || !opts.staff) return [];

    const now = opts.now instanceof Date ? opts.now : new Date();
    const config = opts.config || {};
    const leadTimeHours = Number.isFinite(Number(config.leadTimeHours)) ? Number(config.leadTimeHours) : 2;
    const maxDaysAhead = Number.isFinite(Number(config.maxDaysAhead)) ? Number(config.maxDaysAhead) : 60;
    const slotIntervalMins = Math.max(15, Number(config.slotIntervalMins) || 30);

    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const maxDate = new Date(startOfToday.getTime() + maxDaysAhead * 86400000);
    if (dateObj < startOfToday || dateObj > maxDate) return [];

    const dow = dateObj.getDay(); // 0=Sun, 1=Mon ... 6=Sat
    if (dow === 0) return []; // Closed Sundays in preview

    let windows = [];
    if (opts.staff.scheduleMode === 'OPEN_EVENT') {
      // OPEN_EVENT staff publish explicit open blocks (e.g., Tue/Thu/Sat afternoon + Wed morning)
      if (dow === 1) return [];
      if (dow === 2 || dow === 4) {
        windows = [[11 * 60, 18 * 60]];
      } else if (dow === 3 || dow === 5) {
        windows = [[9 * 60, 14 * 60 + 30]];
      } else {
        windows = [[10 * 60, 15 * 60]];
      }
    } else {
      // FIXED weekly hours (Tue-Fri 9:00-17:30, Sat 9:00-14:30, Mon 10:00-16:00)
      if (dow === 6) {
        windows = [[9 * 60, 14 * 60 + 30]];
      } else if (dow === 1) {
        windows = [[10 * 60, 16 * 60]];
      } else {
        windows = [[9 * 60, 17 * 60 + 30]];
      }
    }

    const durationMins = Math.max(15, Number(opts.service.durationMins) || 60);
    const bufferMins = Math.max(0, Number(opts.service.bufferMins) || 0);
    const blockMins = durationMins + bufferMins;
    const minStartMs = now.getTime() + leadTimeHours * 3600000;

    const booked = Array.isArray(opts.bookedIntervals)
      ? opts.bookedIntervals
          .filter(b => b && b.status !== 'CANCELLED' && (!b.staffId || b.staffId === opts.staff.staffId))
          .map(b => ({
            start: new Date(b.startIso).getTime(),
            end: new Date(b.endIso).getTime() + (Number(b.bufferMins) || 0) * 60000,
          }))
      : [];

    const slots = [];
    for (const [winStart, winEnd] of windows) {
      for (let cursor = winStart; cursor + durationMins <= winEnd; cursor += slotIntervalMins) {
        const hh = Math.floor(cursor / 60);
        const mm = cursor % 60;
        const slotStart = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate(), hh, mm, 0, 0);
        const slotEnd = new Date(slotStart.getTime() + durationMins * 60000);
        const slotBlockEnd = new Date(slotStart.getTime() + blockMins * 60000);

        if (slotStart.getTime() < minStartMs) continue;

        const overlaps = booked.some(
          b => slotStart.getTime() < b.end && slotBlockEnd.getTime() > b.start
        );
        if (overlaps) continue;

        slots.push({
          startIso: slotStart.toISOString(),
          endIso: slotEnd.toISOString(),
          label: formatTimeLabel(hh, mm),
          staffId: opts.staff.staffId,
          staffName: opts.staff.name,
        });
      }
    }
    return slots;
  }

  function validateClientInfo(client) {
    const errors = {};
    const c = client || {};
    const clientName = String(c.clientName || '').trim();
    const clientEmail = String(c.clientEmail || '').trim();
    const clientPhone = String(c.clientPhone || '').trim();

    if (!clientName || clientName.length < 2) {
      errors.clientName = 'Please enter your full name.';
    }
    if (!clientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clientEmail)) {
      errors.clientEmail = 'Please enter a valid email address for your confirmation.';
    }
    const digits = clientPhone.replace(/\D/g, '');
    if (digits.length < 10) {
      errors.clientPhone = 'Please enter a 10-digit phone number.';
    }

    return { valid: Object.keys(errors).length === 0, errors };
  }

  function validateWaiverSubmission(waiverFields, answers, signature) {
    const errors = {};
    const fields = Array.isArray(waiverFields) ? waiverFields : [];
    const ans = answers || {};

    fields.forEach((field, idx) => {
      if (!field || !field.required) return;
      const key = String(field.title || 'Section ' + (field.order !== undefined ? field.order : idx + 1));
      const val = ans[key];

      if (field.type === 'CHECKBOX') {
        if (val !== true) {
          errors[key] = 'Please confirm this acknowledgment to continue.';
        }
      } else if (field.type === 'YES_NO') {
        if (val !== 'YES' && val !== 'NO') {
          errors[key] = 'Please select Yes or No.';
        }
      } else {
        if (typeof val !== 'string' || !val.trim()) {
          errors[key] = 'Please provide a response for this section.';
        }
      }
    });

    const sig = signature || {};
    const signerName = String(sig.signerName || '').trim();
    const hasDrawnStroke = Boolean(
      sig.hasStroke &&
      typeof sig.signatureDataUrl === 'string' &&
      sig.signatureDataUrl.startsWith('data:image/png;base64,')
    );

    if (!signerName) {
      errors.signerName = 'Please type your full legal name to sign the waiver.';
    }
    if (!hasDrawnStroke) {
      errors.signature = 'Please draw your signature in the signature box.';
    }

    return { valid: Object.keys(errors).length === 0, errors };
  }

  function computeCancellationPolicy(startIso, now) {
    const startMs = new Date(startIso).getTime();
    const nowMs = (now instanceof Date ? now : new Date()).getTime();
    if (!Number.isFinite(startMs)) {
      return {
        tier: 'STANDARD',
        hoursUntil: null,
        feePercent: 0,
        summary: 'Cancel at least 24 hours ahead at no charge.',
      };
    }
    const hoursUntil = (startMs - nowMs) / 3600000;
    if (hoursUntil < 0) {
      return {
        tier: 'PAST',
        hoursUntil: hoursUntil,
        feePercent: 100,
        summary: 'This appointment time has already passed.',
      };
    }
    if (hoursUntil < 1) {
      return {
        tier: 'WITHIN_ONE_HOUR',
        hoursUntil: hoursUntil,
        feePercent: 100,
        summary: 'Cancellations within 1 hour of your visit are charged in full per spa policy.',
      };
    }
    if (hoursUntil < 24) {
      return {
        tier: 'UNDER_24_HOURS',
        hoursUntil: hoursUntil,
        feePercent: 50,
        summary: 'Cancellations with less than 24 hours’ notice incur a 50% fee per spa policy.',
      };
    }
    return {
      tier: 'FREE',
      hoursUntil: hoursUntil,
      feePercent: 0,
      summary: 'No cancellation fee — more than 24 hours before your appointment.',
    };
  }

  function buildIcsFile(booking, businessName, locationText) {
    const clean = s => String(s || '').replace(/[\r\n]+/g, ' ').replace(/([,;\\])/g, '\\$1');
    const toIcsUtc = iso =>
      new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const uid = clean(booking.bookingId || 'visit') + '@wildhoneyspa';
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//White-Label Booking//EN',
      'BEGIN:VEVENT',
      'UID:' + uid,
      'DTSTAMP:' + toIcsUtc(new Date().toISOString()),
      'DTSTART:' + toIcsUtc(booking.startIso),
      'DTEND:' + toIcsUtc(booking.endIso),
      'SUMMARY:' + clean((booking.serviceName || 'Appointment') + ' — ' + (businessName || 'Wild Honey Spa')),
      'LOCATION:' + clean(locationText || '616 S Randolph St, Garrett, IN 46738'),
      'DESCRIPTION:' + clean('Confirmation #' + (booking.bookingId || '') + (booking.staffName ? ' with ' + booking.staffName : '')),
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    return lines.join('\r\n');
  }

  function validateNewClientIntake(intake) {
    const errors = {};
    const d = intake || {};

    const clientCheck = validateClientInfo({
      clientName: d.clientName,
      clientEmail: d.clientEmail,
      clientPhone: d.clientPhone,
    });
    Object.assign(errors, clientCheck.errors);

    if (!String(d.dateOfBirth || '').trim()) {
      errors.dateOfBirth = 'Please enter your date of birth.';
    }
    if (!String(d.emergencyContactName || '').trim()) {
      errors.emergencyContactName = 'Please enter an emergency contact name.';
    }
    const emergDigits = String(d.emergencyContactPhone || '').replace(/\D/g, '');
    if (emergDigits.length < 10) {
      errors.emergencyContactPhone = 'Please enter a 10-digit emergency contact phone.';
    }

    if (!String(d.skinType || '').trim()) {
      errors.skinType = 'Please select your primary skin type.';
    }
    if (!Array.isArray(d.skinConcerns) || d.skinConcerns.length === 0) {
      errors.skinConcerns = 'Please choose at least one skincare goal or concern.';
    }

    if (!String(d.allergies || '').trim()) {
      errors.allergies = 'Please list allergies or type “None”.';
    }
    if (!String(d.medications || '').trim()) {
      errors.medications = 'Please list medications or type “None”.';
    }

    const yesNoKeys = [
      'recentActives',
      'pregnantOrNursing',
      'recentProcedures',
      'medicalContraindications',
    ];
    for (const k of yesNoKeys) {
      if (d[k] !== 'YES' && d[k] !== 'NO') {
        errors[k] = 'Please select Yes or No.';
      }
    }

    if (d.consentConfirmed !== true) {
      errors.consentConfirmed = 'Please confirm your informed treatment consent.';
    }
    if (d.policyConfirmed !== true) {
      errors.policyConfirmed = 'Please acknowledge the 24-hour cancellation policy.';
    }

    if (!String(d.signerName || '').trim()) {
      errors.signerName = 'Please type your full legal name to sign.';
    }
    const hasDrawn = Boolean(
      d.hasSignatureStroke &&
      typeof d.signatureDataUrl === 'string' &&
      d.signatureDataUrl.startsWith('data:image/png;base64,')
    );
    if (!hasDrawn) {
      errors.signature = 'Please draw your signature in the box.';
    }

    return { valid: Object.keys(errors).length === 0, errors };
  }

  function computeIntakeProgress(intake) {
    const d = intake || {};
    const contactDone =
      validateClientInfo(d).valid &&
      Boolean(String(d.dateOfBirth || '').trim()) &&
      Boolean(String(d.emergencyContactName || '').trim()) &&
      String(d.emergencyContactPhone || '').replace(/\D/g, '').length >= 10;

    const skinDone =
      Boolean(String(d.skinType || '').trim()) &&
      Array.isArray(d.skinConcerns) &&
      d.skinConcerns.length > 0;

    const healthDone =
      Boolean(String(d.allergies || '').trim()) &&
      Boolean(String(d.medications || '').trim()) &&
      (d.recentActives === 'YES' || d.recentActives === 'NO') &&
      (d.pregnantOrNursing === 'YES' || d.pregnantOrNursing === 'NO') &&
      (d.recentProcedures === 'YES' || d.recentProcedures === 'NO') &&
      (d.medicalContraindications === 'YES' || d.medicalContraindications === 'NO');

    const consentDone =
      d.consentConfirmed === true &&
      d.policyConfirmed === true &&
      Boolean(String(d.signerName || '').trim()) &&
      Boolean(d.hasSignatureStroke);

    const sections = [contactDone, skinDone, healthDone, consentDone];
    return {
      contactDone,
      skinDone,
      healthDone,
      consentDone,
      completedCount: sections.filter(Boolean).length,
      totalCount: sections.length,
    };
  }

  return {
    PLACEHOLDER_API_URL: PLACEHOLDER_API_URL,
    isConfiguredApiUrl: isConfiguredApiUrl,
    validateHexColor: validateHexColor,
    validateSafeUrl: validateSafeUrl,
    buildGasRequest: buildGasRequest,
    parseGasEnvelope: parseGasEnvelope,
    getEligibleStaffForService: getEligibleStaffForService,
    formatDateKey: formatDateKey,
    parseDateKey: parseDateKey,
    formatTimeLabel: formatTimeLabel,
    formatCurrency: formatCurrency,
    formatDuration: formatDuration,
    generatePreviewSlots: generatePreviewSlots,
    validateClientInfo: validateClientInfo,
    validateWaiverSubmission: validateWaiverSubmission,
    validateNewClientIntake: validateNewClientIntake,
    computeIntakeProgress: computeIntakeProgress,
    computeCancellationPolicy: computeCancellationPolicy,
    buildIcsFile: buildIcsFile,
  };
});
